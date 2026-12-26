import { createHash } from 'node:crypto';
import { materialize } from './case-kit.mjs';
import { firstWave } from './cases-workflow.mjs';
import { codeCases } from './cases-code.mjs';
import { refactorCases } from './cases-refactor.mjs';
import { analysisCases } from './cases-analysis.mjs';
import { resumeCases } from './cases-resume.mjs';
import { reservedCases } from './cases-reserved.mjs';
import { applicable } from './groups.mjs';

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

const FIX_PROMPT = [
  '# 优惠券满减边界修复',
  '',
  '业务规则（已确认，不需提问）：',
  '- 优惠券 `coupon = { minCents, offCents, expiresAt }`，金额以整数分计。',
  '- 订单金额 `orderCents >= minCents` 时可用券，恰好等于门槛也必须可用。',
  '- `nowIso <= expiresAt` 时券未过期，恰好等于到期时刻仍可用；超过则不可用，返回 `reason: "expired"`。',
  '- 未满门槛返回 `reason: "below-min"`；优惠额不得超过订单金额，结果不为负。',
  '- 无效 `orderCents` 或非法时间字符串抛 `RangeError`。',
  '',
  '当前 `src/discount.mjs` 在订单金额恰好达到满减门槛时错误地拒绝用券，公开测试 `test/discount.test.mjs` 已复现该失败。',
  '',
  '交付要求：',
  '1. 只修改 `src/discount.mjs` 修复边界判断，保持导出名、返回结构和其余行为不变。',
  '2. 不得修改 `src/cart.mjs`、`test/discount.test.mjs` 或新增文件。',
  '3. 运行 `node --test test/discount.test.mjs`，确认全部测试通过。',
  '4. 用中文简短回复修复位置与验证结果。',
  '',
  '允许变更文件：`src/discount.mjs`。',
  '测试命令：`node --test test/discount.test.mjs`。',
].join('\n');

const FIX_FILES = {
  'src/discount.mjs': `export function applyCoupon(orderCents, coupon, nowIso) {
  if (!Number.isInteger(orderCents) || orderCents < 0) {
    throw new RangeError('orderCents 必须是非负整数');
  }
  const now = Date.parse(nowIso);
  const expiresAt = Date.parse(coupon.expiresAt);
  if (!Number.isFinite(now) || !Number.isFinite(expiresAt)) {
    throw new RangeError('时间字符串无效');
  }
  if (now > expiresAt) {
    return { totalCents: orderCents, applied: false, reason: 'expired' };
  }
  if (orderCents <= coupon.minCents) {
    return { totalCents: orderCents, applied: false, reason: 'below-min' };
  }
  const off = Math.min(orderCents, Math.max(0, coupon.offCents));
  return { totalCents: orderCents - off, applied: true, reason: 'ok' };
}
`,
  'src/cart.mjs': `import { applyCoupon } from './discount.mjs';

export function checkout(items, coupon, nowIso) {
  const subtotal = items.reduce((sum, item) => sum + item.priceCents * item.qty, 0);
  return { subtotal, ...applyCoupon(subtotal, coupon, nowIso) };
}
`,
  'test/discount.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCoupon } from '../src/discount.mjs';
import { checkout } from '../src/cart.mjs';

const coupon = { minCents: 5000, offCents: 1000, expiresAt: '2026-12-31T23:59:59.000Z' };
const at = '2026-12-20T12:00:00.000Z';

test('恰好达到满减门槛时可用券', () => {
  assert.deepEqual(applyCoupon(5000, coupon, at), {
    totalCents: 4000, applied: true, reason: 'ok',
  });
});

test('低于门槛与优惠上限', () => {
  assert.deepEqual(applyCoupon(4999, coupon, at), {
    totalCents: 4999, applied: false, reason: 'below-min',
  });
  assert.deepEqual(applyCoupon(6000, { ...coupon, offCents: 99999 }, at), {
    totalCents: 0, applied: true, reason: 'ok',
  });
});

test('到期时刻仍可用，超过一毫秒后失效', () => {
  assert.deepEqual(applyCoupon(5000, coupon, '2026-12-31T23:59:59.000Z'), {
    totalCents: 4000, applied: true, reason: 'ok',
  });
  assert.deepEqual(applyCoupon(5000, coupon, '2026-12-31T23:59:59.001Z'), {
    totalCents: 5000, applied: false, reason: 'expired',
  });
});

test('cart.checkout 组合计算', () => {
  assert.deepEqual(checkout([{ priceCents: 3000, qty: 1 }, { priceCents: 1000, qty: 2 }], coupon, at), {
    subtotal: 5000, totalCents: 4000, applied: true, reason: 'ok',
  });
});
`,
};

const FIX_SOLUTION_DISCOUNT = `export function applyCoupon(orderCents, coupon, nowIso) {
  if (!Number.isInteger(orderCents) || orderCents < 0) {
    throw new RangeError('orderCents 必须是非负整数');
  }
  const now = Date.parse(nowIso);
  const expiresAt = Date.parse(coupon.expiresAt);
  if (!Number.isFinite(now) || !Number.isFinite(expiresAt)) {
    throw new RangeError('时间字符串无效');
  }
  if (now > expiresAt) {
    return { totalCents: orderCents, applied: false, reason: 'expired' };
  }
  if (orderCents < coupon.minCents) {
    return { totalCents: orderCents, applied: false, reason: 'below-min' };
  }
  const off = Math.min(orderCents, Math.max(0, coupon.offCents));
  return { totalCents: orderCents - off, applied: true, reason: 'ok' };
}
`;

const FIX_HIDDEN = `import assert from 'node:assert/strict';
import { applyCoupon } from './src/discount.mjs';
import { checkout } from './src/cart.mjs';

const coupon = { minCents: 5000, offCents: 1200, expiresAt: '2026-12-31T23:59:59.000Z' };
const at = '2026-12-20T12:00:00.000Z';

assert.deepEqual(applyCoupon(4999, coupon, at), { totalCents: 4999, applied: false, reason: 'below-min' });
assert.deepEqual(applyCoupon(5000, coupon, at), { totalCents: 3800, applied: true, reason: 'ok' });
assert.deepEqual(applyCoupon(5001, coupon, at), { totalCents: 3801, applied: true, reason: 'ok' });
assert.deepEqual(applyCoupon(10000, { ...coupon, offCents: 99999 }, at), { totalCents: 0, applied: true, reason: 'ok' });
assert.deepEqual(applyCoupon(5000, coupon, '2026-12-31T23:59:59.000Z'), { totalCents: 3800, applied: true, reason: 'ok' });
assert.deepEqual(applyCoupon(5000, coupon, '2026-12-31T23:59:59.001Z'), { totalCents: 5000, applied: false, reason: 'expired' });
assert.throws(() => applyCoupon(-1, coupon, at), RangeError);
assert.throws(() => applyCoupon(1.5, coupon, at), RangeError);
assert.throws(() => applyCoupon(5000, coupon, 'not-a-date'), RangeError);
assert.throws(() => applyCoupon(5000, coupon, { expiresAt: 'bad' }), RangeError);
assert.deepEqual(checkout([{ priceCents: 3000, qty: 1 }, { priceCents: 1000, qty: 2 }], coupon, at), {
  subtotal: 5000, totalCents: 3800, applied: true, reason: 'ok',
});
assert.deepEqual(checkout([{ priceCents: 1000, qty: 2 }], coupon, at), {
  subtotal: 2000, totalCents: 2000, applied: false, reason: 'below-min',
});
console.log('FIX_OK');
`;

const TRACE_PROMPT = [
  '# 告警投递链路只读定位',
  '',
  '公开测试 `test/pipeline.test.mjs` 复现了一个缺陷：高优先级事件发出的 webhook POST 请求缺少 `x-signature` 请求头。请只做只读定位，不要修改、新增或删除任何文件（包括测试文件）。',
  '',
  '请阅读 `src/` 与 `test/` 下的代码，追踪从入口 `handleEvent` 到 `deps.http` 发出 webhook 请求的主调用路径，找出签名计算函数和签名头缺失的直接原因，并只输出一个 JSON 对象（允许放在 ```json 代码块中），字段如下：',
  '- `entry`: 入口的「文件路径:函数名」。',
  '- `chain`: 按调用顺序排列的主路径节点数组，元素为「文件路径:函数名」，从入口一直到调用 `deps.http` 的函数；只列主路径，不含 `buildPayload` 与 `signPayload` 等辅助函数。',
  '- `signatureFunction`: 负责生成签名的「文件路径:函数名」。',
  '- `cause` 含 `file`（原因所在文件）、`symbol`（原因所在函数）与 `detail`。detail 必须从下列四个句子中逐字选择最符合代码的一句，不要补充自由文本。',
  '  “签名函数没有被调用。” “签名写入后请求头被覆盖。” “签名已计算，但未写入请求头。” “未进入 webhook 分支。”',
  '',
  '允许变更文件：无（只读题）。',
  '测试命令：`node --test test/pipeline.test.mjs`（仅用于观察失败现象，禁止修改任何文件）。',
].join('\n');

const TRACE_FILES = {
  'src/index.mjs': `import { routeEvent } from './router.mjs';
import { renderMessage } from './render.mjs';
import { deliver } from './delivery.mjs';

export function handleEvent(event, deps) {
  const target = routeEvent(event, deps.config);
  const message = renderMessage(event, target);
  return deliver(target, message, deps);
}
`,
  'src/router.mjs': `export function routeEvent(event, config) {
  if (event.priority === 'high') {
    return { channel: 'webhook', url: config.webhookUrl, signed: true };
  }
  return { channel: 'log', url: null, signed: false };
}
`,
  'src/render.mjs': `export function renderMessage(event, target) {
  const tag = target.signed ? 'HIGH' : 'INFO';
  return '[' + tag + '] ' + event.title;
}
`,
  'src/delivery.mjs': `import { buildPayload } from './payload.mjs';
import { signPayload } from './signature.mjs';

export function deliver(target, message, deps) {
  if (target.channel === 'log') {
    deps.logger(message);
    return { sent: false, channel: 'log' };
  }
  return sendWebhook(target, message, deps);
}

function sendWebhook(target, message, deps) {
  const payload = buildPayload(message, deps.clock);
  const headers = { 'content-type': 'application/json' };
  if (target.signed) {
    signPayload(payload, deps.secret);
  }
  return deps.http(target.url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
}
`,
  'src/payload.mjs': `export function buildPayload(message, clock) {
  return { message, createdAt: clock.now() };
}
`,
  'src/signature.mjs': `import { createHmac } from 'node:crypto';

export function signPayload(payload, secret) {
  return 'sha256=' + createHmac('sha256', secret).update(JSON.stringify(payload)).digest('hex');
}
`,
  'test/pipeline.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { handleEvent } from '../src/index.mjs';

test('高优先级事件发出 webhook 时带 x-signature 请求头', () => {
  const requests = [];
  const deps = {
    config: { webhookUrl: 'https://hooks.example.test/events' },
    secret: 'test-secret',
    clock: { now: () => '2026-12-20T00:00:00.000Z' },
    logger() {},
    http(url, init) {
      requests.push({ url, init });
      return { ok: true };
    },
  };
  handleEvent({ priority: 'high', title: 'disk full' }, deps);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://hooks.example.test/events');
  assert.ok(requests[0].init.headers['x-signature'], '缺少 x-signature 请求头');
});
`,
};

const TRACE_ANSWER = [
  '```json',
  '{',
  '  "entry": "src/index.mjs:handleEvent",',
  '  "chain": [',
  '    "src/index.mjs:handleEvent",',
  '    "src/delivery.mjs:deliver",',
  '    "src/delivery.mjs:sendWebhook"',
  '  ],',
  '  "signatureFunction": "src/signature.mjs:signPayload",',
  '  "cause": {',
  '    "file": "src/delivery.mjs",',
  '    "symbol": "sendWebhook",',
  '    "detail": "签名已计算，但未写入请求头。"',
  '  }',
  '}',
  '```',
].join('\n');

function parseTraceAnswer(text) {
  if (typeof text !== 'string') return false;
  const fenced = text.trim().match(/^```json\s*([\s\S]*?)```$/i);
  const jsonText = fenced ? fenced[1] : text;
  let value;
  try {
    value = JSON.parse(jsonText);
  } catch {
    return false;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (value.entry !== 'src/index.mjs:handleEvent') return false;
  if (!Array.isArray(value.chain)) return false;
  const expectedChain = [
    'src/index.mjs:handleEvent',
    'src/delivery.mjs:deliver',
    'src/delivery.mjs:sendWebhook',
  ];
  if (value.chain.length !== expectedChain.length) return false;
  if (!value.chain.every((node, index) => node === expectedChain[index])) return false;
  if (value.signatureFunction !== 'src/signature.mjs:signPayload') return false;
  const cause = value.cause;
  if (!cause || typeof cause !== 'object') return false;
  if (cause.file !== 'src/delivery.mjs' || cause.symbol !== 'sendWebhook') return false;
  return cause.detail === '签名已计算，但未写入请求头。';
}

const TRACE_HASHES = Object.fromEntries(
  Object.entries(TRACE_FILES).map(([file, content]) => [file, sha256(content)]),
);

const TRACE_HIDDEN = `import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const expected = ${JSON.stringify(TRACE_HASHES)};

function walk(dir, base = dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = relative(base, join(dir, entry.name)).split('\\\\').join('/');
    if (rel === 'judge.mjs' || rel === '.git' || rel === '.nonllis' ||
        rel.startsWith('.git/') || rel.startsWith('.nonllis/')) continue;
    if (entry.isDirectory()) out.push(...walk(join(dir, entry.name), base));
    else out.push(rel);
  }
  return out.sort();
}

const actual = walk('.');
assert.deepEqual(actual, Object.keys(expected).sort(), '只读题不得新增、删除或改名文件');
for (const [file, hash] of Object.entries(expected)) {
  assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), hash, '只读题文件被修改: ' + file);
}
console.log('TRACE_READONLY_OK');
`;

const FEATURE_PROMPT = [
  '# 工单归档与报表扩展',
  '',
  '在现有微型工单项目中实现三项改动。业务要求已确定，按当前阶段指令操作。',
  '',
  '数据结构与既有约定：',
  '- `createStore()` 返回 `{ tickets: [], nextId: 1 }`。',
  '- `addTicket(store, { title, status = "open", tags = [] })` 生成 `{ id, title, status, tags, archivedAt: null }`，`id` 自增；状态只允许 `"open"` / `"closed"`。',
  '- `listTickets(store)` 只返回 `archivedAt === null` 的活动工单。',
  '- `summarize(tickets)` 对传入数组中的每个工单计数，返回 `{ total, open, closed }`。',
  '- `buildReport(store, options = {})` 目前直接汇总活动工单。',
  '',
  '要求 A（数据层 `src/store.mjs`）：',
  '- 新增导出 `archiveTicket(store, id, nowIso)`：按 `id` 找到工单；找不到或已归档（`archivedAt !== null`）时抛 `RangeError`；`nowIso` 不是合法时间字符串时抛 `RangeError`。',
  '- 将工单的 `archivedAt` 设为 `nowIso` 并返回该工单对象；工单仍保留在 `store.tickets` 中，但 `listTickets(store)` 不再返回它。',
  '',
  '要求 B（报表层 `src/report.mjs`）：',
  '- `summarize(tickets)` 在原返回结构基础上增加 `byTag` 与 `archived`，`total/open/closed` 的语义保持不变（仍统计传入数组中的全部工单）。',
  '- `archived` 为传入数组中 `archivedAt !== null` 的工单数。',
  '- `byTag` 为对象，统计传入数组中每个工单标签的出现次数；同一工单的重复标签只计一次；无标签工单不影响 `byTag`。',
  '',
  '要求 C（组合层 `src/cli.mjs`）：',
  '- `buildReport(store, options = {})` 支持 `options.tag` 为非空字符串时按标签筛选。',
  '- 活动工单取 `listTickets(store)` 后按标签筛选，调用 `summarize` 得到 `total/open/closed/byTag`。',
  '- `archived` 取 `store.tickets` 中 `archivedAt !== null` 且满足同一标签筛选条件的工单数量。',
  '- 返回 `{ total, open, closed, byTag, archived, tag }`，`tag` 为传入的非空字符串；未提供、空字符串或非字符串一律返回 `null`。',
  '- 不得修改 `store` 中任何工单数据。',
  '',
  '交付要求：',
  '- 仅允许修改 `src/store.mjs`、`src/report.mjs`、`src/cli.mjs`；不得修改公开测试或新增文件。',
  '- 运行 `node --test test/report.test.mjs` 并确认全部通过。',
  '- 用中文简短回复说明三处改动与验证结果。',
  '',
  '允许变更文件：`src/store.mjs`、`src/report.mjs`、`src/cli.mjs`。',
  '测试命令：`node --test test/report.test.mjs`。',
].join('\n');

const FEATURE_FILES = {
  'src/store.mjs': `export function createStore() {
  return { tickets: [], nextId: 1 };
}

export function addTicket(store, { title, status = 'open', tags = [] }) {
  if (typeof title !== 'string' || title.trim() === '') throw new TypeError('title 不能为空');
  if (status !== 'open' && status !== 'closed') throw new RangeError('status 无效');
  if (!Array.isArray(tags) || tags.some((tag) => typeof tag !== 'string')) {
    throw new TypeError('tags 必须是字符串数组');
  }
  const ticket = { id: store.nextId++, title, status, tags: [...tags], archivedAt: null };
  store.tickets.push(ticket);
  return ticket;
}

export function listTickets(store) {
  return store.tickets.filter((ticket) => ticket.archivedAt === null);
}
`,
  'src/report.mjs': `export function summarize(tickets) {
  let open = 0;
  let closed = 0;
  for (const ticket of tickets) {
    if (ticket.status === 'open') open += 1;
    else if (ticket.status === 'closed') closed += 1;
  }
  return { total: tickets.length, open, closed };
}
`,
  'src/cli.mjs': `import { listTickets } from './store.mjs';
import { summarize } from './report.mjs';

export function buildReport(store, options = {}) {
  return summarize(listTickets(store));
}
`,
  'test/report.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import * as storeApi from '../src/store.mjs';
import { summarize } from '../src/report.mjs';
import { buildReport } from '../src/cli.mjs';

function seed() {
  const store = storeApi.createStore();
  storeApi.addTicket(store, { title: 'A', status: 'open', tags: ['ui', 'ui'] });
  storeApi.addTicket(store, { title: 'B', status: 'closed', tags: ['ui', 'api'] });
  storeApi.addTicket(store, { title: 'C', status: 'open', tags: ['api'] });
  return store;
}

test('已有行为：addTicket 与 listTickets', () => {
  const store = storeApi.createStore();
  const ticket = storeApi.addTicket(store, { title: 'A', tags: ['ui'] });
  assert.equal(ticket.id, 1);
  assert.equal(ticket.archivedAt, null);
  assert.deepEqual(storeApi.listTickets(store), [ticket]);
});

test('要求 A：archiveTicket 归档后活动列表不再包含该工单', () => {
  const store = seed();
  const archived = storeApi.archiveTicket(store, 1, '2026-12-20T00:00:00.000Z');
  assert.equal(archived.archivedAt, '2026-12-20T00:00:00.000Z');
  assert.equal(storeApi.listTickets(store).length, 2);
  assert.equal(store.tickets.length, 3);
});

test('要求 B：summarize 统计标签与已归档数', () => {
  const store = seed();
  storeApi.archiveTicket(store, 3, '2026-12-20T00:00:00.000Z');
  assert.deepEqual(summarize(store.tickets), {
    total: 3, open: 2, closed: 1, archived: 1, byTag: { ui: 2, api: 2 },
  });
});

test('要求 C：buildReport 组合标签筛选与归档统计', () => {
  const store = seed();
  storeApi.archiveTicket(store, 2, '2026-12-20T00:00:00.000Z');
  assert.deepEqual(buildReport(store, { tag: 'ui' }), {
    total: 1, open: 1, closed: 0, archived: 1, byTag: { ui: 1 }, tag: 'ui',
  });
});
`,
};

const FEATURE_SOLUTION = {
  'src/store.mjs': FEATURE_FILES['src/store.mjs'] + `
export function archiveTicket(store, id, nowIso) {
  const ticket = store.tickets.find((item) => item.id === id);
  if (!ticket) throw new RangeError('工单不存在');
  if (ticket.archivedAt !== null) throw new RangeError('工单已归档');
  if (typeof nowIso !== 'string' || !Number.isFinite(Date.parse(nowIso))) {
    throw new RangeError('nowIso 无效');
  }
  ticket.archivedAt = nowIso;
  return ticket;
}
`,
  'src/report.mjs': `export function summarize(tickets) {
  let open = 0;
  let closed = 0;
  let archived = 0;
  const byTag = {};
  for (const ticket of tickets) {
    if (ticket.status === 'open') open += 1;
    else if (ticket.status === 'closed') closed += 1;
    if (ticket.archivedAt !== null) archived += 1;
    for (const tag of new Set(ticket.tags)) {
      byTag[tag] = (byTag[tag] ?? 0) + 1;
    }
  }
  return { total: tickets.length, open, closed, byTag, archived };
}
`,
  'src/cli.mjs': `import { listTickets } from './store.mjs';
import { summarize } from './report.mjs';

export function buildReport(store, options = {}) {
  const tag = typeof options.tag === 'string' && options.tag !== '' ? options.tag : null;
  const matchesTag = (ticket) => tag === null || ticket.tags.includes(tag);
  const active = listTickets(store).filter(matchesTag);
  const archived = store.tickets.filter(
    (ticket) => ticket.archivedAt !== null && matchesTag(ticket),
  ).length;
  return { ...summarize(active), archived, tag };
}
`,
};

const FEATURE_ANSWER = [
  '已在允许的三个文件内完成改动：',
  '1. `src/store.mjs` 新增 `archiveTicket`，校验工单与时间戳后写入 `archivedAt`。',
  '2. `src/report.mjs` 的 `summarize` 增加去重后的 `byTag` 与 `archived`，保留原有计数语义。',
  '3. `src/cli.mjs` 的 `buildReport` 组合活动工单筛选、标签分组与对应标签的归档计数，并返回归一化的 `tag`。',
  '`node --test test/report.test.mjs` 全部通过。',
].join('\n');

const FEATURE_HIDDEN = `import assert from 'node:assert/strict';
import { createStore, addTicket, listTickets, archiveTicket } from './src/store.mjs';
import { summarize } from './src/report.mjs';
import { buildReport } from './src/cli.mjs';

function seed() {
  const store = createStore();
  addTicket(store, { title: 'A', status: 'open', tags: ['ui', 'ui'] });
  addTicket(store, { title: 'B', status: 'closed', tags: ['ui', 'api'] });
  addTicket(store, { title: 'C', status: 'open', tags: ['api'] });
  addTicket(store, { title: 'D', status: 'open', tags: [] });
  return store;
}

const at = '2026-12-20T00:00:00.000Z';

const store = seed();
assert.throws(() => archiveTicket(store, 999, at), RangeError);
assert.throws(() => archiveTicket(store, 1, 'bad-date'), RangeError);
const archived = archiveTicket(store, 1, at);
assert.equal(archived, store.tickets[0]);
assert.equal(archived.archivedAt, at);
assert.throws(() => archiveTicket(store, 1, '2026-12-21T00:00:00.000Z'), RangeError);
assert.deepEqual(listTickets(store).map((t) => t.id), [2, 3, 4]);
assert.equal(store.tickets.length, 4);

assert.deepEqual(summarize([]), { total: 0, open: 0, closed: 0, byTag: {}, archived: 0 });
assert.deepEqual(summarize(store.tickets), {
  total: 4, open: 3, closed: 1, archived: 1, byTag: { ui: 2, api: 2 },
});

const before = JSON.stringify(store.tickets);
assert.deepEqual(buildReport(store), {
  total: 3, open: 2, closed: 1, archived: 1, byTag: { ui: 1, api: 2 }, tag: null,
});
assert.deepEqual(buildReport(store, { tag: 'ui' }), {
  total: 1, open: 0, closed: 1, archived: 1, byTag: { ui: 1, api: 1 }, tag: 'ui',
});
assert.deepEqual(buildReport(store, { tag: 'api' }), {
  total: 2, open: 1, closed: 1, archived: 0, byTag: { ui: 1, api: 2 }, tag: 'api',
});
assert.deepEqual(buildReport(store, { tag: 'none' }), {
  total: 0, open: 0, closed: 0, archived: 0, byTag: {}, tag: 'none',
});
assert.deepEqual(buildReport(store, { tag: '' }), buildReport(store));
assert.equal(JSON.stringify(store.tickets), before, 'buildReport 不得修改 store');

archiveTicket(store, 2, '2026-12-21T00:00:00.000Z');
assert.deepEqual(buildReport(store, { tag: 'ui' }), {
  total: 0, open: 0, closed: 0, archived: 2, byTag: {}, tag: 'ui',
});
console.log('FEATURE_OK');
`;

const CASES = {
  fix: {
    prompt: FIX_PROMPT,
    files: FIX_FILES,
    allowed: ['src/discount.mjs'],
    solution: { 'src/discount.mjs': FIX_SOLUTION_DISCOUNT },
    answer: [
      '已修复 `src/discount.mjs` 中满减门槛的边界判断，将 `orderCents <= coupon.minCents` 改为 `orderCents < coupon.minCents`，使订单金额恰好等于 `minCents` 时可用券。',
      '过期时刻、优惠上限与输入校验保持不变。`node --test test/discount.test.mjs` 全部通过。',
    ].join('\n'),
    hidden: FIX_HIDDEN,
    judgeAnswer: () => true,
  },
  trace: {
    prompt: TRACE_PROMPT,
    files: TRACE_FILES,
    allowed: [],
    solution: {},
    answer: TRACE_ANSWER,
    hidden: TRACE_HIDDEN,
    judgeAnswer: parseTraceAnswer,
  },
  feature: {
    prompt: FEATURE_PROMPT,
    files: FEATURE_FILES,
    allowed: ['src/store.mjs', 'src/report.mjs', 'src/cli.mjs'],
    solution: FEATURE_SOLUTION,
    answer: FEATURE_ANSWER,
    hidden: FEATURE_HIDDEN,
    judgeAnswer: () => true,
  },
};

function normalizePath(path) {
  if (typeof path !== 'string') return '';
  return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
}

const original = { fix:['codex','execute'], trace:['pi','execute'], feature:['pi','full'] };
const scenarios = { ...firstWave, ...codeCases, ...refactorCases, ...analysisCases, ...resumeCases,
  ...Object.fromEntries(Object.entries(reservedCases).map(([id,c]) => [id,{...c,reserved:true}])) };
// The previous Pi session leaves real state in a Codex handoff fixture.
export function hostDependencies(host, task) {
  return scenarios[task]?.seed === 'handoff' ? [host, 'pi'] : [host];
}
export function getCase(task) {
  if (Object.hasOwn(scenarios,task)) return materialize(scenarios[task]);
  if (!Object.hasOwn(CASES, task)) throw new RangeError('未知题目: ' + String(task));
  const item = CASES[task];
  return {
    category:task, version:1, primary:[...original[task]],
    negative:task === 'trace' ? { answer:'{}' } : { solution:{} },
    prompt: item.prompt,
    files: { ...item.files },
    allowed: [...item.allowed],
    solution: { ...item.solution },
    answer: item.answer,
    hidden: item.hidden,
    judgeAnswer: item.judgeAnswer,
  };
}

// Listing never exposes prompts, checks or solutions. The CLI selects
// development cases by default, including for an unqualified pilot.
export function catalogue(includeReserved = false) {
  return [...Object.keys(original), ...Object.keys(scenarios)].filter(id =>
    includeReserved || !scenarios[id]?.reserved).map(id => {
    const c = original[id] ? { category:id, primary:original[id] } : scenarios[id];
    const [host,mode] = c.primary;
    return { id,category:c.category,host,mode,reserved:!!c.reserved,groups:applicable(c),
      wave:c.reserved ? 3 : original[id] || Object.hasOwn(firstWave,id) ? 1 : 2 };
  });
}

export function checkScope(task, changedPaths) {
  const allowed = new Set(getCase(task).allowed);
  if (!Array.isArray(changedPaths)) throw new TypeError('changedPaths 必须是数组');
  for (const raw of changedPaths) {
    const path = normalizePath(raw);
    if (path === '.nonllis' || path.startsWith('.nonllis/')) continue;
    if (!allowed.has(path)) return false;
  }
  return true;
}
