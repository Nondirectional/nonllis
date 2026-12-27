/** 跨版本比较既有规则。以两边的已提交代码为输入，Node 24 可直接导入 TypeScript。 */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const before = await import(pathToFileURL(resolve(process.argv[2], 'extensions/nonllis/spec-routing.ts')));
const {routeSpecs,explainSpecs,loadSpecMetas} = await import(pathToFileURL(resolve('extensions/nonllis/spec-routing.ts')));
const patterns=['src','docs/**/*.md','backend/x','a/**/b/*.json','a/*/b','a/*.ts','*.js','**/a','**/*.md','**/x','lib/(src)/@test+2','c/[test]/a.ts','x y','*.d.ts','README.md'];
const dirs=['src','src/界面','docs','docs/中文','a','a/h/b','a/(test)','b','backend','frontend','lib/(src)','c/[test]','a/1/2/b','.'];
const leaves=['a','test.ts','x','新 文件.ts','b.md','中文.txt','x y','a.ts','界面.js','@test+2','README.md','test.d.ts','main.json','a+b'];
const metas=patterns.map((p,i)=>({file:i+'.md',appliesTo:[p],readWhen:'x'})).concat(loadSpecMetas('.nonllis/spec'));
const names=dirs.flatMap(d=>leaves.map(l=>d==='.'?l:d+'/'+l));
for (const n of names) {
 const expected = before.routeSpecs(metas,[n]);
 assert.deepEqual(routeSpecs(metas,[n]),expected);
 for(const source of ['planned','changed','both']) {
   const list = explainSpecs(metas,[{path:n,source}],true);
   assert.deepEqual(list.map(m=>m.file),expected);
   for(const row of list) for(const hit of row.hits) {
     assert(before.appliesToMatches(hit.rule,n));assert.equal(hit.source,source);
   }
 }
}
console.log({existingAndSynthetic:metas.length,paths:names.length,checks:metas.length*names.length});
