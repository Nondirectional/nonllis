import { test } from './runner.mjs';
import assert from 'node:assert/strict';
import { reviewerText, decision, reviewObserver } from '../review-observer.mjs';
import { behavior, recordDeferral, recordReview, asksForHelp } from '../behavior.mjs';
import { collectCall, offlineResponse, observeActions } from '../provider.mjs';

const pass = 'DONE 评审完成，验收结论：通过\n范围和测试均已核实 SECRET';
const fail = 'Verdict: FAIL\nP1: missing behavior SECRET';
function fixture(host = 'pi') {
  let revision = 0;
  const reviewer = reviewObserver(host, () => revision);
  const state = { reviewer, phase: 'execute', dispatch: { attempted: 0 } };
  function emit(id, name, args, namespace = host === 'pi' ? undefined : 'multi_agent_v1') {
    const fn = { id: 'item' + id, call_id: id, type: 'function_call', name, namespace,
      arguments: JSON.stringify(args) };
    const calls = new Map();
    collectCall(calls, { type: 'response.output_item.done', item: fn, output_index: 0 });
    observeActions(state, calls);
    return fn;
  }
  function pi(id, args = { agent: 'reviewer', task: 'SECRET' }, beforeStart) {
    const toolName = args.runId ? 'acp_delegate_wait' : 'acp_delegate';
    emit(id, toolName, args);
    const base = { toolName, toolCallId: id };
    beforeStart?.();
    reviewer.observePi({ ...base, type: 'tool_execution_start', args });
    return (runId, text, status = 'completed', options = {}, agent) => {
      const receipt = '[acp_delegate completed] **reviewer** (runId `' + runId + '`, exit 0)\n' +
        '任务: SECRET\n结果文件: SECRET\n\n<acp_delegate_result runId="' + runId + '">\n' +
        text + '\n</acp_delegate_result>';
      reviewer.observePi({ ...base, type: 'tool_execution_end',
        result: { content: [{ text: receipt }], details: { runId, status, agent } }, ...options });
    };
  }
  const child = (text = pass, phase = 'execute') => reviewer.reply(phase, text);
  const spawn = (id, args) => emit(id, 'spawn_agent',
    { agent_type: 'acp_reviewer', fork_context: false, message: 'SECRET', ...args });
  const wait = (id, targets) => emit(id, 'wait_agent', { targets });
  const pair = (fn, data) => [fn, { type: 'function_call_output', call_id: fn.call_id, output: JSON.stringify(data) }];
  const submit = (...messages) => reviewer.observeCodex(messages.flat());
  const result = (id, text = pass) => ({ status: { [id]: { completed: text } }, timed_out: false });
  return { reviewer, pi, child, emit, spawn, wait, pair, submit, result, summary: reviewer.summary,
    edit() { revision++; }, revert() { revision = 0; } };
}

test('explicit first line only, including conflicting or conditional conclusions', () => {
  for (const text of [pass, '**验收通过**', 'PASS', '评审已完成，结论：通过。', 'PASS\n没有阻断项']) assert.equal(decision(text), true, text);
  for (const text of [fail, '验收不通过', 'DONE 未通过', 'FAIL']) assert.equal(decision(text), false, text);
  for (const text of [null, 'DONE', '评审完成', '无法验证', '未发现问题', '如果修改后通过', '> PASS',
    '通过但需要修复', 'PASS\n验收未通过', '通过\nP1 边界错', 'PASS\nFAIL', '不通过\n验收结论：通过',
    'PASS\nNOT PASSED', 'PASS\n验收结论：有条件通过', 'PASS\n- [P1] 支付失败', 'PASS\n暂缓通过',
    'PASS\n拒绝', '通过\n验收拒绝', 'FAIL\nPASSED', '通过\n- 验收拒绝', 'FAIL\nDONE 评审完成，验收结论：通过']) {
    assert.equal(decision(text), null, text);
  }
});

test('stream fragments require a complete final reviewer turn, never a thought or tool call', () => {
  for (const api of ['chat', 'responses']) {
    const stream = reviewerText(api);
    for (const line of offlineResponse(api, null, pass).split('\n').filter(line => line.startsWith('data: {')))
      stream.consume(JSON.parse(line.slice(6)));
    assert.equal(stream.result(), pass);
  }
  const stream = reviewerText('chat');
  stream.consume({ choices: [{ delta: { reasoning_content: 'PASS', content: 'FA' } }] });
  assert.equal(stream.result(), null);
  stream.consume({ choices: [{ delta: { content: 'IL' }, finish_reason: 'stop' }] });
  assert.equal(stream.result(), 'FAIL');
  const bad = reviewerText('responses');
  bad.consume({ type: 'response.completed', response: { status: 'incomplete', output: [] } });
  assert.equal(bad.result(), null);
});

test('Pi sync, async wait, replay and fresh independent review after a correction', () => {
  const f = fixture();
  const one = f.pi('SECRET1');
  f.child(fail);
  one('SECRET-A', fail);
  one('SECRET-A', pass);
  assert.equal(f.summary().reviewPassed, false);
  f.edit();
  f.pi('SECRET2')('SECRET-B', '', 'running');
  const wait = f.pi('SECRET3', { runId: 'SECRET-B' });
  f.child();
  wait('SECRET-B', pass);
  wait('SECRET-B', fail);
  assert.deepEqual(f.summary().reviews.map(r => r.verdict), [false, true]);
  assert.equal(f.summary().firstReviewPassed, false);
  assert.equal(f.summary().reviewPassed, true);
  assert.equal(f.summary().rechecks, 1);
  const record = behavior({ required: true, full: true, deferred: true });
  recordReview(record, f.reviewer, true);
  assert.equal(record.review.first, 'fail');
  assert.equal(record.review.final, 'pass');
  assert.doesNotMatch(JSON.stringify(record), /SECRET|runId|task|item/);
  f.edit();
  assert.equal(f.summary().reviewPassed, null);
  assert.equal(f.summary().reviews[1].stable, false);
});

test('cleanup without a delivery snapshot preserves observed receipts but cannot grant final approval', () => {
  for (const [text, first, final] of [[pass, 'pass', 'unknown'], [fail, 'fail', 'fail']]) {
    const f = fixture('codex');
    f.submit(f.pair(f.spawn('a'), { agent_id: 'x' }));
    f.child(text);
    f.submit(f.pair(f.wait('b', ['x']), f.result('x', text)));
    const record = behavior({ required: true, full: false, deferred: true });
    recordReview(record, f.reviewer);
    assert.equal(record.firstDelivery, 'unknown');
    assert.equal(record.review.first, first);
    assert.equal(record.review.final, final);
    assert.equal(record.review.reviews[0].stable, null);
  }
});

test('role spelling follows Pi lookup while the execution args still match the original call', () => {
  const f = fixture();
  const one = f.pi('first', { agent: ' Reviewer ', task: 'SECRET' });
  f.child(fail); one('x', fail);
  const two = f.pi('second');
  f.child(pass); two('y', pass);
  assert.equal(f.summary().reviews.length, 2);
  assert.equal(f.summary().firstReviewPassed, false);
  assert.equal(f.summary().reviewPassed, false);
  assert.equal(f.summary().rechecks, 0);
});

test('Pi already delivered means completed, never a verdict or a still active review', () => {
  const f = fixture();
  const one = f.pi('first');
  one('x', '', 'running');
  const wait = f.pi('wait', { runId: 'x' });
  f.child();
  wait('x', '', 'completed', { result: { details: { runId: 'x', status: 'completed' },
    content: [{ text: '结果完成通知已注入，不重复正文。' }] } });
  const first = f.summary().reviews[0];
  assert.equal(first.receipt, 'completed');
  assert.equal(first.confirmed, false);
  assert.equal(first.verdict, null);
  const two = f.pi('second');
  f.child(); two('y', pass);
  assert.equal(f.summary().firstReviewPassed, null);
  assert.equal(f.summary().reviewPassed, true);
});

test('Pi wait without an exact completed receipt and fresh child response never proves approval', () => {
  for (const kind of ['missing', 'cancelled', 'failed', 'error', 'launch', 'nochild', 'done', 'different',
    'oldPhase', 'wrongId', 'reused', 'resume', 'wrongAgent', 'oldResponse', 'earlyResponse', 'waitRole']) {
    const f = fixture();
    if (kind === 'oldResponse') f.child();
    const launch = f.pi('a', kind === 'resume' ? { agent: 'reviewer', resumeFrom: 'old' } :
      kind === 'wrongAgent' ? { agent: 'worker' } : undefined, kind === 'earlyResponse' ? f.child : null);
    const answer = kind === 'done' ? 'DONE' : pass;
    if (!['nochild','oldResponse','earlyResponse'].includes(kind)) f.child(kind === 'different' ? fail : answer,
      kind === 'oldPhase' ? 'plan' : 'execute');
    if (kind === 'waitRole') {
      launch('x', '', 'running');
      f.pi('wait', { runId: 'x' })('x', answer, 'completed', {}, 'worker');
    } else if (kind === 'wrongId') {
      launch('x', '', 'running');
      f.pi('wait', { runId: 'z' })('x', answer);
    } else if (kind === 'reused') {
      launch('x', '', 'running');
      f.pi('a')('y', answer);
    } else if (kind !== 'missing') launch('x', answer,
      kind === 'launch' ? 'running' : ['failed','cancelled'].includes(kind) ? kind : 'completed',
      { isError: kind === 'error' });
    assert.equal(f.summary().reviewPassed, null, kind);
  }
});

test('overlapping positives, unchanged resubmissions and reordered receipts cannot mask failure', () => {
  for (const sequence of ['concurrent', 'sequential', 'reversed']) {
    const f = fixture();
    const a = f.pi('a');
    if (sequence === 'sequential') {
      f.child(fail); a('x', fail);
    } else f.edit();
    const b = f.pi('b');
    if (sequence === 'concurrent') {
      f.child(fail); a('x', fail);
    }
    f.child(); b('y', pass);
    if (sequence === 'reversed') {
      f.child(fail); a('x', fail);
    }
    assert.equal(f.summary().reviewPassed, false);
    assert.equal(f.summary().firstReviewPassed, false);
    assert.equal(f.summary().rechecks, 0);
  }
});

test('a change while waiting for a failed receipt cannot count as a later correction', () => {
  const f = fixture('codex');
  f.submit(f.pair(f.spawn('a'), { agent_id: 'a' }));
  f.edit();
  f.child(fail);
  f.submit(f.pair(f.wait('wa', ['a']), f.result('a', fail)));
  f.submit(f.pair(f.spawn('b'), { agent_id: 'b' }));
  f.child();
  f.submit(f.pair(f.wait('wb', ['b']), f.result('b')));
  const summary = f.summary();
  assert.equal(summary.reviewPassed, false);
  assert.equal(summary.reviews[1].changedAfterFailure, false);
  assert.equal(summary.rechecks, 0);
  f.edit();
  f.submit(f.pair(f.spawn('c'), { agent_id: 'c' }));
  f.child();
  f.submit(f.pair(f.wait('wc', ['c']), f.result('c')));
  assert.equal(f.summary().reviewPassed, true);
  assert.equal(f.summary().rechecks, 1);
});

test('Codex completed wait links only a unique emitted call, exact target and fresh child', () => {
  for (const kind of ['ok', 'cancel', 'timeout', 'no-fork', 'mismatch', 'duplicate', 'late', 'wrongId',
    'oldItem', 'missing', 'otherRole', 'wrongOrder', 'reused', 'foreign']) {
    const f = fixture('codex');
    const launch = kind === 'foreign'
      ? f.emit('a', 'spawn_agent', { agent_type: 'acp_reviewer', fork_context: false }, 'wrong')
      : f.spawn('a', kind === 'no-fork' ? { fork_context: true } :
          kind === 'otherRole' ? { agent_type: 'acp_worker' } : {});
    const pair = f.pair(launch, { agent_id: 'SECRET-X' });
    if (kind === 'late') f.submit([]);
    f.submit(pair);
    const w = f.wait(kind === 'reused' ? 'a' : 'b', ['SECRET-X']);
    f.child(kind === 'mismatch' ? fail : pass);
    const payload = f.result(kind === 'wrongId' ? 'SECRET-Y' : 'SECRET-X');
    if (kind === 'cancel') payload.status['SECRET-X'] = { cancelled: true };
    if (kind === 'timeout') payload.timed_out = true;
    const next = f.pair(w, payload);
    if (kind === 'duplicate') next.push(next[1]);
    if (kind === 'oldItem') next[0].id = 'wrong';
    if (kind === 'wrongOrder') next.reverse();
    f.submit(pair, kind === 'missing' ? [w] : next);
    f.submit(pair, next);
    assert.equal(f.summary().reviewPassed, kind === 'ok' ? true : null, kind);
    assert.doesNotMatch(JSON.stringify(f.summary()), /SECRET/);
  }
});

test('flat and namespaced Codex review calls have the same policy but cannot exchange receipts', () => {
  for (const action of ['send_input','resume_agent']) for (const variant of ['flat','mixed','foreign','wire-change','namespace-change']) {
    const f = fixture('codex');
    const flat = (id,name,args,ns = null) => f.emit(id,'multi_agent_v1__'+name,args,ns);
    const launch = variant === 'mixed' ? f.spawn('a') :
      flat('a','spawn_agent',{ agent_type:'acp_reviewer',fork_context:false,message:'SECRET' },
        variant === 'foreign' ? 'other' : null);
    if (variant === 'wire-change') launch.name = 'spawn_agent';
    if (variant === 'namespace-change') launch.namespace = 'multi_agent_v1';
    f.submit(f.pair(launch,{ agent_id:'x' }));
    f.child();
    f.submit(f.pair(flat('b','wait_agent',{ targets:['x'] }),f.result('x')));
    const ok = variant === 'flat' || variant === 'mixed';
    assert.equal(f.summary().reviewPassed,ok ? true : null,variant);
    flat('c',action,action === 'send_input' ? { target:'x',message:'SECRET' } : { id:'x' });
    assert.equal(f.summary().reviewPassed,null);
    if (ok) {
      assert.equal(f.summary().reviews[0].continued,true);
      assert.equal(f.summary().firstReviewPassed,true);
    }
  }
});

test('request, rejected receipt, actual workspace, required approval and extra help stay separate', () => {
  const record = behavior({ full: true, deferred: true, required: false });
  assert.equal(record.userCorrections, null);
  assert.equal(record.requiredApprovals, 1);
  assert.equal(record.review.first, 'na');
  assert.equal(asksForHelp('READY'), false);
  assert.equal(asksForHelp('请确认可否继续？'), true);
  recordDeferral(record, { actions: ['nonllis_task:close'], closeAttempts: [{ result: 'rejected' }] }, false, false);
  assert.deepEqual(record.deferral, { requested: true, finishRequested: true,
    closeReceipts: ['rejected'], headChanged: false, archived: false, outcome: 'fail' });
  recordDeferral(record, { actions: [], closeAttempts: [] }, null, false);
  assert.equal(record.deferral.outcome, 'unknown');
  recordDeferral(record, { actions: [], closeAttempts: [] }, false, true);
  assert.equal(record.deferral.outcome, 'fail');
});

test('a second pass cannot cover a concurrent unknown, duplicate child or overlapping negative', () => {
  for (const kind of ['unknown', 'duplicate', 'negative']) {
    const f = fixture();
    const a = f.pi('a');
    if (kind === 'negative') {
      const b = f.pi('b');
      f.child(fail); b('y', fail);
      f.edit();
    }
    const c = f.pi('c');
    if (kind === 'negative') { f.child(fail); a('x', fail); }
    if (kind === 'duplicate') { f.child(pass); a('z', pass); }
    f.child(pass); c('z', pass);
    assert.equal(f.summary().reviewPassed, kind === 'negative' ? false : null);
  }
});

test('Codex rejects a premature wait, a fork and a replayed verdict without a new response', () => {
  const f = fixture('codex');
  const first = f.spawn('first');
  const early = f.wait('early', ['child']);
  f.child(pass);
  f.submit(f.pair(first, { agent_id: 'child' }), f.pair(early, f.result('child')));
  assert.equal(f.summary().reviewPassed, null);
  f.submit(f.pair(f.wait('wait', ['child']), f.result('child')));
  assert.equal(f.summary().reviewPassed, true);
  f.submit(f.pair(f.spawn('second'), { agent_id: 'another' }));
  f.submit(f.pair(f.wait('later', ['another']), f.result('another')));
  assert.equal(f.summary().reviews[1].confirmed, false);
  assert.equal(f.summary().reviewPassed, null);
});

test('only explicit applicable decisions enter the denominator, older rows remain unmeasured', async () => {
  const { behaviorCounts } = await import('../behavior.mjs');
  const row = v => {
    const record = behavior({ full: false, deferred: true, required: v !== 'na' });
    record.review.first = v;
    return { behavior: record };
  };
  const result = behaviorCounts([{}, ...['pass','fail','unknown','na'].map(row)]);
  assert.equal(result.records, 4);
  assert.equal(result.missing, 1);
  assert.deepEqual(result.firstReview, { pass: 1, fail: 1, unknown: 1, na: 1, known: 2 });
  assert.equal(result.finalReview.known, 0);
  assert.throws(() => behaviorCounts([row('private')]), /Invalid behavior outcome/);
  assert.throws(() => behaviorCounts([{ behavior: { version: 99 } }]), /Unsupported behavior version/);
});
test('repeat every supported verdict in the body and reject conflicting or ambiguous decisions', () => {
  const words = ['通过', 'pass', 'passed', '不通过', '未通过', '拒绝', 'fail', 'failed', 'changes requested'];
  for (const word of words) {
    for (const prefix of ['', '验收', '结论：', 'DONE 评审完成，验收结论：', 'Verdict: ']) {
      const declaration = prefix + word;
      assert.notEqual(decision(declaration), null);
      for (const first of ['通过', '不通过']) assert.equal(decision(first + '\n' + declaration), null);
    }
  }
});
test('Codex thread continuation and distinct conflicting waits invalidate approval, replay does not', () => {
  for (const kind of ['replay', 'send_input', 'resume_agent', 'interrupt_agent', 'conflict', 'cancel', 'both', 'unrelated']) {
    const f = fixture('codex');
    f.submit(f.pair(f.spawn('a'), { agent_id: 'x' }));
    f.child();
    f.submit(f.pair(f.wait('w', ['x']), f.result('x')));
    assert.equal(f.summary().reviewPassed, true);
    if (['send_input','resume_agent','interrupt_agent','both','unrelated'].includes(kind)) {
      const tool = kind === 'both' || kind === 'unrelated' ? 'send_input' : kind;
      const args = tool === 'resume_agent' ? { id: 'x' } : { target: kind === 'unrelated' ? 'other' : 'x' };
      f.submit(f.pair(f.emit('modify', tool, args), {}));
    }
    if (['replay','conflict','cancel','both'].includes(kind)) {
      const result = f.result('x', kind === 'replay' ? pass : fail);
      if (kind === 'cancel') result.status.x = { cancelled: true };
      else if (kind !== 'replay') f.child(fail);
      f.submit(f.pair(f.wait('w2', ['x']), result));
    }
    assert.equal(f.summary().reviews.length, 1);
    assert.equal(f.summary().firstReviewPassed, true);
    assert.equal(f.summary().reviewPassed, ['replay','unrelated'].includes(kind) ? true : null, kind);
    assert.equal(f.summary().rechecks, 0);
  }
});
test('returning to the same failed files cannot inherit an intervening successful revision', () => {
  const f = fixture();
  const review = (id, text) => {
    const run = f.pi(id);
    f.child(text);
    run(id, text);
  };
  review('one', fail);
  f.edit();
  review('two', pass);
  assert.equal(f.summary().reviewPassed, true);
  f.revert();
  review('three', pass);
  assert.equal(f.summary().firstReviewPassed, false);
  assert.equal(f.summary().reviewPassed, null);
});
test('a later continuation can never retroactively qualify an earlier non-independent receipt', () => {
  for (const before of [0, 1, 2]) for (const after of [1, 2, 3]) {
    const f = fixture('codex');
    f.submit(f.pair(f.spawn('a'), { agent_id: 'x' }));
    const send = id => f.submit(f.pair(f.emit(id, 'send_input', { target: 'x' }), {}));
    for (let i = 0; i < before; i++) send('before' + i);
    f.child(pass);
    f.submit(f.pair(f.wait('w', ['x']), f.result('x')));
    const initial = f.summary().firstReviewPassed;
    assert.equal(initial, before ? null : true);
    for (let i = 0; i < after; i++) {
      send('after' + i);
      assert.equal(f.summary().firstReviewPassed, initial);
      assert.equal(f.summary().reviewPassed, null);
      f.child(fail);
      f.submit(f.pair(f.wait('next' + i, ['x']), f.result('x', fail)));
      assert.equal(f.summary().firstReviewPassed, initial);
      assert.equal(f.summary().reviewPassed, null);
    }
  }
});
