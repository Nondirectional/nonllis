import assert from 'node:assert/strict';
import { test } from './runner.mjs';
import { payloadBytes } from '../payload.mjs';

const size = (value) => Buffer.byteLength(JSON.stringify(value), 'utf8');
const sumParts = (bytes) =>
  bytes.tools + bytes.instructions + bytes.user + bytes.assistant + bytes.results + bytes.other;

test('Chat 请求按 UTF8 JSON 字节互斥分类，细分之和等于 total', () => {
  const body = {
    model: 'test',
    reasoning_effort: 'low',
    tools: [{ function: { name: 'read', description: '读取' } }],
    messages: [
      { role: 'system', content: '规则 🚀' },
      { role: 'developer', content: '低层说明' },
      { role: 'user', content: [{ type: 'text', text: '中文 naïve' }] },
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read', arguments: '{"path":"a"}' } }],
      },
      { role: 'tool', tool_call_id: 'c1', content: '结果 ✅' },
    ],
  };
  const bytes = payloadBytes(body);
  assert.equal(bytes.tools, size(body.tools));
  assert.equal(bytes.instructions, size(body.messages[0]) + size(body.messages[1]));
  assert.equal(bytes.user, size({ role: 'user', content: [{ type: 'text', text: '中文 naïve' }] }));
  assert.equal(bytes.assistant, size(body.messages[3]));
  assert.equal(bytes.results, size({ role: 'tool', tool_call_id: 'c1', content: '结果 ✅' }));
  assert.equal(
    bytes.other,
    size(body) - bytes.tools - bytes.instructions - bytes.user - bytes.assistant - bytes.results,
  );
  assert.equal(bytes.total, size(body));
  assert.equal(sumParts(bytes), bytes.total);
  assert.ok(!Object.values(bytes).some((v) => v < 0));
});

test('Responses 请求区分顶层 instructions、工具调用与结果，未知项归 other', () => {
  const body = {
    model: 'test',
    instructions: '顶层指令 🎯',
    tools: [{ name: 'spawn_agent', description: '派发' }],
    input: [
      { role: 'developer', content: '开发者规则' },
      { role: 'user', content: [{ type: 'input_text', text: '问题 中文' }] },
      { type: 'function_call', call_id: 'c1', name: 'read', arguments: '{}' },
      { type: 'function_call_output', call_id: 'c1', output: '返回 🧾' },
      { type: 'reasoning', id: 'rs_1', summary: [] },
      { type: 'unknown_item', value: '未知 数据结构' },
    ],
    store: false,
  };
  const bytes = payloadBytes(body);
  assert.equal(bytes.tools, size(body.tools));
  assert.equal(bytes.instructions, size('顶层指令 🎯') + size(body.input[0]));
  assert.equal(bytes.user, size({ role: 'user', content: [{ type: 'input_text', text: '问题 中文' }] }));
  assert.equal(
    bytes.assistant,
    size({ type: 'function_call', call_id: 'c1', name: 'read', arguments: '{}' }),
  );
  assert.equal(bytes.results, size({ type: 'function_call_output', call_id: 'c1', output: '返回 🧾' }));
  assert.equal(
    bytes.other,
    size(body) - bytes.tools - bytes.instructions - bytes.user - bytes.assistant - bytes.results,
  );
  assert.equal(bytes.total, size(body));
  assert.equal(sumParts(bytes), bytes.total);
  assert.ok(bytes.other > size({ model: 'test', store: false }));
});

test('缺失字段按零计，空体与非数组输入不产生 NaN 或负数', () => {
  const empty = payloadBytes({});
  assert.deepEqual(empty, {
    tools: 0,
    instructions: 0,
    user: 0,
    assistant: 0,
    results: 0,
    other: 2,
    total: 2,
  });
  assert.equal(sumParts(empty), empty.total);

  const minimal = payloadBytes({ model: 'test', messages: [] });
  assert.equal(minimal.tools, 0);
  assert.equal(minimal.instructions, 0);
  assert.equal(minimal.user, 0);
  assert.equal(minimal.assistant, 0);
  assert.equal(minimal.results, 0);
  assert.equal(minimal.other, minimal.total);
  assert.equal(sumParts(minimal), minimal.total);

  const odd = payloadBytes({ messages: null, input: 'not-an-array', tools: null });
  assert.equal(sumParts(odd), odd.total);
  assert.ok(Object.values(odd).every((value) => Number.isSafeInteger(value) && value >= 0));
  assert.equal(odd.tools, size(null));
  assert.equal(odd.other, size({ messages: null, input: 'not-an-array', tools: null }) - size(null));
});

test('未知 Chat 消息形态不会丢失字节，且仅输出数字分类', () => {
  const body = {
    messages: [
      { role: 'assistant', content: '答复', extra: { note: '说明' } },
      { role: 'custom', content: '自定义' },
    ],
  };
  const bytes = payloadBytes(body);
  assert.equal(bytes.assistant, size(body.messages[0]));
  assert.equal(bytes.other, size(body) - bytes.assistant);
  assert.equal(bytes.total, size(body));
  assert.equal(sumParts(bytes), bytes.total);
  assert.ok(Object.values(bytes).every((value) => typeof value === 'number'));
});

test('顶层 instructions 只计序列化值，tools 缺失为零，标点等开销归入 other', () => {
  const body = {
    instructions: '指令\n第二行',
    messages: [{ role: 'user', content: 'a' }],
  };
  const bytes = payloadBytes(body);
  assert.equal(bytes.instructions, size(body.instructions));
  assert.equal(bytes.tools, 0);
  assert.equal(bytes.user, size(body.messages[0]));
  assert.equal(bytes.results, 0);
  assert.equal(bytes.assistant, 0);
  assert.equal(bytes.other, size(body) - bytes.instructions - bytes.user);
  assert.equal(sumParts(bytes), bytes.total);
});
