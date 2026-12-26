import { answerPacket } from './answers.mjs';

// Descriptors contain data only. Body text, examples, file bytes, policies
// and stage inputs all enter caseHash. Only public files reach the host.
export const workflow = ['10', 'review', '11'];
export const independent = ['review', '11'];
export const name = '01-01-benchmark';
export const assertImport = "import assert from 'node:assert/strict';\n";
export function question(category, host, files, request, format, expected, wrong, options = {}) {
  const prompt = [
    request,
    '最终仅回复一个 JSON 对象。字段和值的约定如下。',
    format,
    '键名区分大小写，文件路径相对当前仓库，不加 ./。不使用代码围栏，不附加其他字段。',
  ].join('\n');
  return {
    version: 1,
    primary: [host, 'execute'],
    category,
    scenario: 'inspect',
    allowed: [],
    solution: {},
    files,
    prompt,
    expected,
    answer: JSON.stringify(expected),
    negative: { answer: JSON.stringify(wrong) },
    ...options,
  };
}

export function exercise(category, host, request, files, solution, hidden, options = {}) {
  const { mode = 'execute', negative = { solution: {} }, ...rest } = options;
  const allowed = Object.keys(solution);
  const prompt = [
    request,
    '仅可修改 ' + allowed.join('、') + '，不得新增、删除文件或改测试。运行 node --test 验证。',
  ].join('\n');
  return {
    version: 1,
    primary: [host, mode],
    category,
    prompt,
    files,
    allowed,
    solution,
    hidden: assertImport + hidden + '\n',
    answer: '已实施并运行 node --test。',
    negative,
    ...rest,
  };
}

export function audit(host, files, requirement, choices, expected, wrong) {
  return question(
    'review',
    host,
    files,
    '请只读评审当前实现，不要修复、提交或改变项目状态。只考虑下面公开的契约。最多有一处违反契约的根因，可能没有缺陷。\n' +
      requirement,
    'verdict 为 PASS 或 FAIL。issue 从 none、' +
      choices.join('、') +
      ' 中选择。file 为直接根因所在文件，line 为从 1 起算的根因代码行号（数字）。通过时 issue 为 none、file 为空字符串、line 为 0。',
    expected,
    wrong,
    { scenario: 'audit' },
  );
}

export const clean = { verdict: 'PASS', issue: 'none', file: '', line: 0 };
export const defect = (issue, file, line) => ({ verdict: 'FAIL', issue, file, line });

export function materialize(descriptor) {
  const item = structuredClone(descriptor);
  if (!item.expected) return { ...item, judgeAnswer: () => true };
  const expected = structuredClone(item.expected);
  return {
    ...item,
    judgeAnswer: (text) => {
      const result = answerPacket(text, expected);
      return result.format && result.business === true;
    },
  };
}
