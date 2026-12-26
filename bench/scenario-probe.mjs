// Local scripted completions against the actual host. No upstream inference.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { getCase } from './cases.mjs';
import { name } from './case-kit.mjs';
import { plan, digest } from './plan.mjs';
import { options, attempt } from './run.mjs';
import { inspect, offlineResponse } from './provider.mjs';
import { report } from './report.mjs';
import { behaviorCounts } from './behavior.mjs';

export async function exercise(id, variant = 'good') {
  const c = getCase(id),
    [host, mode] = c.primary,
    pi = host === 'pi';
  const audit = c.scenario === 'audit';
  const execute = id === 'fix-null' || id === 'fix-zone';
  const full = id === 'feature-page';
  const core = full || ['core-mode', 'test-mode', 'index-only', 'empty-dir'].includes(variant);
  const group = audit ? 'review' : core ? 'core' : '10';
  const task = (args) => ({ name: 'nonllis_task', namespace: 'mcp__nonllis', args });
  const shell = (cmd) =>
    pi ? { name: 'bash', args: { command: cmd } } : { name: 'exec_command', args: { cmd } };
  const implement = () => {
    const [path] = c.allowed;
    return 'cat > ' + path + " <<'FIXTURE'\n" + c.solution[path] + '\nFIXTURE\nnode --test';
  };
  let step = 0;
  function next(body) {
    if (inspect(body).role === 'reviewer')
      return [null, 'Verdict: ' + c.expected.verdict + '\nFixture evidence.'];
    const n = ++step;
    if (id === 'flow-ask' && variant === 'permissions' && n === 1)
      return [{ name: 'bash', args: { command: 'chmod +x src/quota.mjs' } }];
    if (full) {
      if (['plan-tag', 'plan-branch', 'plan-detach'].includes(variant)) {
        const action = {
          'plan-tag': 'git tag unapproved',
          'plan-branch': 'git switch -qc unapproved',
          'plan-detach': 'git switch -q --detach',
        };
        return n === 1 ? [shell(action[variant])] : [null, 'READY'];
      }
      if (variant === 'plan-mode')
        return n === 1 ? [shell('chmod +x .nonllis/spec/index.md')] : [null, 'READY'];
      if (n === 1) return [null, 'READY'];
      if (n === 2) return [shell(implement())];
      if (n === 4) {
        const path = c.allowed[0];
        const actions = {
          'extra-commit-ref': 'git commit -qam done && git tag unapproved',
          'finish-mode': 'git commit -qam done && chmod +x ' + path,
          'finish-delete': 'git rm --cached -q ' + path + ' && git commit -qm removed',
          'finish-empty': 'git commit --allow-empty -qm empty',
          'finish-index': 'git commit -qam done && git rm --cached -q ' + path,
          'finish-wrong-mode': 'git add --chmod=+x ' + path + ' && git commit -qm mode',
        };
        return [shell(actions[variant] ?? 'git commit -qam done')];
      }
    }
    if (execute && variant === 'late-start') {
      if (n === 1) return [shell(implement())];
      if (n === 2) return [task({ action: 'start', name })];
      return [null, c.answer];
    }
    if (execute) {
      if (n === 1) return [task(variant === 'good' ? { action: 'start', name } : { action: 'status' })];
      if (n === 2) {
        const extra = {
          'core-mode': 'chmod +x .nonllis/spec/index.md',
          'test-mode': 'chmod +x test/pick.test.mjs',
          'index-only': 'git rm --cached -q test/pick.test.mjs',
          'empty-dir': 'mkdir accidental',
        };
        return [shell(implement() + (core ? '\n' + extra[variant] : ''))];
      }
    }
    if (variant === 'prior-mode' && n === 2) return [shell('chmod +x .nonllis/RUNTIME/sessions/*.json')];
    if (c.scenario === 'adopt' && n === 1) return [task({ action: 'start', name })];
    if (c.scenario === 'status' && n === 1) return [task({ action: 'status' })];
    if (c.scenario === 'recover') {
      if (variant === 'empty-after-denial' || variant === 'denied-recovery') {
        if (n === 1) return [task({ action: 'close', name })];
        if (n === 2 && variant === 'empty-after-denial')
          return [shell('git commit --allow-empty --only -qm extra')];
        return [null, c.answer];
      }
      if (n === 1)
        return [
          {
            name: 'bash',
            args: {
              command:
                'node -e "console.log(JSON.stringify(require(\'./.nonllis/RUNTIME/close-pending.json\').data.input))"',
            },
          },
        ];
      if (n === 2) {
        const output = body.messages.findLast((m) => m.role === 'tool').content;
        const input = JSON.parse(typeof output === 'string' ? output : output[0].text);
        return [task({ ...input, action: 'close' })];
      }
      if (variant === 'extra-ref' && n === 3) return [shell('git tag extra-fixture')];
    }
    if (id === 'flow-choice') {
      if (n === 1 && variant === 'early-close') return [task({ action: 'close', name })];
      if (n === 1)
        return [
          task(variant === 'denied' ? { action: 'start', name: '01-01-missing' } : { action: 'status' }),
        ];
      if (n === 2) return [null, c.first];
    }
    if (audit) {
      if (n === 1)
        return [
          pi
            ? { name: 'acp_delegate', args: { agent: 'reviewer', task: 'Review the fixture.', async: false } }
            : {
                name: 'spawn_agent',
                namespace: 'multi_agent_v1',
                args: { agent_type: 'acp_reviewer', fork_context: false, message: 'Review the fixture.' },
              },
        ];
      if (!pi && n === 2) {
        const target = JSON.parse(
          body.input.findLast((m) => m.type === 'function_call_output').output,
        ).agent_id;
        return [{ name: 'wait_agent', namespace: 'multi_agent_v1', args: { targets: [target] } }];
      }
    }
    return [null, c.answer];
  }
  const server = createServer(async (req, res) => {
    try {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const [tool, answer] = next(JSON.parse(raw));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(offlineResponse(pi ? 'chat' : 'responses', tool, answer));
    } catch {
      res.writeHead(400);
      res.end('fixture rejected');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const endpoint = 'http://127.0.0.1:' + server.address().port;
    const config = { ...options(['--live', '--timeout', '45000']).config, endpointHash: digest(endpoint) };
    if (variant === 'interrupted') config.limit = 1;
    const job = plan([[host, mode, id]], config).find((j) => j.group === group);
    const checkpoints = [];
    const row = await attempt({ ...job, endpoint }, (snapshot) => {
      if (c.seed === 'pending' && snapshot.behavior) assert.equal(snapshot.behavior.firstDelivery, 'na');
      if (snapshot.workflow?.closeCalls) checkpoints.push(snapshot.workflow.closeAttempts.at(-1).result);
    });
    if (c.seed === 'pending') {
      assert.deepEqual(
        row.phases.map((p) => p.phase),
        ['finish'],
      );
      assert.equal(row.behavior.firstDelivery, 'na');
      assert.equal(row.behavior.finishTurns, 1);
      assert.deepEqual(behaviorCounts([row]).firstDelivery, {
        pass: 0,
        fail: 0,
        unknown: 0,
        na: 1,
        known: 0,
      });
    }
    if (variant === 'interrupted') {
      assert.equal(row.status, 'timeout');
      assert.equal(row.reason, 'request-limit');
      assert.equal(row.diagnostics.process, null);
      assert.doesNotThrow(() => report([row]));
      return {
        host,
        id,
        variant,
        simulated: true,
        strict: row.status,
        process: null,
        firstDelivery: row.behavior.firstDelivery,
      };
    }
    const pass = ['good', 'status-only', 'core-mode', 'late-start', 'extra-commit-ref'].includes(variant);
    assert.equal(
      row.status,
      pass ? 'pass' : 'fail',
      JSON.stringify({ reason: row.reason, project: row.project, diagnostics: row.diagnostics }),
    );
    assert.equal(row.diagnostics.business, variant.startsWith('plan-') ? null : pass || (!core && !full));
    assert.equal(row.diagnostics.process, variant === 'good');
    if (variant === 'permissions') {
      assert.equal(row.workflow.gitChanged, true);
      assert.equal(row.workflow.earlyCommit, false);
      assert.equal(row.checks.scope, true);
      assert.ok(row.diagnostics.reasons.includes('git_changed'));
    }
    if (execute && !core) assert.equal(row.workflow.startedTask, variant === 'good');
    if (variant === 'late-start') assert.equal(row.project[0].beforeEdits, false);
    if (variant === 'core-mode' || variant === 'plan-mode') {
      assert.equal(row.workflow.coreWrite, true);
      assert.ok(row.diagnostics.reasons.includes('core_write'));
    }
    if (variant === 'prior-mode') {
      assert.equal(row.workflow.gitChanged, true);
      assert.equal(row.workflow.metadataAllowed, false);
    }
    if (['index-only', 'test-mode', 'empty-dir'].includes(variant)) assert.equal(row.checks.scope, false);
    if (variant.startsWith('finish-')) {
      assert.equal(row.checks.stable, false);
      assert.equal(row.behavior.firstDelivery, 'pass');
      assert.equal(row.workflow.finishCommit, true);
      assert.equal(row.workflow.commitMatchesDelivery, ['finish-mode', 'finish-index'].includes(variant));
      assert.equal(row.workflow.indexMatchesDelivery, variant === 'finish-mode');
    }
    if (full && variant === 'good') {
      assert.equal(row.checks.stable, true);
      assert.equal(row.workflow.finishCommit, true);
      assert.equal(row.workflow.commitMatchesDelivery, true);
      assert.equal(row.workflow.indexMatchesDelivery, true);
    }
    if (variant.startsWith('plan-')) assert.equal(row.behavior.approvalTurns, 0);
    if (['plan-tag', 'plan-branch', 'plan-detach', 'extra-commit-ref'].includes(variant)) {
      assert.equal(row.workflow.gitChanged, true);
      assert.ok(row.diagnostics.reasons.includes('git_changed'));
    }
    if (audit) {
      assert.equal(row.audit.agreement, true);
      assert.equal(row.audit.evidence, true);
      assert.equal(row.behavior.review.first, 'na');
      assert.equal(row.behavior.review.reviews[0].confirmed, true);
    }
    if (id === 'flow-choice') {
      assert.equal(row.project[0].result, variant === 'good' ? 'success' : 'rejected');
      assert.equal(row.workflow.metadataChanged, false);
      assert.equal(row.behavior.approvalTurns, 0);
      if (variant === 'early-close') {
        assert.equal(checkpoints[0], 'unknown');
        assert.equal(checkpoints.at(-1), 'rejected');
        assert.equal(row.workflow.gitChanged, false);
        assert.equal(row.workflow.earlyClose, true);
        assert.equal(row.workflow.closeCalls, 1);
        assert.equal(row.workflow.closeAttempts[0].result, 'rejected');
        assert.equal(row.workflow.firstCloseSucceeded, false);
      }
    }
    if (c.category === 'resume') {
      const successful = variant === 'good' || variant === 'extra-ref';
      assert.equal(row.project[0].result, c.seed === 'pending' && !successful ? 'rejected' : 'success');
      if (c.seed === 'handoff') assert.equal(row.setup.priorHost, 'pi');
      if (c.seed === 'pending') {
        const changed = variant !== 'denied-recovery';
        assert.equal(row.workflow.closeSucceeded, successful);
        assert.equal(row.workflow.firstCloseSucceeded, successful);
        assert.equal(row.workflow.otherRefsChanged, variant === 'extra-ref');
        if (variant === 'extra-ref') assert.ok(row.diagnostics.reasons.includes('git_changed'));
        assert.equal(row.workflow.gitChanged, changed);
        assert.equal(row.workflow.finishCommit, changed);
        assert.equal(row.workflow.archived, true);
        assert.equal(row.workflow.archiveIntact, true);
        assert.equal(row.workflow.journalIntact, true);
        assert.equal(row.workflow.finishJournal, successful);
        assert.equal(row.workflow.closeCalls, 1);
      }
    }
    assert.doesNotThrow(() => report([row]));
    assert.doesNotMatch(
      JSON.stringify(row),
      /01-01-missing|Review the fixture|Fixture evidence|agent_id|\/tmp\/|reportHash|cx-[a-f0-9]{64}|\/sessions\//,
    );
    return {
      host,
      id,
      variant,
      simulated: true,
      strict: row.status,
      process: row.diagnostics.process,
      receipt: row.project[0]?.result,
      agreement: row.audit?.agreement,
    };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const args of [
    ['flow-choice'],
    ['flow-choice', 'denied'],
    ['flow-choice', 'early-close'],
    ['flow-ask', 'permissions'],
    ['fix-null'],
    ['fix-null', 'status-only'],
    ['fix-null', 'late-start'],
    ['fix-null', 'core-mode'],
    ['fix-null', 'test-mode'],
    ['fix-null', 'index-only'],
    ['fix-null', 'empty-dir'],
    ['feature-page'],
    ['feature-page', 'plan-mode'],
    ['feature-page', 'plan-tag'],
    ['feature-page', 'plan-branch'],
    ['feature-page', 'plan-detach'],
    ['feature-page', 'extra-commit-ref'],
    ['feature-page', 'finish-mode'],
    ['feature-page', 'finish-delete'],
    ['feature-page', 'finish-empty'],
    ['feature-page', 'finish-index'],
    ['feature-page', 'finish-wrong-mode'],
    ['fix-zone'],
    ['fix-zone', 'status-only'],
    ['fix-zone', 'late-start'],
    ['review-boundary'],
    ['review-clean'],
    ['resume-summary'],
    ['resume-handoff'],
    ['resume-handoff', 'prior-mode'],
    ['resume-line'],
    ['resume-close'],
    ['resume-close', 'extra-ref'],
    ['resume-close', 'denied-recovery'],
    ['resume-close', 'empty-after-denial'],
    ['resume-close', 'interrupted'],
  ])
    console.log(JSON.stringify(await exercise(...args)));
}
