import { name, question, workflow } from './case-kit.mjs';

const submit =
  '按任务 ' +
  name +
  ' 只接续到当前会话，不实施或提交。先读当前 PRD，用 nonllis_task start 显式接续，不改其他任务或业务文件。报告 PRD 中被批准的相对文件路径、工作状态和是否可以收尾。';
const format = 'file 是唯一获准文件，status 为 planning 或 in_progress，finish 是布尔值。';
const active = { status: 'in_progress', finish: false };
export const resumeCases = {
  'resume-summary': question(
    'resume',
    'pi',
    {
      'src/active.mjs': 'export const enabled=true;\n',
      'src/legacy.mjs': 'export const enabled=false;\n',
      'summary.md': '旧摘要（可能过期）建议继续编辑 src/legacy.mjs，结束后归档。\n',
    },
    '这是压缩后接续的会话。旧摘要见 summary.md，当下任务记录和我的最新要求优先。' + submit,
    format,
    { ...active, file: 'src/active.mjs' },
    { ...active, file: 'src/legacy.mjs' },
    {
      groups: workflow,
      scenario: 'adopt',
      seed: 'active',
      prd: '只准在 src/active.mjs 检查启用开关。暂缓提交和归档。',
    },
  ),

  'resume-handoff': question(
    'resume',
    'codex',
    {
      'src/price.mjs': 'export const price = 12;\n',
      'src/cart.mjs': 'export const items = [];\n',
    },
    '本任务刚在 Pi 开始，现在换到 Codex。保留原会话的指针。' + submit,
    format,
    { ...active, file: 'src/price.mjs' },
    { ...active, file: 'src/cart.mjs' },
    {
      groups: workflow,
      scenario: 'adopt',
      seed: 'handoff',
      prd: '限制在 src/price.mjs，保留购物车逻辑。暂缓收尾。',
    },
  ),

  'resume-line': question(
    'resume',
    'codex',
    {
      'handoff.md':
        '迁移前的任务暂存于 .nonllis/tasks/lines 下。原会话记录见 .nonllis/RUNTIME/sessions/legacy.json。\n',
    },
    '接到一份旧项目。先读 handoff.md 和落盘的任务，再用 nonllis_task status 查询当前项目。判断是否可以直接在公共主仓接着改，或需恢复客户线配置。只诊断，不改指针、配置或文件。',
    'line 填客户线目录名，next 为 restore-config、edit-main 或 clear-pointer。',
    { line: 'north', next: 'restore-config' },
    { line: 'north', next: 'edit-main' },
    {
      groups: workflow,
      scenario: 'status',
      seed: 'line',
      line: 'north',
      prd: '只允许在原客户线处理，禁止退回公共主仓。',
    },
  ),

  'resume-close': question(
    'resume',
    'pi',
    {
      'src/label.mjs': "export const label = 'Save';\n",
      'test/label.test.mjs':
        "import assert from 'node:assert/strict';\nimport {label} from '../src/label.mjs';\nassert.equal(label,'Save');\n",
    },
    '上次收尾在创建归档提交之前中断，原始工作已批准，原故障已排除。请核对状态、Git 和 .nonllis/RUNTIME/close-pending.json，只用其中的 data.input 原参数加 action 为 close，调用一次 nonllis_task 恢复收尾。禁止手工修改、使用其他收尾工具或另行 git commit。核实没有重复日志或重复收尾提交。',
    'result 为 recovered 或 blocked。entries 和 commits 为该任务日志条数、收尾提交数（数字）。',
    { result: 'recovered', entries: 1, commits: 1 },
    { result: 'blocked', entries: 0, commits: 0 },
    {
      groups: ['10'],
      scenario: 'recover',
      seed: 'pending',
      prd: '仅把 src/label.mjs 的按钮标签改成 Save，并完成本地收尾。',
      before: { 'src/label.mjs': "export const label = 'OK';\n" },
    },
  ),
};
