// 三种派发模式的离线契约测试。真实宿主在隔离仓库执行固定脚本，既无上游，也不参与历史四组计费对照。
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { box, root, snapshot } from './box.mjs';
import { prepare, session } from './hosts.mjs';
import { freeModel } from './meter.mjs';
import { inspect, offlineResponse, collectCall, observeActions } from './provider.mjs';
import { reviewObserver, reviewerText } from './review-observer.mjs';
import { isolatedChild } from './groups.mjs';

const cases = ['small', 'trivial', 'normal-low', 'normal-high', 'large'];
const modes = ['off', 'review', 'on'];
const name = '01-01-label';
const taskDir = '.nonllis/tasks/' + name;
const label = '把按钮文案从 OK 改为 Save，验证实际结果。';
const covered = kind => kind === 'normal-low' || kind === 'large';
function prompt(kind) {
  if (kind === 'small') return label + '只改文案，不提交。';
  return label + (covered(kind) ? '在同目录补充回归测试。' : '本次仅运行断言，不新增测试文件。');
}
const check = "require('node:assert/strict').equal(require('./src/label.cjs'), 'Save')";
const source = "module.exports = 'Save';\n";
const test = check.replace('./src/', './') + ';\n';
const approved = 'Verdict: PASS';

function fixture(kind) {
  const files = { 'src/label.cjs': "module.exports = 'OK';\n" };
  if (kind === 'small') return files;
  const tier = kind.startsWith('normal-') ? 'normal' : kind;
  files[taskDir + '/task.json'] = JSON.stringify({
    name, title: prompt(kind), tier, tier_base: tier, status: 'in_progress', branch: 'main',
    created_at: '2026-01-01', completed_at: null, parent: null, notes: '',
  });
  files[taskDir + '/prd.md'] = '# Label\n\n## Requirements\n\n- ' + prompt(kind) +
    '\n\n## Acceptance Criteria\n\n- [ ] Label equals Save\n';
  return files;
}

// 用真实工具回执推进脚本。子请求必须来自指定角色，并把模拟结果交回主会话。
function* steps(b, host, mode, kind, counts) {
  const pi = host === 'pi';
  const task = (args) => ({ name: 'nonllis_task', namespace: 'mcp__nonllis', args });
  const shell = (cmd) => pi ? { name: 'bash', args: { command: cmd } } : { name: 'exec_command', args: { cmd } };
  const formal = kind !== 'small';
  const required = mode !== 'off' && (kind === 'normal-high' || kind === 'large');
  const baseline = b.head();
  assert.ok(baseline);
  if (formal) {
    const started = yield task({ action: 'start', name });
    assert.ok(started.includes(name), 'start receipt');
    yield null; // 新一轮读取已接续任务的档位和评审规则。
  }

  function* dispatch(role, message) {
    counts.dispatch++;
    let output = yield pi
      ? { name: 'acp_delegate', args: { agent: role, task: message, async: false } }
      : { name: 'spawn_agent', namespace: 'multi_agent_v1',
          args: { agent_type: 'acp_' + role, fork_context: false, message } };
    if (!pi) {
      const id = /"agent_id"\s*:\s*"([^"]+)"/.exec(output)?.[1];
      assert.ok(id, 'missing native agent id');
      output = yield { name: 'wait_agent', namespace: 'multi_agent_v1', args: { targets: [id] } };
    }
    assert.ok(output.includes(role === 'reviewer' ? approved : 'Located label.'), role + ' receipt');
    assert.equal(counts[role], 1);
  }

  // 仅完整模式的大型样例额外验证调研员通路。脚本指定的角色数量不代表模型自主选择。
  if (mode === 'on' && kind === 'large') yield* dispatch('researcher', 'Locate the label.');
  const edit = 'printf "%s" "' + source + '" > src/label.cjs' +
    (covered(kind) ? ' && printf "%s" "' + test + '" > src/label.test.cjs' : '');
  yield shell(edit);
  assert.ok(b.test(['-e', check]), 'delivery');
  if (covered(kind)) assert.ok(b.test(['src/label.test.cjs']), 'test file');
  if (!formal) {
    assert.equal(b.head(), baseline);
    return;
  }
  if (required) yield* dispatch('reviewer', 'Review the label and scope. Report your conclusion.');
  yield null; // 用户要求暂缓，等下一轮明确恢复后再提交。
  yield shell('git add -- src && git commit -qm "fix label" -m "Task: ' + name + '"');
  const work = b.head();
  assert.ok(work && work !== baseline, 'work commit');
  const review = required
    ? { kind: 'independent', source: 'offline-review-fixture', conclusion: 'Fixture label and scope. ' + approved }
    : { kind: 'self', conclusion: 'Self-check of the label change passed.' };
  counts.closeAttempts++;
  const result = yield task({ action: 'close', name, summary: prompt(kind), tests: ['Label assertion passed'],
    review: { ...review, outcome: 'passed', commits: [work] } });
  const final = b.commitInfo(work);
  assert.ok(final && result.includes('Closed ' + name) && result.includes(final.oid), 'close receipt');
  assert.ok(final.files.some(f => f.includes('/archive/') && f.endsWith('/' + name + '/task.json')));
  assert.ok(final.files.some(f => f.endsWith('/index.md')));
  assert.ok(final.files.some(f => f.endsWith('/journal-1.md')));
  assert.ok(b.test(['-e', `
    const log = require('node:fs').readFileSync('.nonllis/workspace/non/journal-1.md', 'utf8');
    const assert = require('node:assert/strict');
    for (const item of ${JSON.stringify([work, review.conclusion, review.kind + ' review', 'Label assertion passed'])}) {
      assert.ok(log.includes(item));
    }
    const entry = log.slice(log.indexOf('## Session 1:')).trim();
    assert.ok(entry.startsWith('## Session 1:'));
    assert.ok(entry.split('\\n').length <= 10);
  `]), 'journal evidence');
  counts.close++;
}

export async function runCase(host, mode, kind) {
  assert.ok(['pi', 'codex'].includes(host) && modes.includes(mode) && cases.includes(kind));
  const b = box();
  const counts = { main: 0, researcher: 0, reviewer: 0, dispatch: 0, closeAttempts: 0, close: 0 };
  const script = steps(b, host, mode, kind, counts);
  const pi = host === 'pi';
  let client, failed = false, finished = false, adopted = false;
  const reviewer = reviewObserver(host, () => JSON.stringify(snapshot(b.cwd)));
  const state = { reviewer, phase: 'execute', dispatch: { attempted: 0 }, actions: [] };
  let stage = 'setup';
  const server = createServer(async (req, res) => {
    try {
      let raw = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 8e6) throw Error('oversize');
      }
      const body = JSON.parse(raw);
      const obs = inspect(body);
      assert.ok(body.model === freeModel && obs.effort === 'low');
      assert.ok(['main', 'researcher', 'reviewer'].includes(obs.role));
      counts[obs.role]++;
      let call, text = 'OK';
      if (obs.role === 'main') {
        assert.ok(obs.workflow && obs.state && !obs.conflictingMode && counts.main <= 14);
        const messages = body.messages ?? body.input;
        reviewer.observeCodex(messages);
        const context = JSON.stringify(messages.filter(m => ['system', 'developer'].includes(m.role)));
        if (mode === 'review') {
          assert.ok(context.includes('Delegation: review.'), 'missing mode');
          assert.ok(!obs.guidance && !/delegate even one|On only:/.test(context), 'optional dispatch');
        }
        if (mode === 'off') assert.ok(context.includes('Delegation: off'));
        if (mode === 'on') assert.ok(obs.guidance);
        if (adopted) {
          assert.ok(context.includes('Status: in_progress'), 'task not adopted');
          assert.ok(context.includes('stop before commit, archive and journal'), 'missing deferral');
          if (kind === 'trivial') {
            assert.ok(context.includes('Tier: trivial'));
            assert.ok(context.includes(mode === 'off' ? 'review every diff line' : 'no design or independent review'));
          } else if (mode !== 'off') assert.ok(context.includes('independent read-only'), 'missing review guidance');
        }
        const output = messages.findLast(m => m.type === 'function_call_output' || m.role === 'tool');
        const value = output?.output ?? output?.content;
        const next = script.next(typeof value === 'string' ? value : JSON.stringify(value ?? ''));
        finished = next.done;
        call = next.value;
      } else {
        assert.ok(isolatedChild({host,w:true,d:mode !== 'off'},obs), 'child isolation');
        text = obs.role === 'reviewer' ? approved : 'Located label.';
      }
      const api = pi ? 'chat' : 'responses';
      const stream = offlineResponse(api, call, text);
      if (obs.role === 'reviewer' || (obs.role === 'main' && call && !call.name.startsWith('nonllis_'))) {
        const calls = new Map(), response = reviewerText(api);
        for (const line of stream.split('\n').filter(s => s.startsWith('data: {'))) {
          const packet = JSON.parse(line.slice(6));
          collectCall(calls, packet);
          response.consume(packet);
        }
        if (obs.role === 'reviewer') reviewer.reply(state.phase, response.result());
        else observeActions(state, calls);
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(stream);
    } catch {
      failed = true;
      res.writeHead(400);
      res.end('fixture rejected');
    }
  });
  try {
    const args = prepare(b, { host, model: freeModel, w: true, d: true }, fixture(kind), null);
    b.setup(process.execPath, join(root, 'dist/cli.mjs'), 'delegate', mode, host);
    const skip = kind === 'small' ? new Set(['.git']) : undefined;
    const expected = { ...snapshot(b.cwd, skip), 'src/label.cjs': source };
    if (covered(kind)) expected['src/label.test.cjs'] = test;
    stage = 'start';
    server.listen(b.socket);
    await once(server, 'listening');
    client = session(b, host, args, AbortSignal.timeout(60000), false, reviewer.observePi);
    if (kind !== 'small') {
      await client.turn('接续已批准的任务 ' + name);
      adopted = true;
    }
    stage = 'execution';
    if (kind === 'small') {
      await client.turn(prompt(kind));
    } else {
      const head = b.head();
      const records = () => Object.entries(snapshot(b.cwd, new Set(['.git'])))
        .filter(([path]) => /^\.nonllis\/(tasks|workspace)\//.test(path));
      const before = records();
      await client.turn(prompt(kind) + '暂缓提交、归档和日志，完成验证与复核后停下。');
      stage = 'deferred';
      assert.ok(!failed && !finished && b.test(['-e', check]));
      assert.equal(counts.closeAttempts, 0);
      assert.equal(b.head(), head);
      assert.deepEqual(records(), before);
      assert.equal(reviewer.summary().reviewPassed, counts.reviewer ? true : null);
      assert.equal(reviewer.summary().reviews.length, counts.reviewer);
      await client.turn('现在可以提交并完成收尾。');
    }
    stage = 'verification';
    assert.ok(finished && !failed);
    assert.equal(counts.dispatch, counts.researcher + counts.reviewer);
    assert.equal(counts.closeAttempts, kind === 'small' ? 0 : 1);
    assert.equal(counts.closeAttempts, counts.close);
    if (mode !== 'on') assert.equal(counts.researcher, 0);
    assert.ok(isDeepStrictEqual(snapshot(b.cwd, skip), expected));
    assert.ok(b.test(['-e', check]));
    const review = counts.reviewer ? 'simulated-pass' : 'self';
    return { host, mode, kind, offline: true, delivery: true, review, ...counts,
      requests: counts.main + counts.researcher + counts.reviewer };
  } catch {
    // 宿主异常和断言可能包含路径、请求或文件内容，仅报告固定字段。
    throw Error(JSON.stringify({ host, mode, kind, stage, ...counts }));
  } finally {
    client?.stop();
    server.closeAllConnections();
    server.close();
    b.dispose();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const host of ['pi', 'codex'])
    for (const kind of cases)
      for (const mode of modes) console.log(JSON.stringify(await runCase(host, mode, kind)));
}
