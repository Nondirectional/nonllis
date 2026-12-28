// 从 0.5.0 检出根运行。所有故障注入和 Git 写入只在临时夹具内。
import assert from 'node:assert/strict';
import { existsSync, writeFileSync, unlinkSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
const source = (root, path) => import(pathToFileURL(resolve(root, path)));
const { createStartedTask, makeCloseRepo } = await source('.', 'test/fixtures/close.ts');
const [before, after] = process.argv.slice(2,4).map(p=>resolve(p));
assert(before && after && before!==after);
const group=process.argv[4]??'plain';
const examples={
  plain: ['Changes requested: 0.', 'Changes requested = 0'],
  titles: ['Review: Partial staging checks passed.', 'Review: expired session handling passed.'],
  bullets: ['* **Changes requested:** 0'],
  counts: ['Changes required: 0.','npm test exit code 0 OK','npm test 退出码 0 OK'],
  values: ['Checked patch. Review outcome=DONE PASS 0 errors'],
  words: ['Errors: none','Skipped: zero','npm test passed. Errors: none','npm test passed. Skipped: zero'],
  explanations: ['npm test passed: zero errors','npm test passed: none failed','Unit tests passed: zero failures'],
  digits: ['npm test OK: 0 errors','Checked patch. OK: 0 errors','npm test approved: 0 failures','Checked patch. approved: 0 skipped'],
  compact: ['npm test OK：0错误，0失败','Checked patch. OK：0错误','npm test approved：0失败','Checked patch. approved：0失败，0错误'],
  particles: [
    "Checked patch. 核对补丁通过。不曾跳过复审。",
    "Checked patch. 核对补丁通过。未曾跳过复审。",
    'npm "test" -- -t "handles return code 1" passed',
    'Checked patch. npm "test" -- -t "handles return code 1" passed',
  ],
  quoted: [
    "Checked patch. Review was requested and has been completed. Patch passed.",
    "Checked patch. Review has been requested and has since been completed. Patch passed.",
    "Checked patch. Review has been requested and subsequently approved. Patch passed.",
    "Checked patch. Review was requested and is now complete. Patch passed.",
    "Checked patch. Review was requested and has now passed. Patch passed.",
    "Checked patch. 复审已经发起，现已完成。补丁核对通过。",
    "Checked patch. 复审已经发起，并且已经完成。补丁核对通过。",
    "Checked patch. 已派发独立复审并已完成，核对补丁通过。",
    "\"/usr/bin/node\" --test --test-name-pattern=\"handles return code 1\" passed",
    "Checked patch. \"/usr/bin/node\" --test --test-name-pattern=\"handles return code 1\" passed",
    "\"/usr/bin/npm\" test -- -t \"handles return code 1\" passed",
    "Checked patch. \"/usr/bin/npm\" test -- -t \"handles return code 1\" passed",
    "\"/opt/node 24/bin/vitest\" run -t \"handles return code 1\" passed",
    "Checked patch. \"/opt/node 24/bin/vitest\" run -t \"handles return code 1\" passed",
    "'/usr/bin/node' --test --test-name-pattern='处理退出状态码 1' 通过",
    "Checked patch. '/usr/bin/node' --test --test-name-pattern='处理退出状态码 1' 通过",
    "node \"--test-name-pattern=handles return code 1\" --test passed",
    "Checked patch. node \"--test-name-pattern=handles return code 1\" --test passed",
  ],
  completed: [
    '独立复审已发起并完成，核对补丁通过。',
    'Review was requested and completed. Patch passed.',
    'Review has been assigned and completed. Checked patch passed.',
    'Review has been requested, completed and approved. Checked patch passed.',
    '复审已派发，已完成。核对补丁通过。',
    'node --test-name-pattern="handles return code 1" --test passed',
    'Checked patch. node --test-name-pattern="handles return code 1" --test passed',
    'node --test-reporter=spec --test --test-name-pattern="handles return code 1" passed',
    'Checked patch. node --test-reporter=spec --test --test-name-pattern="handles return code 1" passed',
    'node --test --test-skip-pattern="handles return code 1" passed',
    'Checked patch. node --test --test-skip-pattern="handles return code 1" passed',
    'node --enable-source-maps --test --test-name-pattern="handles exit_code 1" passed',
    'Checked patch. node --enable-source-maps --test --test-name-pattern="handles exit_code 1" passed',
    'node --test-name-pattern="处理退出状态码 1" --test 通过',
    'Checked patch. node --test-name-pattern="处理退出状态码 1" --test 通过',
  ],
  boundaries: [
    '`npm test -- -t "foo"`：通过',
    '`npm test -- -t "foo"`(PASS)',
    'npx vitest run --config=vitest.config.ts -t="foo"（通过）',
    'npm test -- -t "foo":passed',
    'Checked patch. `npm test -- -t "foo"`：通过',
    'Checked patch. `npm test -- -t "foo"`(PASS)',
    'Checked patch. npx vitest run --config=vitest.config.ts -t="foo"（通过）',
    'Checked patch. npm test -- -t "foo":passed',
  ],
  options: [
    'npx vitest run --config=vitest.config.ts -t "handles return code 1" passed',
    'npx vitest run --config=vitest.config.ts -t "处理退出状态码 1" 通过',
    'npx vitest run --config="test config.ts" -t "handles return code 1" passed',
    'Checked patch. npx vitest run --config=vitest.config.ts -t "handles return code 1" passed',
    'Checked patch. npx vitest run --config=vitest.config.ts -t "处理退出状态码 1" 通过',
    'Checked patch. npx vitest run --config="test config.ts" -t "handles return code 1" passed',
  ],
  selector: [
    'npm test -- -t "handles return code 1" passed',
    'npm test -- -t "处理退出状态码 1" 通过',
    'npm test -- -t "handles exit_code 1" passed',
    'npm test -- -t "tests did not run" passed',
    'Checked patch. npm test -- -t "handles return code 1" passed',
    'Checked patch. npm test -- -t "处理退出状态码 1" 通过',
    'Checked patch. npm test -- -t "handles exit_code 1" passed',
    'Checked patch. npm test -- -t "tests did not run" passed',
  ],
};
assert(Object.hasOwn(examples,group));
for (const detail of examples[group]) {
  const fx=makeCloseRepo('nonllis-upgrade-close-');
  try {
    const name = await createStartedTask(fx,'upgrade');
    const work = fx.commit('feat: change\n\nTask: '+name,['src/a.ts'],fx.root,['.nonllis/tasks/'+name]);
    const exit=['quoted','particles'].includes(group) ? !detail.startsWith('Checked patch.') : /^\x60*(?:npm test|npx vitest|node) /.test(detail);
    const conclusion=exit ? 'Reviewed patch passed.' : ['titles','values','digits','compact','selector','options','boundaries','completed','quoted','particles'].includes(group) ? detail : 'Reviewed patch passed.'+(group==='bullets'?'\n':' ')+detail;
    const params={action:'close',name,summary:'test interrupted close',tests:[exit?detail:'npm test passed'],review:{
      kind:'independent',source:'review-thread-1',outcome:'passed',commits:[work],conclusion,
    }};
    const hook=join(fx.root,'.git/hooks/pre-commit');
    writeFileSync(hook,"#!/bin/sh\necho 'fixture interrupted close' >&2\nexit 1\n",{flag:'wx',mode:0o755});
    const first=await fx.close(params);
    assert(!first.ok);
    assert.match(first.text,/fixture interrupted close/);
    unlinkSync(hook);
    const pending='.nonllis/RUNTIME/close-pending.json';
    const saved=fx.read(pending);
    const {data}=JSON.parse(saved);
    assert.equal(data.input.review.conclusion,conclusion);
    assert.deepEqual(data.input.tests,params.tests);
    const journal=data.journal.find(w=>w.path.endsWith('/journal-1.md'));
    assert.equal(fx.read(journal.path),journal.after);
    const resume=async (packageRoot, input=params) => {
      const {resolveWorkspace}=await source(packageRoot,'extensions/nonllis/workspace.ts');
      const {executeTool}=await source(packageRoot,'extensions/nonllis/tools.ts');
      const ws=await resolveWorkspace(fx.exec,fx.root,'close-test');
      return executeTool('nonllis_task', input, {
        ws,cwd:fx.root,exec:fx.exec,packageRoot,startView:{delegation:'on'},
      });
    };
    const blocked=await resume(before);
    assert(!blocked.ok);
    assert.match(blocked.error,exit?/tests/:/review.conclusion/);
    const other=await resume(after,{...params,review:{...params.review,conclusion:'Reviewed patch passed. No changes requested.'}});
    assert(!other.ok);
    assert.match(other.error,/original evidence/);
    assert.equal(fx.read(pending),saved);
    assert.equal(fx.git(['rev-parse','HEAD']),work);
    const result=await resume(after);
    assert(result.ok,result.error);
    assert.deepEqual(await resume(after),result);
    assert(!existsSync(join(fx.root,pending)));
    assert.equal(fx.git(['rev-parse','HEAD^']),work);
    assert.equal(fx.read(journal.path),journal.after);
    assert.equal(fx.read(journal.path).split(group==='bullets'?detail:conclusion).length,2);
    if (exit) assert.equal(fx.read(journal.path).split(detail).length,2);
    assert.equal(fx.git(['status','--porcelain']),'');
    console.log(detail,'original request recovered, one entry, one close commit');
  } finally {
    fx.cleanup();
  }
}
