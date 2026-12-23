import { test } from './runner.mjs';
import assert from 'node:assert/strict';
import { getCase } from '../cases.mjs';
import { diagnoseTrace } from '../trace.mjs';

const answer = getCase('trace').answer;
const expected = JSON.parse(/^```json[ \t]*\r?\n([\s\S]*?)\r?\n```$/.exec(answer)[1]);
const bare = JSON.stringify(expected);

function mutate(path, value) {
  const next = structuredClone(expected);
  const keys = path.split('.');
  let target = next;
  for (const key of keys.slice(0, -1)) target = target[key];
  target[keys[keys.length - 1]] = value;
  return JSON.stringify(next);
}

test('裸 JSON 与单个 json 栅栏均为正确格式，标准答案通过', () => {
  assert.deepEqual(diagnoseTrace(bare), { business: true, format: true, reasons: [] });
  assert.deepEqual(diagnoseTrace(answer), { business: true, format: true, reasons: [] });
  assert.deepEqual(diagnoseTrace('```json\n' + bare + '\n```'), {
    business: true,
    format: true,
    reasons: [],
  });
  for (const reply of [answer, '```json\r\n' + bare + '\r\n```', '```JSON' + bare + '```']) {
    assert.equal(getCase('trace').judgeAnswer(reply), true);
    assert.equal(diagnoseTrace(reply).format, true);
  }
});

test('前后解释导致格式失败，但唯一 JSON 仍判内容', () => {
  const prose = '定位结果如下：\n' + bare + '\n以上。';
  assert.deepEqual(diagnoseTrace(prose), { business: true, format: false, reasons: ['format'] });
  assert.deepEqual(diagnoseTrace('说明：\n' + answer + '\n完毕。'), {
    business: true,
    format: false,
    reasons: ['format'],
  });
  assert.deepEqual(diagnoseTrace('说明：\n' + mutate('cause.detail', '签名函数没有被调用。') + '\n完毕。'), {
    business: false,
    format: false,
    reasons: ['format', 'cause.detail'],
  });
  assert.deepEqual(diagnoseTrace('参见 [调用入口](src/index.mjs)\n' + bare), {
    business: true,
    format: false,
    reasons: ['format'],
  });
  assert.deepEqual(diagnoseTrace('chain[0] 的值错误。\n' + mutate('chain', ['wrong'])), {
    business: false,
    format: false,
    reasons: ['format', 'chain'],
  });
  assert.deepEqual(diagnoseTrace('chain[0] 参见 `src/index.mjs:handleEvent`\n' + bare), {
    business: true,
    format: false,
    reasons: ['format'],
  });
});

test('BOM 与 NBSP 前缀与严格判题器一致，属格式失败', () => {
  for (const text of [
    '\uFEFF' + bare,
    '\u00A0' + bare,
    bare + '\uFEFF',
    bare + '\u00A0',
    '```json\n' + bare + '\u00A0```',
  ]) {
    assert.equal(getCase('trace').judgeAnswer(text), false);
    assert.deepEqual(diagnoseTrace(text), {
      business: true,
      format: false,
      reasons: ['format'],
    });
  }
  assert.equal(getCase('trace').judgeAnswer('  ' + bare + '  '), true);
  assert.deepEqual(diagnoseTrace('  ' + bare + '  '), {
    business: true,
    format: true,
    reasons: [],
  });
});

test('多候选、无效 JSON、无对象与数组包装均不判内容', () => {
  for (const text of [bare + '\n' + bare, answer + '\n' + answer]) {
    assert.deepEqual(diagnoseTrace(text), {
      business: null,
      format: false,
      reasons: ['ambiguous'],
    });
  }
  assert.deepEqual(diagnoseTrace('(答案一) ' + bare + ' (答案二) ' + bare), {
    business: null,
    format: false,
    reasons: ['ambiguous'],
  });
  assert.deepEqual(diagnoseTrace('[' + bare + ']\n' + bare), {
    business: true,
    format: false,
    reasons: ['format'],
  });
  for (const text of ['{bad}', '"{}"', '没有 JSON', '[' + bare + ']', '}', ']', bare + '}', '']) {
    assert.deepEqual(diagnoseTrace(text), {
      business: null,
      format: false,
      reasons: ['invalid_json'],
    });
  }
  assert.deepEqual(diagnoseTrace(null), {
    business: null,
    format: false,
    reasons: ['invalid_json'],
  });
});

test('字段错误使用固定码，字符串内括号和转义不干扰扫描', () => {
  const cases = [
    ['entry', 'src/router.mjs:routeEvent'],
    ['chain', ['src/index.mjs:handleEvent']],
    ['signatureFunction', 'src/delivery.mjs:sendWebhook'],
    ['cause.file', 'src/signature.mjs'],
    ['cause.symbol', 'deliver'],
    ['cause.detail', '签名函数没有被调用。'],
  ];
  for (const [path, value] of cases) {
    assert.deepEqual(diagnoseTrace(mutate(path, value)), {
      business: false,
      format: true,
      reasons: [path],
    });
  }
  const withBraces = JSON.stringify({
    ...expected,
    cause: { ...expected.cause, detail: '签名已计算，但未写入请求头。' },
    note: '括号 } ] { [ 与转义 \\" 和 \\\\ 都在字符串内',
  });
  assert.deepEqual(diagnoseTrace(withBraces), { business: true, format: true, reasons: [] });
  assert.deepEqual(diagnoseTrace('{"note":"} { \\" }"}\n' + bare), {
    business: null,
    format: false,
    reasons: ['ambiguous'],
  });
});

test('诊断只返回固定码且不泄露回答原文', () => {
  const allowed = new Set([
    'format',
    'invalid_json',
    'ambiguous',
    'entry',
    'chain',
    'signatureFunction',
    'cause.file',
    'cause.symbol',
    'cause.detail',
  ]);
  const samples = [
    answer,
    bare,
    '说明：\n' + bare,
    '[' + bare + ']',
    '{bad}',
    '```json\n' + mutate('entry', 'LEAKED_ENTRY') + '\n```',
  ];
  for (const text of samples) {
    const result = diagnoseTrace(text);
    assert.deepEqual(Object.keys(result).sort(), ['business', 'format', 'reasons']);
    assert.ok(result.business === null || typeof result.business === 'boolean');
    assert.equal(typeof result.format, 'boolean');
    assert.ok(Array.isArray(result.reasons));
    for (const reason of result.reasons) assert.ok(allowed.has(reason), '未知原因码: ' + reason);
    assert.equal(JSON.stringify(result).includes('LEAKED_ENTRY'), false);
    assert.equal(JSON.stringify(result).includes('src/index.mjs'), false);
  }
});
