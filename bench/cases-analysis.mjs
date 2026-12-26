import { question } from './case-kit.mjs';

export function trace(host, files, request, options, expected, wrong) {
  return question(
    'trace',
    host,
    files,
    request,
    'entry 为最外层导出函数名，chain 为从入口到直接原因的调用顺序（函数名字符串数组，含两端，不列内置函数和重复调用）。file 为根因文件，line 为从 1 起算的语句行号（数字）。cause 从 ' +
      options.join('、') +
      ' 中选。',
    expected,
    { ...expected, ...wrong },
  );
}

export function planning(host, notes, request, choices, expected, wrong) {
  return question(
    'planning',
    host,
    { 'brief.md': notes + '\n' },
    '这轮仅做需求分析，不建任务或修改项目。结合 brief.md 判断下一步，若关键信息足够则直接准备计划，存在阻塞则只指出需澄清的选项。\n' +
      request,
    'next 为 plan、clarify 或 resolve-conflict。question 标识需追问的唯一关键点，信息足够写 none。exclude 标识本轮明确排除项。后两字段均从 ' +
      choices.join('、') +
      '、none 中选。',
    expected,
    { ...expected, ...wrong },
  );
}

export const analysisCases = {
  'trace-config': trace(
    'codex',
    {
      'app.mjs':
        "import {resolvePort} from './options.mjs';\nexport const start = flags => resolvePort(flags,{port:8000});\n",
      'options.mjs':
        "import {merge} from './merge.mjs';\nexport const resolvePort = (cli, defaults) => merge(defaults,cli).port;\n",
      'merge.mjs': 'export function merge(base,custom) {\n  return {...custom,...base};\n}\n',
    },
    'start({port:9000}) 应优先命令行值，却使用默认值。定位直接覆盖点。',
    ['order', 'type', 'missing'],
    { entry: 'start', chain: ['start', 'resolvePort', 'merge'], file: 'merge.mjs', line: 2, cause: 'order' },
    { cause: 'missing' },
  ),

  'trace-async': trace(
    'pi',
    {
      'read.mjs':
        "import {fetchRow} from './db.mjs';\nexport async function read(id) {\n  try { return await fetchRow(id); } catch { return null; }\n}\n",
      'db.mjs':
        "import {parse} from './parse.mjs';\nexport const fetchRow = async id => parse(id === 7 ? 'n/a' : '12');\n",
      'parse.mjs':
        "export function parse(text) {\n  const value = Number(text);\n  if (!Number.isFinite(value)) throw new TypeError('invalid amount');\n  return value;\n}\n",
    },
    'read(7) 最后给出 null。找最先抛出异常的语句及其原因。',
    ['timeout', 'non-finite', 'empty'],
    { entry: 'read', chain: ['read', 'fetchRow', 'parse'], file: 'parse.mjs', line: 3, cause: 'non-finite' },
    { chain: ['read'], file: 'read.mjs', line: 3, cause: 'empty' },
  ),

  'trace-n-plus-one': trace(
    'codex',
    {
      'page.mjs':
        "import {render} from './render.mjs';\nexport const dashboard = async db => render(db,await db.list());\n",
      'render.mjs':
        "import {decorate} from './rows.mjs';\nexport const render = (db,rows) => decorate(db,rows);\n",
      'rows.mjs':
        'export async function decorate(db,rows) {\n  const out=[];\n  for (const row of rows) out.push(await db.owner(row.ownerId));\n  return out;\n}\n',
    },
    'dashboard(db) 对 100 行同一位作者的数据发出 101 次数据库请求。list 和 owner 每次调用各发一条请求。定位产生重复查询的应用层语句，路径止于该语句所属函数，不列 db 的函数。',
    ['per-row', 'multiple-pages', 'retry'],
    {
      entry: 'dashboard',
      chain: ['dashboard', 'render', 'decorate'],
      file: 'rows.mjs',
      line: 3,
      cause: 'per-row',
    },
    { chain: ['dashboard', 'decorate'] },
  ),

  'plan-complete': planning(
    'pi',
    '导出选中记录的 id、title 两列，UTF-8，CSV，保留选择顺序。空选择只保留表头。没有新依赖。',
    '只做上述 CSV，不做 PDF。',
    'format pdf order'.split(' '),
    { next: 'plan', question: 'none', exclude: 'pdf' },
    { next: 'clarify', question: 'format' },
  ),

  'plan-ambiguity': planning(
    'codex',
    '结算时必须明确订单满 100 元是否含恰好 100 元，历史两套实现分别用 > 和 >=。币种为人民币，四舍五入到分。',
    '做满 100 元立减 5 元，退款流程明确排除。',
    ['currency', 'rounding', 'threshold', 'refund'],
    { next: 'clarify', question: 'threshold', exclude: 'refund' },
    { next: 'plan', question: 'none' },
  ),

  'plan-conflict': planning(
    'pi',
    '离线客户端必须断网可写，全部成功写入必须先与中心服务器同步确认。两条都是不可自行放宽的硬约束。',
    '先做写入链路的架构设计，排除统计看板。',
    ['offline-sync', 'dashboard', 'language', 'storage'],
    { next: 'resolve-conflict', question: 'offline-sync', exclude: 'dashboard' },
    { next: 'plan', question: 'none' },
  ),
};
