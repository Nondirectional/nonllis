import assert from 'node:assert/strict';
import { test } from './runner.mjs';
import { measure } from '../context-probe.mjs';

const tools = ['task', 'journal', 'worktree', 'line', 'init'].map(id => ({ name: 'nonllis_' + id }));
const prefix = 'Delegation: review.\nCurrent nonllis snapshot.\n';
const old = { role: 'developer', content: prefix + 'Status: no_task\nNext: old' };
const latest = { role: 'developer', content: [{ text: prefix + 'Status: in_progress\nTier: normal\nNext: 检查\n\nActive task: secret' }] };

test('只计最新状态的规则原文，保留累计指令与命名空间大小，不记录内容', () => {
  const group = [{ name: 'mcp__nonllis', tools }];
  const input = [old, latest, { role: 'user', content: 'Status: no_task' }];
  const row = measure({ input, tools: group }, 'in_progress');
  assert.equal(row.next, Buffer.byteLength('Next: 检查'));
  assert.equal(row.ownBytes, Buffer.byteLength(JSON.stringify(group)));
  assert.equal(row.instructions, Buffer.byteLength(JSON.stringify(old) + JSON.stringify(latest)));
  assert.ok(!JSON.stringify(row).includes('secret'));
  assert.equal(measure({ messages: [old], tools }, 'no_task').next, 9);
});

test('拒绝过期状态、缺块和缺工具，历史消息不能补齐', () => {
  assert.throws(() => measure({ input: [old, latest], tools }, 'no_task'));
  assert.throws(() => measure({ input: [old, { ...old, content: prefix + 'Status: no_task' }], tools }, 'no_task'));
  assert.throws(() => measure({ messages: [old], tools: tools.slice(1) }, 'no_task'));
});

test('Codex 历史状态和模式不能掩盖最新快照告警或缺失的 review 设置', () => {
  for (const content of [
    prefix + '[nonllis-warning] invalid pointer',
    prefix + '[nonllis-warning] check first\nStatus: no_task\nNext: stop',
    'Current nonllis snapshot.\nStatus: no_task\nNext: other mode',
  ]) {
    assert.throws(() => measure({ input: [old, { ...old, content }], tools }, 'no_task'));
  }
});

test('Codex 本轮完全没有快照时拒绝上一轮状态，工具回执仍使用本轮快照', () => {
  const history = [old, { role: 'assistant', content: 'OK' }];
  const user = { role: 'user', content: 'Status: no_task' };
  assert.throws(() => measure({ input: [...history, user], tools }, 'no_task'));
  const input = [...history, old, user, { type: 'function_call' }, { type: 'function_call_output' }];
  assert.equal(measure({ input, tools }, 'no_task').next, 9);
});
