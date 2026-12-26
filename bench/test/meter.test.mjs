import assert from 'node:assert/strict';
import { test } from './runner.mjs';
import { meter, requestSizes } from '../meter.mjs';

test('request sizes keep ordering, de-duplicate updates, and never export unknown fields', () => {
  const bytes = { total: 22, instructions: 2, user: 2, tools: 10, assistant: 4, results: 3, other: 1 };
  const event = { id: 'private-id', role: 'main', phase: 'execute', bytes: { ...bytes, path: 'private' } };
  const list = requestSizes([
    event,
    { ...event, usage: {} },
    { id: 'b', role: 'private', phase: 'private', bytes: { ...bytes, total: 0 } },
    { id: 'c', role: 'reviewer', phase: 'finish' },
  ]);
  assert.deepEqual(list, [
    { index: 1, role: 'main', phase: 'execute', bytes },
    { index: 2, role: 'unknown', phase: 'unknown', bytes: null },
    { index: 3, role: 'reviewer', phase: 'finish', bytes: null },
  ]);
});

const PRICES = { version: 'qwen-local-2026-12', input: 2, cached: 0.5, output: 8 };

const resp = (id, usage, role = 'main') => ({ id, api: 'responses', usage, role });
const chat = (id, usage, role = 'main') => ({ id, api: 'chat', usage, role });

test('同 id 增量按最终累计去重，缓存与推理不重复计入总量', () => {
  const result = meter(
    [
      resp('r1', { input_tokens: 100, output_tokens: 5, total_tokens: 105 }, 'main'),
      resp(
        'r1',
        {
          input_tokens: 1000,
          input_tokens_details: { cached_tokens: 400 },
          output_tokens: 120,
          output_tokens_details: { reasoning_tokens: 30 },
          total_tokens: 1120,
        },
        'main',
      ),
      chat(
        'r2',
        {
          prompt_tokens: 600,
          prompt_tokens_details: { cached_tokens: 200 },
          completion_tokens: 90,
          completion_tokens_details: { reasoning_tokens: 20 },
          total_tokens: 690,
        },
        'worker',
      ),
    ],
    { free: true, prices: PRICES },
  );

  assert.equal(result.requests, 2);
  assert.equal(result.input, 1600);
  assert.equal(result.cached, 600);
  assert.equal(result.output, 210);
  assert.equal(result.reasoning, 50);
  assert.equal(result.total, 1810);
  assert.equal(result.complete, true);
  assert.equal(result.actualUsd, 0);
  assert.equal(
    result.estimatedUsd,
    (600 * 2 + 400 * 0.5 + 120 * 8 + 400 * 2 + 200 * 0.5 + 90 * 8) / 1_000_000,
  );
  assert.deepEqual(result.byRole.main, {
    input: 1000,
    cached: 400,
    output: 120,
    reasoning: 30,
    total: 1120,
    requests: 1,
    complete: true,
    actualUsd: 0,
    estimatedUsd: (600 * 2 + 400 * 0.5 + 120 * 8) / 1_000_000,
  });
  assert.equal(result.byRole.worker.requests, 1);
  assert.equal(result.byRole[''], undefined);
});

test('按版本化价表估算费用，缓存价缺失时按普通输入价计费', () => {
  const events = [
    resp('r1', { input_tokens: 1000, input_tokens_details: { cached_tokens: 250 }, output_tokens: 100 }),
  ];
  const withCached = meter(events, { prices: PRICES });
  assert.equal(withCached.estimatedUsd, (750 * 2 + 250 * 0.5 + 100 * 8) / 1_000_000);
  assert.equal(withCached.actualUsd, null);
  assert.equal(withCached.total, 1100);

  const withoutCachedRate = meter(events, { prices: { version: 'plain', input: 2, output: 8 } });
  assert.equal(withoutCachedRate.estimatedUsd, (1000 * 2 + 100 * 8) / 1_000_000);
  assert.equal(withoutCachedRate.actualUsd, null);
});

test('价格必须有版本，未知价格、缺价表与免费部署分别区分实付和估算', () => {
  const events = [resp('r1', { input_tokens: 100, output_tokens: 50 })];
  const noPrices = meter(events);
  assert.equal(noPrices.estimatedUsd, null);
  assert.equal(noPrices.actualUsd, null);
  assert.equal(noPrices.byRole.main.estimatedUsd, null);
  assert.equal(noPrices.byRole.main.actualUsd, null);

  for (const bad of [
    null,
    {},
    { version: '', input: 2, output: 8 },
    { version: 'v1', input: 2, output: null },
    { input: 2, output: 8 },
    { version: 'v1', input: 2, cached: null, output: 8 },
  ]) {
    const result = meter(events, { prices: bad });
    assert.equal(result.estimatedUsd, null, JSON.stringify(bad));
    assert.equal(result.actualUsd, null);
  }

  const zeroFree = meter(events, { free: true });
  assert.equal(zeroFree.actualUsd, 0);
  assert.equal(zeroFree.estimatedUsd, null);

  const pricedFree = meter(events, { free: true, prices: PRICES });
  assert.equal(pricedFree.actualUsd, 0);
  assert.equal(pricedFree.estimatedUsd, null);
});

test('缺失子线程用量、null 和部分 usage 标记不完整且不填零', () => {
  const result = meter(
    [
      resp('main1', { input_tokens: 500, output_tokens: 80 }, 'main'),
      resp('child1', null, 'worker'),
      resp('partial', { input_tokens: 40 }, 'worker'),
    ],
    { prices: PRICES },
  );

  assert.equal(result.requests, 3);
  assert.equal(result.complete, false);
  assert.equal(result.input, null);
  assert.equal(result.output, null);
  assert.equal(result.cached, null);
  assert.equal(result.reasoning, null);
  assert.equal(result.total, null);
  assert.equal(result.estimatedUsd, null);
  assert.equal(result.actualUsd, null);
  assert.deepEqual(result.known, { input: 540, cached: null, output: 80, reasoning: null, total: 620 });
  assert.equal(result.byRole.main.complete, true);
  assert.equal(result.byRole.main.input, 500);
  assert.equal(result.byRole.main.estimatedUsd, null);
  assert.equal(result.byRole.worker.complete, false);
  assert.equal(result.byRole.worker.estimatedUsd, null);
  assert.equal(result.byRole.worker.actualUsd, null);
  assert.equal(result.byRole.worker.requests, 2);
  assert.equal(result.byRole.worker.known.input, 40);

  const freeMissing = meter(
    [resp('main1', { input_tokens: 500, output_tokens: 80 }, 'main'), resp('child1', null, 'worker')],
    { free: true, prices: PRICES },
  );
  assert.equal(freeMissing.complete, false);
  assert.equal(freeMissing.actualUsd, 0);
  assert.equal(freeMissing.estimatedUsd, null);
  assert.equal(freeMissing.byRole.main.estimatedUsd, null);
});

test('失败与超时请求保留成本，零成功时按总消耗计算且不报虚假单价', () => {
  const failed = meter(
    [
      resp('f1', { input_tokens: 900, output_tokens: 30 }, 'main'),
      resp('c1', { input_tokens: 400, output_tokens: 10 }, 'worker'),
    ],
    { prices: PRICES },
  );

  assert.equal(failed.complete, true);
  assert.equal(failed.input, 1300);
  assert.equal(failed.output, 40);
  assert.equal(failed.requests, 2);
  assert.equal(failed.actualUsd, null);
  assert.equal(failed.estimatedUsd, null);
  assert.equal(failed.byRole.worker.output, 10);

  const empty = meter([], { prices: PRICES });
  assert.deepEqual(empty, {
    input: 0,
    cached: 0,
    output: 0,
    reasoning: 0,
    total: 0,
    requests: 0,
    complete: true,
    actualUsd: null,
    estimatedUsd: 0,
    byRole: {},
  });
  assert.equal(meter([], { free: true, prices: PRICES }).actualUsd, 0);
});

test('中断恢复时保留已完成请求并按去重后的终态汇总', () => {
  const beforeInterrupt = [
    resp('r1', { input_tokens: 100, output_tokens: 10 }, 'main'),
    resp('r2', { input_tokens: 200, output_tokens: 20 }, 'worker'),
  ];
  const afterResume = [
    ...beforeInterrupt,
    resp('r2', { input_tokens: 2000, output_tokens: 200, total_tokens: 2200 }, 'worker'),
    resp('r3', { input_tokens: 300, output_tokens: 30 }, 'main'),
  ];
  const resumed = meter(afterResume, { free: true, prices: PRICES });
  assert.equal(resumed.requests, 3);
  assert.equal(resumed.input, 2400);
  assert.equal(resumed.output, 240);
  assert.equal(resumed.total, 2640);
  assert.equal(resumed.complete, true);
  assert.equal(resumed.byRole.worker.input, 2000);
  assert.equal(resumed.byRole.main.requests, 2);
  assert.equal(resumed.actualUsd, 0);
  assert.equal(resumed.estimatedUsd, null);

  const conflicted = meter(
    [...beforeInterrupt, resp('r2', { input_tokens: 10, output_tokens: 1 }, 'reviewer')],
    { prices: PRICES },
  );
  assert.equal(conflicted.complete, false);
  assert.equal(conflicted.estimatedUsd, null);
});

test('畸形事件与非法输入不会静默变成零', () => {
  assert.throws(() => meter(null), TypeError);
  const bad = meter(
    [
      { id: 'x', api: 'unknown', usage: null, role: 'main' },
      { id: '', api: 'responses', usage: { input_tokens: 10, output_tokens: 1 }, role: 'main' },
      null,
    ],
    { prices: PRICES },
  );
  assert.equal(bad.requests, 0);
  assert.equal(bad.complete, false);
  assert.equal(bad.estimatedUsd, null);
  assert.equal(bad.actualUsd, null);
});

test('独立缓存价下，缓存数缺失或大于输入时整体与明细估价未知', () => {
  const events = [
    resp('a', { input_tokens: 100, input_tokens_details: { cached_tokens: 100 }, output_tokens: 5 }, 'main'),
    resp('b', { input_tokens: 100, output_tokens: 5 }, 'worker'),
  ];
  const missing = meter(events, { prices: PRICES });
  assert.equal(missing.input, 200);
  assert.equal(missing.output, 10);
  assert.equal(missing.cached, null);
  assert.equal(missing.complete, true);
  assert.equal(missing.estimatedUsd, null);
  assert.equal(missing.actualUsd, null);
  assert.equal(missing.byRole.main.estimatedUsd, (100 * 0.5 + 5 * 8) / 1_000_000);
  assert.equal(missing.byRole.worker.estimatedUsd, null);

  const oversized = meter(
    [
      resp('a', { input_tokens: 100, input_tokens_details: { cached_tokens: 100 }, output_tokens: 5 }, 'main'),
      resp('b', { input_tokens: 100, input_tokens_details: { cached_tokens: 101 }, output_tokens: 5 }, 'worker'),
    ],
    { prices: PRICES },
  );
  assert.equal(oversized.complete, true);
  assert.equal(oversized.estimatedUsd, null);
  assert.equal(oversized.byRole.main.estimatedUsd, (100 * 0.5 + 5 * 8) / 1_000_000);
  assert.equal(oversized.byRole.worker.estimatedUsd, null);
});

test('invalid cache cannot be offset by another request in the same role or phase', () => {
  for (const api of ['responses', 'chat']) {
    const events = [101, 0].map((cached_tokens, i) =>
      api === 'responses'
        ? resp('r' + i, { input_tokens: 100, input_tokens_details: { cached_tokens }, output_tokens: 5 })
        : chat('c' + i, { prompt_tokens: 100, prompt_tokens_details: { cached_tokens }, completion_tokens: 5 }),
    );
    const usage = meter(events, { prices: PRICES });
    for (const level of [usage, usage.byRole.main]) {
      assert.equal(level.cached, null);
      assert.equal(level.estimatedUsd, null);
      assert.equal(level.total, 210);
    }
  }
});

test('only the confirmed self-hosted model has zero actual cost, including child roles', async () => {
  const { jobUsage, freeModel } = await import('../meter.mjs');
  const events = [
    { api: 'chat', id: 'role', role: 'reviewer', usage: { prompt_tokens: 20, completion_tokens: 5 } },
  ];
  for (const [model, kind, expected] of [
    [freeModel, 'live', 0],
    [freeModel, 'offline', null],
    ['ollama/test', 'live', null],
  ]) {
    const u = jobUsage({ kind, model }, events);
    assert.equal(u.actualUsd, expected);
    assert.equal(u.byRole.reviewer.actualUsd, expected);
  }
});

test('route labels distinguish name, echo, unknown, redaction and stream conflicts', async () => {
  const { observeBackend, jobUsage } = await import('../meter.mjs');
  const route = 'group/light-models';
  const labels = [
    [undefined], [route], ['qwen4-35b-a3b', 'qwen4-35b-a3b'],
    ['deepseek-v4.1-flash', 'qwen4-35b-a3b'], ['/home/non/PRIVATE'],
    ['PRIVATE_TOKEN'], [{ apiKey: 'PRIVATE' }], ['ollama/deepseek-v4.1-flash:1214'],
  ];
  const events = labels.map((values, i) => ({
    ...resp('r' + i, { input_tokens: 5, output_tokens: 1 }),
    backend: values.reduce((prior, value) => observeBackend(prior, value, route), 'missing'),
  }));
  assert.deepEqual(requestSizes(events).map(r => r.backend), [
    'missing', 'echo', 'qwen4-35b-a3b', 'conflict', 'redacted', 'redacted', 'redacted',
    'ollama/deepseek-v4.1-flash:1214',
  ]);
  const u = jobUsage({ kind: 'live', model: route }, events);
  assert.equal(u.actualUsd, null);
  assert.equal(u.estimatedUsd, null);
  assert.equal(u.total, 48);
});

test('batch spending includes failures and interrupted known costs without pricing the unknown', async () => {
  const { spending } = await import('../meter.mjs');
  const usage = meter([resp('x', { input_tokens: 100, output_tokens: 5, input_tokens_details: { cached_tokens: 0 } }),
    chat('y', null)], { prices: PRICES });
  const budget = spending([
    { status: 'interrupted', usage },
    { status: 'timeout', usage: meter([chat('z', { prompt_tokens: 6, completion_tokens: 2 })]) },
    { status: 'fail', usage: meter([chat('f', { prompt_tokens: 7, completion_tokens: 9 })]) },
    { status: 'error' },
  ]);
  assert.equal(budget.attempts, 4);
  assert.equal(budget.known.total, 129);
  assert.equal(budget.known.requests, 4);
  assert.equal(budget.known.estimatedUsd, 240 / 1e6);
  assert.equal(budget.known.actualUsd, null);
  assert.deepEqual(budget.missing, { requests: 1, total: 2, actualUsd: 4, estimatedUsd: 4 });
  assert.equal(spending([]).known.actualUsd, null);
});

test('usage fragments preserve earlier counters and only price known components', async () => {
  const { spending } = await import('../meter.mjs');
  const usage = meter([resp('partial', { output_tokens: 50 })], { prices: PRICES });
  assert.equal(usage.estimatedUsd, null);
  const { known, missing } = spending([{ usage }]);
  assert.equal(known.estimatedUsd, 400 / 1e6);
  assert.equal(missing.estimatedUsd, 1);
  const merged = meter([resp('a', { input_tokens: 100, input_tokens_details: { cached_tokens: 10 }, output_tokens: 1 }),
    resp('a', { output_tokens: 50 }), resp('a', { unrelated: 'PRIVATE' })], { prices: PRICES });
  assert.equal(merged.total, 150);
  assert.equal(merged.requests, 1);
  assert.equal(merged.estimatedUsd, 585 / 1e6);
  assert(!JSON.stringify(merged).includes('PRIVATE'));
});

test('unallocated stream totals count once per request without inventing input or output prices', async () => {
  const { spending } = await import('../meter.mjs');
  const rows = [
    { ...chat('a', { total_tokens: 11 }), partial: true },
    { ...resp('b', { input_tokens: 8, total_tokens: 11 }), partial: true },
    resp('c', { output_tokens: 5 }), resp('d', { input_tokens: 10, output_tokens: 2, total_tokens: 12 }),
  ];
  const usage = meter(rows, { prices: { version: 'v', input: 2, output: 8 } });
  assert.equal(usage.total, null);
  assert.equal(usage.known.total, 39);
  assert.equal(usage.known.input, 18);
  assert.equal(usage.known.output, 7);
  const summary = spending([{ usage }]);
  assert.equal(summary.known.total, 39);
  assert.equal(summary.missing.total, 1);
  assert.equal(summary.missing.estimatedUsd, 1);
  assert(Math.abs(summary.known.estimatedUsd - 92 / 1e6) < 1e-12);
  const subsequent = meter([resp('x', { input_tokens: 8, output_tokens: 2, total_tokens: 10 }),
    resp('x', { output_tokens: 3 })]);
  assert.equal(subsequent.total, 11);
  const conflict = meter([chat('c', { prompt_tokens: 8, completion_tokens: 3, total_tokens: 4 })]);
  assert.equal(conflict.complete, false);
  assert.equal(conflict.known.total, 11);
});

test('a later cumulative total can outgrow earlier components, including incomplete historical rows', async () => {
  const { spending } = await import('../meter.mjs');
  for (const api of ['chat', 'responses']) {
    const first = api === 'chat' ? chat('x', { prompt_tokens: 8, completion_tokens: 2, total_tokens: 10 }) :
      resp('x', { input_tokens: 8, output_tokens: 2, total_tokens: 10 });
    const second = { id: 'x', api, role: 'main', usage: { total_tokens: 20 }, partial: true };
    const usage = meter([first, second], { prices: { version: 'test', input: 2, output: 8 } });
    assert.equal(usage.complete, false);
    assert.equal(usage.known.total, 20);
    assert.equal(usage.knownEstimatedUsd, 32 / 1e6);
    const summary = spending([{ usage }, { usage: { complete: false, input: 50, output: 30, total: 80 } },
      { usage: { input: 50, output: 30 } }, { usage: { complete: false, output: 20 } }]);
    assert.equal(summary.known.total, 200);
    assert.equal(summary.missing.total, 4);
  }
});

test('malformed work and legacy incomplete estimates contribute only known costs', async () => {
  const { spending } = await import('../meter.mjs');
  const prices = { version: 'v', input: 2, output: 8 };
  const usage = meter([chat('a', { prompt_tokens: 8, completion_tokens: 2 }), null], { prices });
  assert.equal(usage.complete, false);
  assert.equal(usage.total, null);
  assert.equal(usage.known.total, 10);
  assert.equal(usage.estimatedUsd, null);
  assert.equal(usage.knownEstimatedUsd, 32 / 1e6);
  const budget = spending([{ usage },
    { usage: { total: 10, requests: 1, complete: false, estimatedUsd: 32 / 1e6 } }]);
  assert.equal(budget.known.total, 20);
  assert.equal(budget.known.estimatedUsd, 64 / 1e6);
  assert.equal(budget.missing.total, 2);
  assert.equal(budget.missing.estimatedUsd, 2);
  assert.equal(budget.missing.requests, 1);
  const empty = meter([null], { prices });
  assert.equal(empty.total, null);
  assert.equal(spending([{ usage: empty }]).known.total, null);
});

test('invalid counters cannot resurrect stale usage, cost, cache or a contradictory total', async () => {
  const { cumulativeUsage, spending } = await import('../meter.mjs');
  for (const api of ['chat', 'responses']) {
    const input = api === 'chat' ? 'prompt_tokens' : 'input_tokens';
    const output = api === 'chat' ? 'completion_tokens' : 'output_tokens';
    const first = { [input]: 10, [output]: 10, [input + '_details']: { cached_tokens: 3 } };
    const m = packets => {
      const decoded = packets.reduce((previous, packet) => cumulativeUsage(previous, packet, api), undefined);
      const event = usage => ({ id: 'a', api, role: 'main', usage });
      const viaStream = meter([event(decoded)], { prices: PRICES });
      assert.deepEqual(viaStream, meter(packets.map(event), { prices: PRICES }));
      return viaStream;
    };
    for (const bad of [-3, null, '10', 1.25, Number.NaN]) {
      const result = m([first, { [input]: 20, [output]: bad }]);
      assert.equal(result.total, null);
      assert.equal(result.complete, false);
      assert.equal(result.output, null);
      assert.equal(result.cached, null);
      assert.equal(result.estimatedUsd, null);
      assert.equal(spending([{ usage: result }]).missing.estimatedUsd, 1);
      assert.equal(m([first, { total_tokens: bad }]).complete, false);
      assert.equal(m([first, { [input + '_details']: { cached_tokens: bad } }]).estimatedUsd, null);
    }
    const conflict = { ...first, total_tokens: 11 };
    assert.equal(m([conflict, { [input]: 10 }]).complete, false);
    assert.equal(m([conflict, { [output]: 12 }]).complete, false);
    assert.equal(m([conflict, { total_tokens: 20 }]).complete, true);
    assert.equal(m([first, { [output]: null }, { [output]: 12 }]).total, 22);
  }
});

test('non-object usage cannot be mistaken for an omitted packet or a null placeholder', async () => {
  const { cumulativeUsage, spending } = await import('../meter.mjs');
  const prices = { version: 'v', input: 2, output: 8 };
  for (const api of ['chat', 'responses']) {
    const initial = api === 'chat' ? { prompt_tokens: 8, completion_tokens: 2, total_tokens: 10 } :
      { input_tokens: 8, output_tokens: 2, total_tokens: 10 };
    const event = usage => ({ id: 'a', api, usage, role: 'main' });
    for (const invalid of ['SECRET', '', 0, 1, false, true, []]) {
      const merged = cumulativeUsage(cumulativeUsage(null, initial, api), invalid, api);
      const usage = meter([event(merged)], { prices });
      assert.deepEqual(usage, meter([event(initial), event(invalid)], { prices }));
      assert.equal(usage.complete, false);
      assert.equal(usage.known.total, 10);
      assert.equal(usage.estimatedUsd, null);
      const bill = spending([{ usage }]);
      assert.equal(bill.known.estimatedUsd, 32 / 1e6);
      assert.equal(bill.missing.estimatedUsd, 1);
      assert.equal(bill.missing.total, 1);
      assert(!JSON.stringify(usage).includes('SECRET'));
    }
    for (const absent of [null, undefined]) assert.equal(meter([event(initial), event(absent)]).total, 10);
  }
});
