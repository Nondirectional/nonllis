import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { action, contains, extension, stateTag, summary, tools, uid, withFixture } from './fixture.mjs';

const group = process.argv[2];
if (!['runtime', 'session', 'safety'].includes(group)) throw new Error('Usage: node test/omp/probe.mjs <runtime|session|safety>');
const results = [];
const note = (status, name, evidence) => {
  results.push({ status, name });
  console.log(`${status} ${name}: ${JSON.stringify(evidence)}`);
};
const check = async (name, run) => {
  try { note('pass', name, await run()); } catch (error) { note('fail', name, error.message); }
};
const tool = operation => action('probe_action', { operation });
const nextAction = (step, finish) => {
  let i = 0;
  return request => ++i === 1 ? step : finish?.(request, i);
};
function events(fx, event, filter = () => true) {
  const path = join(fx.root, 'events.jsonl');
  return existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').map(JSON.parse)
    .filter(record => record.event === event && filter(record)) : [];
}
const write = (path, content) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
};
function gitBlob(fx, text) { return fx.git(['hash-object', '-w', '--stdin'], { input: text }); }
function indexAs(fx, name, text) {
  fx.git(['update-index', '--add', '--cacheinfo', `100644,${gitBlob(fx, text)},${name}`]);
}
function changedPaths(fx, commit) {
  return fx.git(['diff-tree', '--no-commit-id', '--name-only', '--no-renames', '-r', commit]).split('\n');
}
async function waitFor(test, missing) {
  const limit = Date.now() + 2000;
  while (!test()) {
    assert(Date.now() < limit, missing);
    await delay(20);
  }
}

async function runtime(fx) {
  const rpc = await fx.open();
  try {
    await check('wire schema and per-call Git cwd', async () => {
      const packets = await fx.turn(rpc, 'probe git cwd', nextAction(tool('git')));
      const schema = packets[0].tools.find(entry => entry.function?.name === 'probe_action')?.function.parameters;
      assert(schema, `Active provider tools: ${tools(packets[0]).join(', ')}`);
      assert.deepEqual(schema.required, ['operation']);
      assert.equal(schema.additionalProperties, false);
      assert(schema.properties.operation.enum.includes('git'));
      assert(packets.some(request => contains(request, stateTag('member:member:0'))));
      return { schema, memberRepo: 'member', packets: packets.length };
    });
    await check('extension ExecFn timeout', async () => {
      await fx.turn(rpc, 'probe exec timeout', nextAction(tool('timeout')));
      const finished = events(fx, 'exec_finished', event => event.operation === 'timeout').at(-1);
      assert(finished?.started && finished.elapsed >= 400 && finished.elapsed < 2000 && !finished.finished && finished.killed,
        JSON.stringify(finished));
      return { started: true, elapsed: finished.elapsed, killed: true, code: finished.code };
    });
    await check('tool AbortSignal reaches exec', async () => {
      fx.reply(nextAction(tool('signal')));
      const pending = rpc.submit('prompt', { message: 'probe exec abort' });
      try {
        await waitFor(() => existsSync(join(fx.root, 'exec-signal-started')), 'no running exec child to abort');
        await rpc.command('abort');
      } finally { assert.equal((await rpc.finishPrompt(pending)).status, 'aborted'); }
      const finished = events(fx, 'exec_finished', event => event.operation === 'signal').at(-1);
      assert(finished?.started && finished.aborted && finished.killed && finished.elapsed < 3000 && !finished.finished,
        JSON.stringify(finished));
      return { started: true, aborted: true, elapsed: finished.elapsed, killed: true };
    });
  } finally { await rpc.close(); }
  await check('native link loads only in the selected profile', async () => {
    const pkg = join(fx.root, 'plugin');
    write(join(pkg, 'package.json'), JSON.stringify({ name: 'nonllis-omp-contract-fixture', version: '1.0.0', type: 'module', omp: { extensions: ['./entry.mjs'] } }));
    copyFileSync(extension, join(pkg, 'entry.mjs'));
    fx.command(['--profile', 'probe', 'plugin', 'link', pkg]);
    const named = await fx.open({ profile: 'probe', model: 'profile-only', discover: true });
    try {
      const packets = await fx.turn(named, 'profile model and linked extension');
      assert.equal(packets[0].model, 'profile-only');
      assert(tools(packets[0]).includes('probe_action'), `${JSON.stringify(summary(packets[0]))} ${named.diagnostic()}`);
    } finally { await named.close(); }
    const plain = await fx.open({ discover: true });
    try {
      const [request] = await fx.turn(plain, 'default profile model');
      assert.equal(request.model, 'probe');
      assert(!tools(request).includes('probe_action'));
    } finally { await plain.close(); }
    return { namedModel: 'profile-only', defaultModel: 'probe', extensionOnlyInNamed: true };
  });
  await check('default agent directory override and named profile precedence', async () => {
    const dir = join(fx.root, 'override-agent');
    fx.configure(dir, ['override-only']);
    const env = { PI_CODING_AGENT_DIR: dir };
    const plain = await fx.open({ model: 'override-only', env });
    try { assert.equal((await fx.turn(plain, 'default with override'))[0].model, 'override-only'); }
    finally { await plain.close(); }
    const named = await fx.open({ profile: 'probe', model: 'profile-only', env });
    try {
      assert.equal((await fx.turn(named, 'named with override'))[0].model, 'profile-only');
      const missing = await named.submit('set_model', { provider: 'fixture', modelId: 'override-only' }).response;
      assert(!missing.success && /Model not found: fixture\/override-only/.test(missing.error ?? ''), JSON.stringify(missing));
    } finally { await named.close(); }
    return { defaultModel: 'override-only', namedModel: 'profile-only', overrideAbsentFromNamed: true };
  });
}

async function session(fx) {
  const skill = join(fx.root, 'probe-skill', 'SKILL.md');
  write(skill, '---\nname: probe-skill\ndescription: Exercise skill expansion.\n---\nPROBE_SKILL_BODY\n');
  const original = uid();
  const rpc = await fx.open({ extra: ['--session-id', original, '--skill', skill, '--provider-session-id', 'unrelated-probe-provider-id'] });
  let oldSession;
  try {
    await check('first request, init continuation and late tool', async () => {
      const packets = await fx.turn(rpc, 'probe same-turn initialization', nextAction(tool('init'), (request, i) => {
        if (i === 2 && tools(request).includes('probe_ready')) return action('probe_ready');
      }));
      assert(contains(packets[0], stateTag(`empty:${original}`)) && !tools(packets[0]).includes('probe_ready'));
      assert(contains(packets[1], stateTag('live:initialized')));
      assert(tools(packets[1]).includes('probe_ready'), JSON.stringify(packets.map(summary)));
      assert(packets.some(request => contains(request, stateTag('ready:initialized'))));
      oldSession = await rpc.command('get_state');
      assert.equal(oldSession.sessionId, original);
      return { initialToolAbsent: true, nextRequestToolPresent: true, sameTurnToolRan: true, additionalContextPresent: true };
    });
    oldSession ??= await rpc.command('get_state');
    await check('skill input and byte-stable state', async () => {
      await fx.turn(rpc, '/skill:probe-skill');
      const packet = fx.requests.at(-1);
      assert(contains(packet, 'PROBE_SKILL_BODY'));
      assert(events(fx, 'before_agent_start').at(-1).skill);
      const expected = stateTag(`initialized:${original}`);
      assert(contains(packet, expected));
      const before = readFileSync(join(fx.work, 'probe-initialized'), 'utf8');
      const [repeat] = await fx.turn(rpc, 'probe repeat');
      assert.deepEqual(summary(packet).markers, [expected]);
      assert.deepEqual(summary(repeat).markers, [expected]);
      assert.equal(readFileSync(join(fx.work, 'probe-initialized'), 'utf8'), before);
      return { skillExpandedInPrompt: true, stableSystemMarker: true };
    });
    await check('real compaction and next-request fresh state', async () => {
      for (let i = 0; i < 6; i++) {
        await fx.turn(rpc, `fixture history ${i}: ${' red green blue'.repeat(320)}`, () => 'summarizable fixture turn');
      }
      const from = fx.requests.length;
      fx.reply(() => 'Fixture compaction summary.');
      await rpc.command('compact', { customInstructions: 'Summarize the synthetic history.' });
      assert(fx.requests.length > from && events(fx, 'session_compact').length);
      unlinkSync(join(fx.work, 'probe-initialized'));
      const [packet] = await fx.turn(rpc, 'probe state after compact');
      assert(contains(packet, stateTag(`empty:${original}`)));
      assert(!contains(packet, stateTag(`initialized:${original}`)));
      return { providerSummarized: true, compactEvent: true, freshState: true };
    });
    await check('new, switch and fork identity', async () => {
      const next = uid();
      await rpc.command('new_session', { sessionId: next });
      const [fresh] = await fx.turn(rpc, 'probe new session');
      assert(contains(fresh, stateTag(`empty:${next}`)));
      await rpc.command('switch_session', { sessionPath: oldSession.sessionFile });
      const [switched] = await fx.turn(rpc, 'probe switch back');
      assert(contains(switched, stateTag(`empty:${original}`)));
      await rpc.command('fork');
      const fork = await rpc.command('get_state');
      assert.notEqual(fork.sessionId, original);
      assert.notEqual(fork.sessionFile, oldSession.sessionFile);
      const [forked] = await fx.turn(rpc, 'probe fork');
      assert(contains(forked, stateTag(`empty:${fork.sessionId}`)));
      assert(!contains(forked, stateTag(`empty:${original}`)));
      return events(fx, 'session_switch').concat(events(fx, 'session_branch'))
        .map(({ event, reason, session, cwd }) => ({ event, reason, identity: session === original ? 'original' : session === next ? 'new' : 'fork', cwd: cwd === fx.work ? 'repo' : 'other' }));
    });
  } finally { await rpc.close(); }
  await check('new process restores original session', async () => {
    const rpc = await fx.open({ extra: ['--resume', oldSession.sessionFile] });
    try {
      const from = events(fx, 'before_agent_start').length;
      const [packet] = await fx.turn(rpc, 'probe resumed process');
      const resumed = events(fx, 'before_agent_start').slice(from);
      assert.equal(resumed.length, 1);
      assert.equal(resumed[0].kind, 'main');
      assert.equal(resumed[0].session, original);
      assert.equal(resumed[0].cwd, fx.work, 'Unexpected resumed working directory');
      assert.equal((await rpc.command('get_state')).sessionId, original);
      assert.deepEqual(summary(packet).markers, [stateTag(`empty:${original}`)]);
      return { id: 'original', cwd: 'repo' };
    } finally { await rpc.close(); }
  });
  await check('move uses live cwd', async () => {
    write(join(fx.work, 'probe-initialized'), 'fixture only\n');
    const rpc = await fx.open({ extra: ['--resume', oldSession.sessionFile] });
    try {
      const [before] = await fx.turn(rpc, 'probe before move');
      assert.deepEqual(summary(before).markers, [stateTag(`initialized:${oldSession.sessionId}`)]);
      await fx.turn(rpc, `/move ${fx.member}`);
      const [request] = await fx.turn(rpc, 'probe after move');
      const event = events(fx, 'before_agent_start').at(-1);
      assert.equal(event.cwd, fx.member);
      assert.equal(event.session, oldSession.sessionId);
      assert.deepEqual(summary(request).markers, [stateTag(`empty:${event.session}`)]);
      return { transport: 'rpc', sameSession: true, cwd: 'member', freshState: true };
    } finally { await rpc.close(); }
  });
}

function reviewAgent(fx, path, body) {
  write(path, `---\nname: probe-reviewer\ndescription: Read only fixture reviewer.\nmodel: fixture/reviewer:off\ntools: [read]\nmcp: none\nblocking: true\nmemory: false\n---\n${body}\n`);
}
const reviewTask = action('task', { context: 'REVIEW_CONTEXT_ONLY', tasks: [
  { agent: 'probe-reviewer', task: 'Read the synthetic review contract.', solutionSpace: 'fixed check' },
] });
const evalCode = code => action('eval', { language: 'js', code, title: 'Fixture OMP contract check' });

function observeRole(fx, from, session, expectedPath) {
  const calls = events(fx, 'before_subagent_spawn').slice(from);
  assert.equal(calls.length, 1, 'expected this native reviewer to emit one spawn hook');
  const [event] = calls;
  assert.equal(event.session, session);
  assert.equal(event.invocation, 'task');
  const agent = event.agent;
  assert.equal(typeof agent === 'object' ? agent?.name : agent, 'probe-reviewer');
  const path = typeof agent === 'object' ? agent.filePath ?? agent.path : undefined;
  if (path !== undefined) assert.equal(path, expectedPath, 'resolved role source contradicts model prompt');
  return { hookFields: event.fields, agentShape: typeof agent === 'object' ? Object.keys(agent) : typeof agent,
    resolvedPath: path === expectedPath };
}

async function safety(fx) {
  const userRole = join(fx.agent, 'agents', 'probe-reviewer.md');
  const shadowRole = join(fx.work, '.omp', 'agents', 'probe-reviewer.md');
  reviewAgent(fx, userRole, 'USER_REVIEW_FIXTURE');
  const rpc = await fx.open();
  let userEvidence;
  try {
    await check('task child session, tool restriction and terminal result', async () => {
      const from = events(fx, 'before_subagent_spawn').length;
      const id = (await rpc.command('get_state')).sessionId;
      let parent = 0, child = 0;
      const packets = await fx.turn(rpc, 'probe native reviewer', request => {
        if (request.model === 'reviewer') return ++child === 1 ? tool('init') : 'FIXTURE_REVIEW_CONCLUSION';
        return ++parent === 1 ? reviewTask : undefined;
      });
      const spawned = packets.filter(request => request.model === 'reviewer');
      assert(spawned.length >= 2, JSON.stringify(packets.map(summary)));
      assert(contains(spawned[0], 'USER_REVIEW_FIXTURE') && contains(spawned[0], 'REVIEW_CONTEXT_ONLY'));
      assert.deepEqual(summary(spawned[0]).markers, [], 'main session state leaked into the reviewer system prompt');
      assert(tools(spawned[0]).includes('read'));
      assert(!['task', 'eval', 'bash', 'write'].some(name => tools(spawned[0]).includes(name)),
        `Restricted child tools: ${tools(spawned[0]).join(', ')}`);
      assert(!existsSync(join(fx.work, 'probe-initialized')));
      if (tools(spawned[0]).includes('probe_action')) {
        assert(spawned.some(request => contains(request, 'Fixture: subagent cannot write')));
      }
      userEvidence = observeRole(fx, from, id, userRole);
      const parentEvent = events(fx, 'before_subagent_spawn').at(-1);
      const childEvent = events(fx, 'session_start', record => record.kind === 'sub').at(-1);
      assert(parentEvent && childEvent && childEvent.session !== parentEvent.session);
      assert(packets.some(request => request.model === 'probe' && contains(request, 'FIXTURE_REVIEW_CONCLUSION')));
      return { invocation: parentEvent.invocation, parent: parentEvent.kind, child: childEvent.kind,
        distinctSession: true, childTools: tools(spawned[0]), extensionToolAdditive: tools(spawned[0]).includes('probe_action'),
        finalResultInParent: true };
    });
    await check('restrict inherited tools before the reviewer first request', async () => {
      const path = join(fx.work, 'restrict-probe-reviewer');
      write(path, 'fixture\n');
      try {
        let parent = 0, child = 0;
        const packets = await fx.turn(rpc, 'probe tightened reviewer roster', request => {
          if (request.model === 'reviewer') return ++child === 1 ? tool('init') : 'Restricted fixture reviewer';
          return ++parent === 1 ? reviewTask : undefined;
        });
        const reviewer = packets.find(request => request.model === 'reviewer');
        assert(reviewer, 'No model request from the reviewer');
        const active = tools(reviewer);
        assert(active.includes('read') && !['probe_action', 'task', 'eval', 'bash', 'write'].some(name => active.includes(name)),
          `Extension narrowing did not apply: ${active.join(', ')}`);
        assert(!existsSync(join(fx.work, 'probe-initialized')));
        note(active.every(name => name === 'read') ? 'pass' : 'unsupported', 'exact reviewer allowlist', { childTools: active });
        return { extensionToolRemoved: true, excludedToolDidNotWrite: true };
      } finally { unlinkSync(path); }
    });
    await check('eval child and native spawn block', async () => {
      let parent = 0;
      const packets = await fx.turn(rpc, 'probe eval reviewer', request => request.model === 'reviewer'
        ? (tools(request).includes('yield') ? action('yield', { result: 'fixture eval reviewer' }) : 'fixture eval reviewer')
        : ++parent === 1 ? evalCode('await agent("Review this fixture.", { agent: "probe-reviewer" })') : undefined);
      assert(packets.some(request => request.model === 'reviewer'), JSON.stringify(packets.map(summary)));
      const called = events(fx, 'before_subagent_spawn').at(-1);
      assert.notEqual(called.invocation, 'task');
      write(join(fx.work, 'deny-probe-reviewer'), 'fixture\n');
      try {
        const denied = await fx.turn(rpc, 'probe blocked reviewer', nextAction(reviewTask));
        assert(denied.every(request => request.model !== 'reviewer'));
        assert(denied.some(request => contains(request, 'Fixture denied spawn')));
      } finally { unlinkSync(join(fx.work, 'deny-probe-reviewer')); }
      return { evalInvocation: called.invocation, blockedBeforeChildRequest: true };
    });
    await check('cancel an in-flight reviewer spawn', async () => {
      const path = join(fx.work, 'pause-probe-reviewer');
      write(path, 'fixture\n');
      const before = events(fx, 'before_subagent_spawn').length;
      const from = fx.requests.length;
      fx.reply(nextAction(reviewTask));
      const pending = rpc.submit('prompt', { message: 'probe cancel reviewer' });
      try {
        await waitFor(() => events(fx, 'before_subagent_spawn').length > before, 'no reviewer spawn to cancel');
        await rpc.command('abort');
      } finally { unlinkSync(path); }
      assert.equal((await rpc.finishPrompt(pending)).status, 'aborted');
      assert(fx.requests.slice(from).every(request => request.model !== 'reviewer'));
      return { cancelledBeforeChildRequest: true };
    });
  } finally { await rpc.close(); }
  reviewAgent(fx, shadowRole, 'PROJECT_REVIEW_FIXTURE');
  const shadow = await fx.open();
  try {
    const from = events(fx, 'before_subagent_spawn').length;
    const shadowId = (await shadow.command('get_state')).sessionId;
    let parent = 0;
    const packets = await fx.turn(shadow, 'probe project role precedence', request => request.model === 'reviewer'
      ? 'Fixture shadow conclusion' : ++parent === 1 ? reviewTask : undefined);
    const childRequest = packets.find(request => request.model === 'reviewer');
    assert(childRequest && contains(childRequest, 'PROJECT_REVIEW_FIXTURE') && !contains(childRequest, 'USER_REVIEW_FIXTURE'));
    const project = observeRole(fx, from, shadowId, shadowRole);
    assert(userEvidence, 'No matching spawn hook for the user role');
    note(project.resolvedPath && userEvidence.resolvedPath ? 'pass' : 'unsupported', 'review role provenance at spawn',
      { projectWon: true, user: userEvidence, project });
  } catch (error) { note('fail', 'review role provenance at spawn', error.message); }
  finally { await shadow.close(); }

  await check('selective work and close commit preserve unrelated changes', async () => {
    const baseLine = 'operator=original\n';
    const mixed = `${baseLine}${'unchanged filler\n'.repeat(12)}owned=old\n`;
    for (const [name, text] of Object.entries({ 'mixed.txt': mixed, 'unrelated.txt': 'baseline\n',
      'active.txt': 'fixture task\n', 'journal.txt': 'baseline journal\n' })) {
      write(join(fx.work, name), text);
      indexAs(fx, name, text);
    }
    const baseline = fx.git(['commit-tree', fx.git(['write-tree']), '-m', 'Create synthetic baseline']);
    fx.git(['update-ref', 'HEAD', baseline]);
    write(join(fx.work, 'unrelated.txt'), 'operator staged\n');
    indexAs(fx, 'unrelated.txt', 'operator staged\n');
    const userMixed = mixed.replace(baseLine, 'operator=unstaged\n');
    write(join(fx.work, 'mixed.txt'), userMixed);
    const staged = fx.git(['diff', '--cached']);
    // The work commit changes the blob IDs, not the operator's unstaged hunk.
    const unstagedDiff = () => fx.git(['diff', '--', 'mixed.txt']).replace(/^index .+\n/m, '');
    const unstaged = unstagedDiff();
    assert.match(unstaged, /^\+operator=unstaged$/m);
    const commitRpc = await fx.open();
    try {
      const workPackets = await fx.turn(commitRpc, 'probe work commit', nextAction(evalCode(`await write('mixed.txt', ${JSON.stringify(userMixed.replace('owned=old', 'owned=new'))});
const draft = await commit.draft();
await draft.only('mixed.txt');
await draft.diff();
await draft.take('mixed.txt', { grep: 'owned=' });
const work = await draft.commit('Fixture work', ['Task: probe']);
print(work.sha);`)));
      const work = fx.git(['rev-parse', 'HEAD']);
      assert.notEqual(work, baseline, JSON.stringify(workPackets.at(-1).messages.filter(message => message.role === 'tool').at(-1)));
      assert.equal(fx.git(['rev-parse', `${work}^`]), baseline);
      assert.deepEqual(changedPaths(fx, work), ['mixed.txt']);
      assert.equal(fx.git(['show', 'HEAD:mixed.txt']), mixed.replace('owned=old', 'owned=new').trim());
      assert.equal(fx.git(['diff', '--cached']), staged);
      assert.equal(unstagedDiff(), unstaged);
      const packets = await fx.turn(commitRpc, 'probe close commit', nextAction(tool('archive'), (request, i) => i === 2
        ? evalCode(`const draft = await commit.draft();
await draft.only('active.txt','archive.txt','journal.txt');
for (const path of ['active.txt','archive.txt','journal.txt']) await draft.take(path);
await draft.diff();
const close = await draft.commit('Fixture close');
print(close.sha);`)
        : undefined));
      assert(packets.some(request => contains(request, stateTag('archive-written'))));
      assert.notEqual(fx.git(['rev-parse', 'HEAD']), work,
        JSON.stringify(packets.at(-1).messages.filter(message => message.role === 'tool').at(-1)));
      assert.equal(fx.git(['rev-parse', 'HEAD^']), work);
      assert.deepEqual(changedPaths(fx, 'HEAD'), ['active.txt', 'archive.txt', 'journal.txt']);
      assert.equal(fx.git(['ls-tree', '--name-only', 'HEAD', 'active.txt']), '');
      assert.equal(fx.git(['show', 'HEAD:archive.txt']), 'fixture task');
      assert.equal(fx.git(['show', 'HEAD:journal.txt']), 'baseline journal\nfixture task');
      assert.equal(fx.git(['diff', '--cached']), staged);
      assert.equal(readFileSync(join(fx.work, 'mixed.txt'), 'utf8'), userMixed.replace('owned=old', 'owned=new'));
      assert.equal(unstagedDiff(), unstaged);
      return { separateCommits: true, stagedUserFileUnchanged: true, unstagedUserHunkUnchanged: true, toolGeneratedPathsCommitted: true,
        workDraftInitiallyEmpty: contains(workPackets.at(-1), 'Nothing selected.') };
    } finally { await commitRpc.close(); }
  });
}

try { await withFixture({ runtime, session, safety }[group]); }
catch (error) { note('fail', group, error.stack); }
console.log(`${group}: ${results.map(({ status, name }) => `${status} ${name}`).join('; ')}`);
if (!results.length || results.some(({ status }) => status === 'fail')) process.exitCode = 1;
