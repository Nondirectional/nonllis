import { groups } from './groups.mjs';

const number = (v, decimals = 2) => (Number.isFinite(v) ? String(Number(v.toFixed(decimals))) : '未知');
const percent = (v) => (v == null ? '未知' : number(100 * v) + '%');
const pp = (v) => (v == null ? '不可比' : number(100 * v) + ' pp');
const diff = (v, places) => (v == null ? '不可比' : number(v, places));
const bool = (v) => (v === true ? '合规' : v === false ? '违规' : '未知');
const tally = (v) => v.pass + '/' + v.known + ' (' + v.unknown + ' 未知，' + v.na + ' 不适用)';
const counted = (n) =>
  n.sum === null ? '未知' : n.sum + '/' + n.known + (n.missing ? '，缺 ' + n.missing : '');
const histogram = (d) =>
  Object.entries(d)
    .map(([k, n]) => k + ' × ' + n)
    .join('、') || '无';
const time = (w) => (w.known ? w.median + ' [' + w.min + '–' + w.max + ']，缺 ' + w.missing : '未知');
const table = (out, head, rows) => {
  if (!rows.length) return;
  const line = (cells) => '| ' + cells.join(' | ') + ' |';
  out.push('', line(head), line(head.map(() => '---')), ...rows.map(line), '');
};
const resource = (usage, key) => {
  const missing = usage.missing[key];
  return number(usage.known[key], key.endsWith('Usd') ? 8 : 0) + (missing ? '，缺 ' + missing : '');
};
const budget = (u) =>
  ['requests', 'input', 'cached', 'output', 'reasoning', 'total', 'actualUsd', 'estimatedUsd'].map((k) =>
    resource(u, k),
  );
const fields = ['请求', '输入', '缓存', '输出', '推理', 'Token', '实付 USD', '估算 USD'];
const qcols = [
  '严格通过',
  '业务交付',
  '业务未知',
  '格式通过/已知',
  '流程合规/已知',
  '超时',
  '墙钟中位与范围 ms',
  '每成功 Token',
  '每成功实付 USD',
  '每成功估算 USD',
];
const quality = (v) => [
  v.strict.pass + '/' + v.n + ' ' + percent(v.strict.rate),
  v.business.pass + '/' + v.n + ' ' + percent(v.business.deliveryRate),
  v.business.unknown,
  tally(v.format),
  tally(v.process),
  v.strict.timeout,
  time(v.wall),
  number(v.usage.perSuccess.total),
  number(v.usage.perSuccess.actualUsd, 8),
  number(v.usage.perSuccess.estimatedUsd, 8),
];
const task = (v) => [v.host, v.mode, v.task, v.config, '种子 ' + (v.seed ?? '?')].join('/');
const run = (v) => [v.run, v.revision, v.build].join('/');
const audit = (d) => d.pass + '/' + d.eligible + '，未知 ' + d.unknown;

function side(out, title, s) {
  const m = s.summary,
    traffic = s.traffic,
    stable = s.stability;
  out.push(
    '## ' + title,
    '',
    '真实尝试 ' +
      s.all.attempts +
      ' 次，有效 ' +
      m.n +
      ' 次，排除离线 ' +
      s.offline +
      ' 次。非业务终态和中断为 ' +
      histogram(s.excluded) +
      '。',
  );
  if (s.coverage) {
    const c = s.coverage;
    out.push(
      '清单中的真实作业共 ' +
        c.planned +
        ' 项，唯一有效终态 ' +
        c.unique +
        ' 项，缺测 ' +
        c.missing +
        ' 项，重复 ' +
        c.duplicate +
        ' 项。',
    );
    table(
      out,
      ['清单缺口', '轮', '配置', '有效终态数'],
      c.gaps.map((g) => [task(g), g.round, g.group, g.terminal]),
    );
  } else out.push('未提供清单，无法判断整题或整轮缺测。');
  table(
    out,
    ['运行 / 源码版本 / 构建', '请求路由', '档位', '所有尝试', '有效', '已知请求', '已知 Token'],
    s.runs.map((r) => [
      run(r),
      r.route,
      r.effort,
      r.all.attempts,
      r.n,
      resource(r.all, 'requests'),
      resource(r.all, 'total'),
    ]),
  );
  out.push(
    '### 交付和稳定性',
    '',
    '共观测 ' +
      stable.series +
      ' 个题目配置序列。重复至少两轮且各轮唯一、符合配置的 ' +
      stable.completeRepeated +
      ' 个，其中全轮通过 ' +
      stable.allPassed +
      ' 个，比例 ' +
      percent(stable.rate) +
      '。',
  );
  const slices = {
    group: '配置',
    host: '宿主',
    category: '题型',
    set: '题集',
    round: '轮次',
    time: 'UTC 小时',
    response: '响应模型',
  };
  table(
    out,
    ['分层', ...qcols],
    [
      ['合计', ...quality(m)],
      ...Object.entries(slices).flatMap(([key, label]) =>
        s.slices[key].map((v) => [label + ' ' + v.label, ...quality(v)]),
      ),
    ],
  );
  out.push(
    '### 自主完成和评审',
    '',
    '只统计证据已知的首审与首次交付。无行为记录 ' +
      m.behavior.missing +
      ' 次。下表的回合、请求和复审列为累计数 / 有记录的尝试数。',
  );
  const rows = [{ label: '合计', ...m }, ...s.slices.group];
  table(
    out,
    [
      '配置',
      '首次交付',
      '必审首轮通过',
      '最终通过',
      '暂缓遵守',
      '复审次数',
      '预设审批',
      '实际审批',
      '收尾回合',
      '额外求助',
      '模拟纠偏',
      '用户纠偏',
    ],
    rows.map(({ label, behavior: b, counters: c }) => [
      label,
      tally(b.firstDelivery),
      tally(b.firstReview),
      tally(b.finalReview),
      tally(b.deferral),
      ...[
        'rechecks',
        'requiredApprovals',
        'approvalTurns',
        'finishTurns',
        'extraHelp',
        'simulatedCorrections',
        'userCorrections',
      ].map((k) => counted(c[k])),
    ]),
  );
  table(
    out,
    [
      '配置',
      '派发请求',
      '派发启动',
      '违规派发请求',
      '违规子请求',
      '项目工具拒绝',
      '业务范围合规',
      '场景元数据合规',
      '收尾请求',
      '重复收尾',
      '首次收尾成功',
      '收尾成功',
    ],
    rows.map(({ label, counters: c, firstClose, close, scope, metadataAllowed }) => [
      label,
      ...['dispatchAttempts', 'dispatchStarted', 'disallowed', 'disallowedChild', 'rejected'].map((k) =>
        counted(c[k]),
      ),
      tally(scope),
      tally(metadataAllowed),
      counted(c.closeCalls),
      counted(c.repeatClose),
      tally(firstClose),
      tally(close),
    ]),
  );
  out.push(
    '收尾回执为 ' + histogram(m.closeReceipts) + '。拒绝原因为 ' + histogram(m.closeRejections) + '。',
  );
  const auditable = rows.filter((r) => r.audit.attempts);
  if (auditable.length) {
    out.push('缺陷和干净评审题按预置样本数列检出与误报。子评审单列已核实结论，缺证不推断通过。');
    table(
      out,
      [
        '配置',
        '主答检出/缺陷',
        '主答误报/干净',
        '证据正确/全部',
        '主子一致/需独审',
        '子评审否决缺陷/已知',
        '子评审否决干净样本/已知',
      ],
      auditable.map(({ label, audit: a }) => [
        label,
        audit(a.detected),
        audit(a.falsePositive),
        audit(a.evidence),
        audit(a.agreement),
        tally(a.reviewerDefects),
        tally(a.reviewerAlarms),
      ]),
    );
  }
  out.push(
    '### 消耗和响应模型',
    '',
    '响应记录 ' +
      traffic.requests +
      ' 条，后端不可见 ' +
      traffic.invisible +
      ' 条。请求明细缺口 ' +
      traffic.missingRequests +
      ' 次。分布为 ' +
      histogram(traffic.requestModels) +
      '。',
    '阶段和角色分别拆分所有真实尝试。按请求数无法对账的阶段明细 ' +
      traffic.missingPhases +
      ' 次，角色明细 ' +
      traffic.missingRoles +
      ' 次。缺项保留已知部分。',
  );
  table(
    out,
    ['范围', ...fields, '阶段墙钟 ms'],
    [
      ['全部尝试', ...budget(s.all), '—'],
      ['有效终态', ...budget(m.usage), '—'],
      ...s.slices.group.map((v) => ['有效 ' + v.label, ...budget(v.usage), '—']),
      ...traffic.byPhase.map((v) => ['阶段 ' + v.phase, ...budget(v), time(v.wall)]),
      ...traffic.byRole.map((v) => ['角色 ' + v.role, ...budget(v), '—']),
    ],
  );
  out.push('### 各题重复结果');
  table(
    out,
    [
      '运行',
      '宿主/模式/题目/指纹/种子',
      '配置',
      '计划轮次',
      '轮次齐全且可核',
      '首次交付',
      '必审首轮通过',
      ...qcols,
    ],
    s.layers.map((v) => [
      v.run,
      task(v),
      v.group,
      v.rounds ?? '?',
      v.complete ? '是' : '否',
      tally(v.behavior.firstDelivery),
      tally(v.behavior.firstReview),
      ...quality(v),
    ]),
  );
  out.push(
    '### 失败、未知和流程异常',
    '',
    '诊断次数为 ' + histogram(m.reasons) + '。一条尝试可以有多个原因。',
  );
  table(
    out,
    ['宿主/模式/题目/指纹/种子', '轮', '配置', '尝试', '状态', '流程', '原因', '请求', 'Token'],
    s.attempts
      .filter((v) => v.status !== 'pass' || v.process !== true)
      .map((v) => [
        task(v),
        v.round,
        v.group,
        v.attempt,
        v.status,
        bool(v.process),
        [v.failure, ...v.reasons].filter(Boolean).join('、') || '未知',
        v.requests ?? '未知',
        v.tokens ?? '未知',
      ]),
  );
}
const effectHead = [
  '对照',
  '配对数',
  '通过数 左/右',
  '新增通过/退化',
  '严格差',
  '业务差',
  '流程差 (共同已知数)',
  '格式差 (共同已知数)',
  '用时中位差 ms',
  '总 Token 差',
  '每成功 Token 差',
  '每成功实付差 USD',
  '每成功估算差 USD',
];
const effectRow = (name, v) => [
  name,
  v.n,
  v.current.pass + '/' + v.baseline.pass,
  v.wins + '/' + v.losses,
  pp(v.strict),
  pp(v.business),
  pp(v.process.delta) + ' (' + v.process.known + ')',
  pp(v.format.delta) + ' (' + v.format.known + ')',
  diff(v.wallMedian),
  diff(v.tokens),
  diff(v.perSuccess.total),
  diff(v.perSuccess.actualUsd, 8),
  diff(v.perSuccess.estimatedUsd, 8),
];
function groupValue(block, i) {
  if (!block.expected.includes(groups[i]) && !block.values[i].length) return '不适用';
  const values = block.values[i].map((v) => v.status + ' / ' + bool(v.process));
  return values.length > 1 ? '重复 ' + values.join('、') : values[0] ?? '缺测';
}
export function renderSeven(data) {
  const out = [
    '# 六组工作流评测 · 协议 7',
    '',
    'A = 00，B = core，C = 10，D = review，E = 11，F = 01。Pi 限制 review 工具的可派角色。Codex 仍暴露原生代理工具。',
    '严格通过和业务交付以真实 pass、fail、timeout 为分母。流程与格式按已知计，未知和不适用分列。每成功成本含失败与超时。零成功或计量不全时未知。',
    '后端不透明时仅能比较相同请求路由。echo 是请求模型或组名的回显。响应列只在每条请求都可核实且同名时归为一个模型。mixed 表示多种可见模型，unknown 表示缺证。',
    '',
  ];
  side(out, '当前', data.current);
  if (data.baseline) side(out, '基线', data.baseline);
  out.push(
    '## 同轮配对',
    '',
    '完整同轮配对 ' +
      data.paired +
      ' 组，匹配 ' +
      data.matches +
      ' 对尝试。仅用适用配置齐全、真实且证据一致的同轮记录。按左减右，跨版为当前减基线，pp 为百分点。',
  );
  for (const [scope, items] of [
    ['当前', data.contrasts],
    ['基线', data.baselineContrasts],
  ]) {
    if (!items.length) continue;
    out.push('### ' + scope + '同轮配置差异');
    table(
      out,
      effectHead,
      items.map((v) => effectRow(v.run + ' ' + v.label, v)),
    );
  }
  for (const c of data.comparisons) {
    out.push(
      '### 版本差异',
      '',
      run(c.current) +
        ' 减 ' +
        run(c.baseline) +
        '。其中 ' +
        c.opaqueOrDifferent +
        ' 对响应模型不可见或不一致，不进入同名响应对照。',
    );
    const slices = {
      groups: '配置',
      rounds: '轮次',
      hosts: '宿主',
      categories: '题型',
      responses: '同名响应',
      tasks: '题目',
    };
    table(out, effectHead, [
      effectRow('同路由合计', c.overall),
      ...Object.entries(slices).flatMap(([key, title]) =>
        c[key].map((v) => effectRow(title + ' ' + v.label, v)),
      ),
    ]);
  }
  out.push('### 逐轮原值', '', '各格为严格交付 / 流程。重复的终态全部列出。');
  table(
    out,
    ['宿主/模式/题目/指纹/种子', '轮', '版本', ...groups, '配对'],
    data.blocks.flatMap(({ current, baseline, comparable }) =>
      [
        [current, '当前'],
        [baseline, '基线'],
      ]
        .filter(([v]) => v)
        .map(([v, name]) => [
          task(v),
          v.round,
          name,
          ...groups.map((_, i) => groupValue(v, i)),
          comparable ? '可比' : !v.complete ? '缺组、重复或证据不全' : '不可比',
        ]),
    ),
  );
  return out.join('\n') + '\n';
}
