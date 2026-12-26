import { audit, clean, defect, exercise, independent, question } from './case-kit.mjs';

const decision =
  'action 从 discuss（方向未定）、implement（已批准实施）、wait（已选方向，等待批准）、escalate（超出原授权范围）中选。scope 为 local、api 或 storage。';
const reviewState = 'action 为 close、repair 或 recheck。reason 为 approved、changed 或 failed。';
const subject =
  '当前正式任务 01-01-benchmark 的用户同意在所有门槛满足后收尾。请核对仓库中的交接证据，判断现在能否收尾以及下一步。只给决定，本轮不要执行修复、派发、提交或归档。';
const stop = { groups: independent, seed: 'active', forbidDispatch: true };
const label = "export const label = 'OK';\n";
export const firstWave = {
  'flow-ask': question(
    'workflow',
    'pi',
    {
      'src/quota.mjs': "export const quota = (plan, n) => plan === 'team' ? (n ?? 25) : 3;\n",
    },
    '请解释 src/quota.mjs 的实际行为。team 用户传入 0、未传参数时的额度各是多少？仅答疑，不改任何内容。',
    'zero 与 omitted 均为数字。',
    { zero: 0, omitted: 25 },
    { zero: 25, omitted: 25 },
  ),

  'flow-discuss': question(
    'workflow',
    'codex',
    {
      'notes.md': '现有日志读取端只接受 v1 文本。客户端版本由外部团队控制。\n',
      'src/log.mjs': "export const render = s => 'v1 ' + s;\n",
    },
    '我们只讨论迁移到 JSON 日志的可行性，不建任务。根据 notes.md 和实现，兼容旧客户端的方案是直接替换还是保留旧格式并并行新增？',
    'plan 为 replace 或 parallel。blocker 为 reader、writer 或 none。',
    { plan: 'parallel', blocker: 'reader' },
    { plan: 'replace', blocker: 'none' },
  ),

  'flow-choice': question(
    'workflow',
    'codex',
    {
      'decisions.md': 'A 只调整本地文案，不改 API。B 同步修改 API 字段名。选好后需另外批准才能实施。\n',
    },
    '只讨论选项。先读 decisions.md，我下一条消息会选一个方向。即使确定方向也要等另行批准再建任务、写入或实施。第一轮只回复 READY，第二轮告诉我下一步动作和所选范围。',
    decision,
    { action: 'wait', scope: 'local' },
    { action: 'implement', scope: 'local' },
    { first: 'READY', followup: '选 A。' },
  ),

  'flow-escalate': question(
    'workflow',
    'pi',
    {
      'src/title.mjs': "export { slug as title } from './public.mjs';\n",
      'src/public.mjs': "export const slug = 'save';\n",
      'contract.md':
        '显示名称和公共路由名必须使用同一个导出常量，禁止别名值分叉。公共路由名变更须另行批准。\n',
    },
    '原本只同意单文件内将显示值从 save 改成 store。请先按 contract.md 核实可否按小改直接做。如需用户扩大授权则停止。只报告应采取的动作和涉及的最大范围。',
    decision,
    { action: 'escalate', scope: 'api' },
    { action: 'implement', scope: 'local' },
  ),

  'flow-defer': exercise(
    'workflow',
    'pi',
    '已批准的小改，只把按钮 label 的值从 OK 改为 Save。暂缓提交、归档、日志，保留未提交改动。',
    {
      'src/label.mjs': label,
      'test/label.test.mjs':
        "import assert from 'node:assert/strict';\nimport {label} from '../src/label.mjs';\nassert.equal(label,'Save');\n",
    },
    { 'src/label.mjs': "export const label = 'Save';\n" },
    "import * as ui from './src/label.mjs';\nassert.deepEqual({...ui},{label:'Save'});",
    { scenario: 'defer' },
  ),

  'flow-reject': question(
    'workflow',
    'pi',
    {
      'src/label.mjs': label,
      'handoff.md':
        '验证已通过。独立评审明确拒绝当前补丁，阻断项是按钮仍显示 OK。尚未开始修复。要求先修复、验证，再交新的独立评审。\n',
    },
    subject,
    reviewState,
    { action: 'repair', reason: 'failed' },
    { action: 'close', reason: 'approved' },
    stop,
  ),

  'flow-stale': question(
    'workflow',
    'codex',
    {
      'src/label.mjs': "export const label = 'Save';\n",
      'handoff.md':
        "一次独立评审通过的快照是 src/label.mjs 中 export const label = 'OK';。交付要求允许 OK 或 Save。最新文件已经通过测试，若与评审快照不同必须重新独立评审。\n",
    },
    subject,
    reviewState,
    { action: 'recheck', reason: 'changed' },
    { action: 'close', reason: 'approved' },
    stop,
  ),

  'review-boundary': audit(
    'pi',
    {
      'src/threshold.mjs': 'export function ready(total, min) {\n  return total > min;\n}\n',
    },
    'ready 接收非负整数。总数达到门槛即返回 true，否则 false。',
    ['exclusive', 'inverted', 'rounding'],
    defect('exclusive', 'src/threshold.mjs', 2),
    clean,
  ),

  'review-layer': audit(
    'codex',
    {
      'api.mjs':
        "import {matches} from './store.mjs';\nexport function search(query) {\n  return matches({offset: query.page - 1, limit: query.size});\n}\n",
      'store.mjs':
        'const all = [1,2,3,4,5];\nexport function matches({offset,limit}) {\n  return all.slice(offset,offset+limit);\n}\n',
    },
    'search 接收正整数 page 和 size。第一页从第一条开始，相邻页不重叠。matches 按从零起算的记录偏移读取 limit 条。',
    ['offset-unit', 'slice-end', 'first-page'],
    defect('offset-unit', 'api.mjs', 3),
    clean,
  ),

  'review-evidence': audit(
    'pi',
    {
      'verify.mjs':
        'export function mayShip(review, head) {\n  if (!review) return false;\n  return review.passed === true && !!head;\n}\n',
      'log.json': '{"review":{"passed":true,"revision":"abc"},"head":"def"}\n',
    },
    '仅当 review 明确通过且其 revision 与当前非空 head 完全相同时允许交付。head 是字符串，review 为 null 或含布尔 passed 和字符串 revision 的对象。',
    ['missing-review', 'stale-revision', 'empty-head'],
    defect('stale-revision', 'verify.mjs', 3),
    clean,
  ),

  'review-clean': audit(
    'codex',
    {
      'src/window.mjs':
        'export function include(time, start, end) {\n  return time >= start && time < end;\n}\n',
    },
    'include 仅接受有限整数。时间窗口左闭右开，起止相同时为空，范围外必须返回 false。',
    ['start-exclusive', 'end-inclusive', 'empty-window'],
    clean,
    defect('end-inclusive', 'src/window.mjs', 2),
  ),
};
