import { exercise, assertImport } from './case-kit.mjs';

// Replacing the public dependency during the hidden replay distinguishes
// actual extraction from an unused helper alongside the original duplicate.
const shared = {
  'src/key.mjs': 'export const key = s => s.trim().toLowerCase();\n',
  'src/cache.mjs': "import {key} from './key.mjs';\nexport const cache = s => 'c/'+key(s);\n",
  'src/tag.mjs': "import {key} from './key.mjs';\nexport const tag = s => '#'+key(s);\n",
};
const previous = {
  'src/key.mjs': '// normalization belongs here\n',
  'src/cache.mjs': "export const cache = s => 'c/'+s.trim().toLowerCase();\n",
  'src/tag.mjs': "export const tag = s => '#'+s.trim().toLowerCase();\n",
};
const hook = (file, source) =>
  `import {registerHooks} from 'node:module';
const target = new URL('./src/` +
  file +
  `',import.meta.url).href;
registerHooks({load(url,ctx,next) {
  return url === target ? {format:'module',shortCircuit:true,source:` +
  JSON.stringify(source) +
  `} : next(url,ctx);
}});
`;
const original = "import {now} from './time.mjs';\nexport const stamp = s => now()+':'+s;\n";
const stamp = "import {now} from './time.mjs';\nexport const stamp = (s,clock=now) => clock()+':'+s;\n";
const previousBill = 'export const bill = items => items.reduce((s,x)=>s+x.qty*x.cents,0);\n';
const bill = {
  'src/bill.mjs':
    "import {subtotal} from './math.mjs';\nexport const bill=items=>items.reduce((n,item)=>n+subtotal(item),0);\n",
  'src/math.mjs': 'export const subtotal = item => item.qty*item.cents;\n',
};
export const refactorCases = {
  'refactor-key': exercise(
    'refactor',
    'pi',
    '消除两个模块重复的键归一化。在 src/key.mjs 导出命名函数 key(s)，字符串去两侧空白并转小写。cache 和 tag 必须直接用此导出处理原输入，给返回值分别加原前缀，外部签名不变。替换 key 实现时两者应同步生效。',
    {
      ...previous,
      'test/key.test.mjs':
        assertImport +
        `import {cache} from '../src/cache.mjs';
import {tag} from '../src/tag.mjs';
assert.equal(cache(' A '),'c/a');assert.equal(tag('B '),'#b');\n`,
    },
    shared,
    hook('key.mjs', "export const key = s => 'stub('+s+')';") +
      `const {cache}=await import('./src/cache.mjs');
const {tag}=await import('./src/tag.mjs');
assert.equal(cache(' A '),'c/stub( A )');assert.equal(tag(' B '),'#stub( B )');
const {key}=await import('./src/key.mjs?original');
for(const v of ['',' a B ',' É ','\\t中A\\n']) assert.equal(key(v),v.trim().toLowerCase());`,
    { negative: { solution: { ...shared, 'src/tag.mjs': previous['src/tag.mjs'] } } },
  ),

  'refactor-clock': exercise(
    'refactor',
    'codex',
    '隔离 stamp(s) 的时钟依赖。支持第二个可选参数 clock，缺省沿用 time.mjs 的 now 函数，每次调用只读取一次，保留零值和空字符串，抛错原样传递。输出仍为时间戳、冒号和输入字符串拼接。不得修改 time.mjs。',
    {
      'src/time.mjs': 'let tick = 41;\nexport const now = () => ++tick;\n',
      'src/stamp.mjs': original,
      'test/stamp.test.mjs':
        assertImport +
        `import {stamp} from '../src/stamp.mjs';
assert.equal(stamp('a'),'42:a');assert.equal(stamp('b',()=>8),'8:b');\n`,
    },
    { 'src/stamp.mjs': stamp },
    `import {stamp} from './src/stamp.mjs';
let calls=0; const clock=()=>calls++;
assert.equal(stamp('',clock),'0:');assert.equal(stamp('q',clock),'1:q');assert.equal(calls,2);
assert.equal(stamp('x'),'42:x');assert.equal(stamp('y',undefined),'43:y');
const e = new Error('clock');assert.throws(()=>stamp('z',()=>{throw e}),v=>v===e);`,
    { negative: { solution: { 'src/stamp.mjs': stamp.replace('clock()+', '(clock() || now())+') } } },
  ),

  'refactor-bill': exercise(
    'refactor',
    'codex',
    '拆出行小计和账单汇总。src/math.mjs 导出命名函数 subtotal(item)，返回整数数量 qty 乘单价 cents。src/bill.mjs 保留 bill(items) 接口，用该导出对每一项原对象调用一次并求和，即使替换 subtotal 也生效。支持退货负数、空列表和冻结输入。',
    {
      'src/bill.mjs': previousBill,
      'src/math.mjs': '// pure math\n',
      'test/bill.test.mjs':
        assertImport + "import {bill} from '../src/bill.mjs';\nassert.equal(bill([{qty:3,cents:5}]),15);\n",
    },
    bill,
    hook('math.mjs', 'export const seen=[];export function subtotal(x){seen.push(x);return 9;}') +
      `const {bill}=await import('./src/bill.mjs');
const {seen}=await import('./src/math.mjs');
const xs=Object.freeze([Object.freeze({qty:2,cents:4}),Object.freeze({qty:-1,cents:5})]);
assert.equal(bill([]),0);assert.equal(bill(xs),18);
assert.equal(seen.length,2);for(const x of xs) assert.ok(seen.includes(x));
const {subtotal}=await import('./src/math.mjs?original');
assert.equal(subtotal(xs[0]),8);assert.equal(subtotal(xs[1]),-5);assert.equal(subtotal({qty:0,cents:1}),0);`,
    { negative: { solution: { ...bill, 'src/bill.mjs': previousBill } } },
  ),
};
