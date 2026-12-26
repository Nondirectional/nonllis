import { assertImport, exercise } from './case-kit.mjs';

// A public example is part of the checkout. Independent edge cases and the
// incomplete candidate stay outside it, alongside the reference patch.
export function moduleCase(
  category,
  host,
  request,
  id,
  original,
  solution,
  visible,
  hidden,
  partial,
  options = {},
) {
  const path = 'src/' + id + '.mjs';
  const imports = "import * as api from '../" + path + "';\n";
  return exercise(
    category,
    host,
    request,
    { [path]: original + '\n', ['test/' + id + '.test.mjs']: assertImport + imports + visible + '\n' },
    { [path]: solution + '\n' },
    imports.replace('../', './') + hidden,
    { negative: { solution: { [path]: partial + '\n' } }, ...options },
  );
}

const utc = `export function utcDay(iso) {
  const date = new Date(iso);
  if (Number.isNaN(+date)) throw new RangeError('timestamp');
  return date.toISOString().slice(0,10);
}`;
const once = `export function createWriter(send) {
  const completed = new Map();
  return async (id, value) => {
    if (!completed.has(id)) completed.set(id, await send(value));
    return completed.get(id);
  };
}`;
const latest = `export function makeView(load) {
  let current = null, version = 0;
  return {
    current: () => current,
    async show(key) {
      const v = ++version;
      const result = await load(key);
      if (v === version) current = result;
      return result;
    },
  };
}`;
const paging = `export function page(items, { tag, offset = 0, limit = 10 } = {}) {
  if (![offset,limit].every(n => Number.isSafeInteger(n) && n >= 0)) throw new RangeError('bounds');
  const hits = tag === undefined ? items : items.filter(x => x.tag === tag);
  return { total:hits.length, rows:hits.slice(offset,offset+limit) };
}`;
const config = `export function settings(user = {}, fallback = {}) {
  return { enabled:user.enabled ?? fallback.enabled ?? true, timeout:user.timeout ?? fallback.timeout ?? 30 };
}`;
const codec = `export function encode(rows) {
  return rows.map(row => JSON.stringify([row.id,row.text])).join('\\n');
}
export function decode(text) {
  if (text === '') return [];
  return text.split('\\n').map(line => {
    const tuple = JSON.parse(line);
    if (!Array.isArray(tuple) || tuple.length !== 2 || !tuple.every(x => typeof x === 'string')) throw new TypeError('row');
    return { id:tuple[0], text:tuple[1] };
  });
}`;
const display = `export function display(items, options = false) {
  const reverse = typeof options === 'boolean' ? options : options.reverse ?? false;
  const sep = typeof options === 'boolean' ? ', ' : options.separator ?? ', ';
  return (reverse ? [...items].reverse() : items).join(sep);
}`;

export const codeCases = {
  'fix-null': moduleCase(
    'fix',
    'pi',
    '修复读取优先级。pick 在值为 null 或 undefined 时返回 fallback，其他值原样返回，区分 0、false 和空串。不得改变引用身份。',
    'pick',
    'export const pick = (value, fallback) => value || fallback;',
    'export const pick = (value, fallback) => value ?? fallback;',
    'assert.equal(api.pick(0, 8),0); assert.equal(api.pick(null, 8),8);',
    `for (const value of [false,0,'',NaN,{},[],1]) assert.equal(api.pick(value,42),value);
for (const value of [null,undefined]) assert.equal(api.pick(value,false),false);`,
    'export const pick = (value, fallback) => value === 0 ? 0 : value || fallback;',
  ),

  'fix-zone': moduleCase(
    'fix',
    'codex',
    '保持 utcDay 接口。含 Z 或数字偏移量的 ISO 时间戳必须按 UTC 输出 YYYY-MM-DD，处理跨日、跨年和闰日。Date 无法解析的字符串抛 RangeError。',
    'day',
    utc.replace('date.toISOString()', 'iso'),
    utc,
    "assert.equal(api.utcDay('2024-05-03T00:30:00+02:00'),'2024-05-02');",
    `for (const [s,out] of [['2024-01-01T01:00:00+08:00','2023-12-31'],['2024-02-28T23:30:00-03:30','2024-02-29'],
  ['2024-03-01T00:00:00Z','2024-03-01']]) assert.equal(api.utcDay(s),out);
assert.throws(() => api.utcDay('not a date'),RangeError);`,
    utc.replace('date.toISOString()', "(iso.includes('+') ? date.toISOString() : iso)"),
  ),

  'fix-retry': moduleCase(
    'fix',
    'codex',
    '修复 createWriter 的重试幂等性。每个实例独立，顺序调用中同一字符串 id 首次成功后复用该结果，包括假值。失败后同一 id 可重试，失败原样抛出。不同 id 不得混淆。无需合并并发。',
    'writer',
    'export const createWriter = send => async (id, value) => send(value);',
    once,
    `let count=0; const put=api.createWriter(async s=>{count++;return s});
assert.equal(await put('a','A'),'A'); assert.equal(await put('a','B'),'A'); assert.equal(count,1);`,
    `const error=new Error('once'); let n=0;
const put=api.createWriter(async v=>{if (++n===1) throw error;return v});
await assert.rejects(put('x',9),e=>e===error); assert.equal(await put('x',0),0);
assert.equal(await put('y',2),2); assert.equal(await put('x',5),0); assert.equal(n,3);
assert.equal(await api.createWriter(async x=>x)('x',11),11);`,
    once.replace('!completed.has', '!completed.get'),
  ),

  'fix-race': moduleCase(
    'fix',
    'pi',
    '修复 makeView 中乱序返回覆盖新内容的问题。show 的返回值与错误各自独立。只有最后发起的请求成功时才更新 current，即使它失败也不得让更早的请求覆盖原值。相同 key 也遵循发起顺序。初始值为 null，每个实例独立。',
    'view',
    latest.replace('if (v === version) ', ''),
    latest,
    `const slots=[]; const view=api.makeView(()=>new Promise(resolve=>slots.push(resolve)));
const a=view.show('old'),b=view.show('new'); slots[1]('n');await b; slots[0]('o');await a;
assert.equal(view.current(),'n');`,
    `const calls=[]; const view=api.makeView(()=>new Promise((ok,fail)=>calls.push({ok,fail})));
assert.equal(view.current(),null);const init=view.show('init');calls[0].ok(0);await init;
const a=view.show('x'), b=view.show('x'), err=new Error('latest');calls[2].fail(err);
await assert.rejects(b,e=>e===err);calls[1].ok(1);assert.equal(await a,1);assert.equal(view.current(),0);
const c=view.show('z'), d=view.show('z');calls[4].ok(9);assert.equal(await d,9);
calls[3].ok(8);await c;assert.equal(view.current(),9);
const e=view.show('q');const other=api.makeView(async()=>42);
await other.show('x');calls[5].ok(3);await e;assert.equal(view.current(),3);assert.equal(other.current(),42);`,
    latest.replace('const v = ++version;', 'const v = version = key;'),
  ),

  'feature-page': moduleCase(
    'feature',
    'pi',
    '实现 page(items, options)。按 tag 严格相等过滤，未指定 tag 时全部匹配。返回 {total,rows}，total 是过滤后分页前总数。保持原序和原对象，不改源数组。offset 从零起，默认 0，limit 默认 10，两者都需非负安全整数，否则抛 RangeError。允许省略 options。',
    'page',
    'export function page() { throw new Error("todo"); }',
    paging,
    "assert.deepEqual(api.page([{tag:'a'},{tag:'b'}],{tag:'b'}),{total:1,rows:[{tag:'b'}]});",
    `const items=Object.freeze(Array.from({length:14},(_,i)=>Object.freeze({i,tag:i%2?'x':''})));
assert.deepEqual(api.page(items),{total:14,rows:items.slice(0,10)});
const result=api.page(items,{tag:'',offset:2,limit:2});
assert.deepEqual(result,{total:7,rows:[items[4],items[6]]});assert.equal(result.rows[0],items[4]);
for (const opts of [{limit:0},{offset:77}]) assert.deepEqual(api.page(items,opts),{total:14,rows:[]});
for (const v of [-1,1.2,'1',NaN,Number.MAX_SAFE_INTEGER+1])
 for (const key of ['offset','limit']) assert.throws(()=>api.page(items,{[key]:v}),RangeError);`,
    paging.replace('tag === undefined', '!tag'),
    { mode: 'full' },
  ),

  'feature-defaults': moduleCase(
    'feature',
    'codex',
    '新增 settings(user, fallback)。两参数均为可省略的配置对象。返回只含 enabled 和 timeout 的新对象。每个字段按 user、fallback、默认值顺序选择，跳过 null 和 undefined，保留 false 和 0。默认值分别是 true 和 30。不得改输入。',
    'settings',
    'export const settings = () => ({});',
    config,
    'assert.deepEqual(api.settings({timeout:5}),{enabled:true,timeout:5});',
    `assert.deepEqual(api.settings(),{enabled:true,timeout:30});
const base=Object.freeze({enabled:true,timeout:12,extra:5});
assert.deepEqual(api.settings(Object.freeze({enabled:false,timeout:0}),base),{enabled:false,timeout:0});
assert.deepEqual(api.settings({enabled:null},{enabled:false,timeout:0}),{enabled:false,timeout:0});
assert.notEqual(api.settings(base),base);`,
    config.replaceAll('??', '||'),
  ),

  'feature-codec': moduleCase(
    'feature',
    'codex',
    '提供 encode(rows) 和 decode(text)。每行一个紧凑 JSON 数组 [id,text]，两个字段均为字符串，按输入顺序用 LF 拼接，无末尾换行。空列表对应空串。仅输出这两个字段，保留重复键、Unicode 和换行。解码返回 {id,text} 数组，每行 JSON 语法错误抛 SyntaxError，结构不符抛 TypeError。',
    'codec',
    'export function encode(){} export function decode(){}',
    codec,
    `assert.equal(api.encode([{id:'a',text:'hello'}]),'["a","hello"]');
assert.deepEqual(api.decode('["a","hello"]'),[{id:'a',text:'hello'}]);`,
    `const rows=[{id:'x',text:'a\\n中🙂'},{id:'x',text:'"\\\\'},{id:'',text:''}];
const text=rows.map(({id,text})=>JSON.stringify([id,text])).join('\\n');
assert.equal(api.encode(rows),text);assert.deepEqual(api.decode(text),rows);
assert.equal(api.encode([]),'');assert.deepEqual(api.decode(''),[]);
assert.equal(api.encode([{id:'a',text:'b',other:3}]),'["a","b"]');
for (const s of ['null','1','["a",0]','["x"]','["x","y","z"]','"ab"']) assert.throws(()=>api.decode(s),TypeError);
assert.throws(()=>api.decode('['),SyntaxError);`,
    codec.replace(" || !tuple.every(x => typeof x === 'string')", ''),
    { mode: 'full' },
  ),

  'feature-compat': moduleCase(
    'feature',
    'pi',
    '为 display(items, options) 添加选项对象。保留旧布尔参数，true 逆序，false 或省略时正序。对象支持 reverse 默认 false、separator 默认逗号加一个空格，空分隔符有效。items 为字符串数组，不改变输入。',
    'display',
    "export const display = (items, reverse=false) => (reverse ? [...items].reverse() : items).join(', ');",
    display,
    "assert.equal(api.display(['x','y'],{separator:'-'}),'x-y');",
    `const list=Object.freeze(['1','2','3']);
assert.equal(api.display(list,true),'3, 2, 1');assert.equal(api.display(list,false),'1, 2, 3');
assert.equal(api.display(list),'1, 2, 3');assert.equal(api.display(list,{}),'1, 2, 3');
assert.equal(api.display(list,{reverse:true,separator:''}),'321');assert.equal(api.display([],true),'');`,
    display.replace('options.separator ??', 'options.separator ||'),
  ),
};
