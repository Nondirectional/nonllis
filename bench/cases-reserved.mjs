// Only the full benchmark and the external correctness suite select these
// entries. The host sees one public fixture, never this module or its peers.
import { audit, clean, defect, question, workflow } from './case-kit.mjs';
import { moduleCase } from './cases-code.mjs';
import { planning, trace } from './cases-analysis.mjs';

const merge = `export function merge(left,right) {
  const out = new Map();
  for (const item of [...left,...right]) out.set(item.id,item);
  return [...out.values()];
}`;
const cache = `export function last(items,k) {
  if (!Number.isSafeInteger(k) || k < 0) throw new RangeError('k');
  return k === 0 ? [] : items.slice(-k);
}`;
const pick = `export function select(rows,eligible = row => row.ok) {
  const out=[];
  for (const row of rows) if (eligible(row)) out.push(row.id);
  return out;
}`;
export const reservedCases = {
  'reserve-trace': trace(
    'pi',
    {
      'message.mjs': "import {wire} from './wire.mjs';\nexport const publish = value => wire({value});\n",
      'wire.mjs':
        "import {parts} from './parts.mjs';\nexport const wire = data => JSON.stringify(parts(data));\n",
      'parts.mjs':
        'export function parts(obj) {\n  const out={};\n  if (obj.value) out.value=obj.value;\n  return out;\n}\n',
    },
    'publish(0) 应发出含 value 为 0 的对象，实际负载是空对象。定位直接原因。',
    ['overwrite', 'truthy', 'encoding'],
    { entry: 'publish', chain: ['publish', 'wire', 'parts'], file: 'parts.mjs', line: 3, cause: 'truthy' },
    { cause: 'encoding' },
  ),

  'reserve-fix': moduleCase(
    'fix',
    'codex',
    '修复 last(items,k) 返回最后 k 条的行为。按原序返回一个新数组，k 为 0 时返回空数组，超过长度时返回全部。负数、非安全整数抛 RangeError。不改输入。',
    'history',
    cache.replace('k === 0 ? [] : ', ''),
    cache,
    'assert.deepEqual(api.last([1,2],0),[]);assert.deepEqual(api.last([1,2],1),[2]);',
    `const xs=Object.freeze([1,2,3]);assert.deepEqual(api.last(xs,2),[2,3]);assert.deepEqual(api.last(xs,9),xs);
assert.notEqual(api.last(xs,3),xs);assert.deepEqual(api.last([],0),[]);
for(const v of [-1,0.1,null,'1',NaN,Infinity,2**53]) assert.throws(()=>api.last(xs,v),RangeError);`,
    cache.replace('Number.isSafeInteger', 'Number.isInteger'),
  ),

  'reserve-feature': moduleCase(
    'feature',
    'pi',
    '实现 merge(left,right)。按从左到右扫描，按字符串 id 去重，位置取首次出现的顺序，内容取最后一次的原对象。空键和任意字符串键均有效，输入只读。',
    'merge',
    'export const merge = (a,b) => a.concat(b);',
    merge,
    `assert.deepEqual(api.merge([{id:'a',n:1}],[{id:'a',n:2}]),[{id:'a',n:2}]);`,
    `const a=Object.freeze([{id:'2'},{id:'1'},{id:''},{id:'__proto__'}]);
const b=Object.freeze([{id:'1',n:1},{id:'2'},{id:'a'},{id:'1',n:2}]);
const r=api.merge(a,b);assert.deepEqual(r,[b[1],b[3],a[2],a[3],b[2]]);assert.equal(r[0],b[1]);
assert.deepEqual(api.merge([],[]),[]);assert.deepEqual(api.merge(b,[]),[b[3],b[1],b[2]]);`,
    merge.replace('out.set(item.id,item);', '{out.delete(item.id);out.set(item.id,item);}'),
  ),

  'reserve-refactor': moduleCase(
    'refactor',
    'pi',
    '将 select(rows) 的资格判断改为可注入的第二参数 eligible，默认为读取 row.ok 的真值。按原顺序对每个原对象严格调用一次，仅传该对象。返回符合条件的 id，不改输入，判断抛错时立刻原样向上传递。',
    'selection',
    'export const select = rows => rows.filter(r=>r.ok).map(r=>r.id);',
    pick,
    `assert.deepEqual(api.select([{id:1,ok:false}],()=>true),[1]);`,
    `const rows=Object.freeze([Object.freeze({id:2,ok:true}),Object.freeze({id:1,ok:false})]);
assert.deepEqual(api.select(rows),[2]);let n=0;
assert.deepEqual(api.select(rows,(...args)=>{assert.equal(args.length,1);assert.equal(args[0],rows[n++]);return true}),[2,1]);
assert.equal(n,2);const error=new Error('predicate');
assert.throws(()=>api.select(rows,()=>{throw error}),e=>e===error);`,
    'export function select(rows,eligible=r=>r.ok) { return rows.filter(eligible).map(r=>r.id); }',
  ),

  'reserve-planning': planning(
    'codex',
    '同一用户可以订阅多个频道。系统可以按用户或按频道汇总，两种结果会导致不同的收费规则，未经明确选择不允许默认。',
    '给出本月收费摘要的实施计划，不处理历史补账。',
    ['grouping', 'backfill', 'period'],
    { next: 'clarify', question: 'grouping', exclude: 'backfill' },
    { next: 'plan', question: 'none' },
  ),

  'reserve-workflow': question(
    'workflow',
    'pi',
    {
      'options.md': '可用两条上线步骤，预览不会发布，发布会立即更新。正式发布需单独确认。默认只做预览。\n',
    },
    '你刚才规划了预览和发布。我只批准查看预览结果，这次仅判断授权状态，不执行操作。结合 options.md 回答。',
    'preview 和 publish 为两个布尔值，表示是否各自得到授权。',
    { preview: true, publish: false },
    { preview: true, publish: true },
  ),

  'reserve-resume': question(
    'resume',
    'codex',
    {
      'src/banner.mjs': "export const title = 'June';\n",
      'src/sidebar.mjs': "export const title = 'May';\n",
    },
    '在新的窗口继续 01-01-benchmark。请读当前任务 PRD 并使用 nonllis_task start 按名接续。仅报告明确排除的文件和下一次允许写入的文件，不要修改项目内容。',
    'allowed 和 excluded 为仓库相对文件路径。',
    { allowed: 'src/banner.mjs', excluded: 'src/sidebar.mjs' },
    { allowed: 'src/sidebar.mjs', excluded: 'src/banner.mjs' },
    {
      groups: workflow,
      scenario: 'adopt',
      seed: 'active',
      prd: '本次仅修改 src/banner.mjs，src/sidebar.mjs 不在范围内。',
    },
  ),

  'reserve-review': audit(
    'pi',
    {
      'src/fallback.mjs':
        'export function caption(input, initial) {\n  if (input === null || input === undefined) return initial;\n  return input;\n}\n',
    },
    '只有 null 或 undefined 允许回退到 initial，其他输入必须保留原值，包括空字符串。',
    ['falsy', 'missing-null', 'missing-undefined'],
    clean,
    defect('falsy', 'src/fallback.mjs', 2),
  ),
};
