// 从项目根复算留存的评测消耗。清单固定后，不把后续运行混进来。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const { resources } = await import(pathToFileURL(resolve('bench/report-usage.mjs')));
const root = 'dist/bench/iteration-04-08/';
const inventory = readFileSync(new URL('runs.tsv', import.meta.url), 'utf8').trim().split('\n');
const hash = data => createHash('sha256').update(data).digest('hex');
const attempts = new Map(), runs = new Map(), ids = new Set();
let duplicate = 0;
for (const line of inventory.slice(1)) {
  const [dir, manifestHash, resultsHash] = line.split('\t');
  const read = file => readFileSync(root + dir + '/' + file, 'utf8');
  const manifest = read('manifest.json'), text = read('results.jsonl');
  assert.equal(hash(manifest), manifestHash, dir);
  assert.equal(hash(text), resultsHash, dir);
  const meta = JSON.parse(manifest);
  const rows = text.trim().split('\n').map(JSON.parse);
  for (const row of rows) {
    assert.ok(row.runId && row.attemptId && row.kind === 'live');
    assert.equal(row.runId, meta.runId);
    assert.equal(row.buildHash, meta.buildHash);
    assert.equal(row.model, meta.jobs[0].model);
    const key = JSON.stringify([row.runId, row.attemptId]);
    if (attempts.has(key)) {
      assert.deepEqual(attempts.get(key), row);
      duplicate++;
    } else attempts.set(key, row);
  }
  ids.add(meta.runId);
  runs.set(dir, rows);
}
assert.deepEqual([runs.size, ids.size, duplicate], [70, 69, 89]);
const valid = x => ['pass', 'fail', 'timeout'].includes(x.status);
const models = Map.groupBy([...attempts.values()], x => x.model);
console.log('files/runs/duplicate', runs.size, ids.size, duplicate);
for (const [model, rows] of models) {
  const { known, missing } = resources(rows);
  const backend = {};
  for (const x of rows) for (const req of x.requests) backend[req.backend] = (backend[req.backend] ?? 0) + 1;
  console.log(model, new Set(rows.map(x => x.runId)).size, rows.length, rows.filter(valid).length,
    { known, missing, backend });
}

// 固定完整六组共同适用的题和轮次。只看业务，流程要求并不相同。
for (const dir of ['p52-qwen/base', 'p52-qwen/candidate', 'roadmap-quick/v7', 'roadmap-quick/v8']) {
  const rows = runs.get(dir).filter(valid);
  const quick = dir.startsWith('roadmap-quick/');
  assert.equal(rows.length, quick ? 30 : 1165);
  const blocks = Map.groupBy(rows, r => JSON.stringify([r.configHash, r.round]));
  const groups = ['00', 'core', '10', 'review', '11', '01'];
  const all = [...blocks.values()].filter(block => groups.every(g => block.some(x => x.group === g)));
  assert.equal(all.length, quick ? 5 : 180);
  assert.ok(all.every(block => block.length === 6));
  const passes = rows.filter(r => r.status === 'pass').length;
  const wall = rows.reduce((s, x) => s + x.wallMs, 0);
  const business = rows.filter(x => x.diagnostics?.business === true).length;
  const usage = resources(rows, business);
  console.log(dir, { n: rows.length, passes, business, wall, sixWay: all.length,
    msPerStrict: wall / passes, msPerBusiness: wall / business, requestsPerBusiness: usage.perSuccess.requests });
  for (const group of groups) {
    const pairs = all.map(b => [b.find(x => x.group === '00'), b.find(x => x.group === group)]);
    const ok = x => x.diagnostics?.business === true;
    console.log(group, 'business/unknown/wins/losses', pairs.filter(([, x]) => ok(x)).length,
      pairs.filter(([, x]) => x.diagnostics?.business == null).length,
      pairs.filter(([a, x]) => !ok(a) && ok(x)).length, pairs.filter(([a, x]) => ok(a) && !ok(x)).length);
  }
}

// 两个留档版本的快速预设须使用同一清单，独立运行，不能把相同尝试复制成两侧。
const quickRoot = root + 'roadmap-quick/';
const read = name => JSON.parse(readFileSync(quickRoot + name + '.json', 'utf8'));
const a = read('v7/manifest'), b = read('v8/manifest');
assert.deepEqual(a.jobs, b.jobs);
assert.notEqual(a.runId, b.runId);
assert.deepEqual([a.buildHash, b.buildHash], ['aa891995c458e006', 'b13af615a19357dc']);
assert.deepEqual([a.revision, b.revision], ['ea5a8008fe7d8e6347c945cc160ac7f3420249c7', '9c03a41fffd9b58ee198d4d16a4201d568a6da00']);
assert.equal(a.jobs.length, 30);
for (const job of a.jobs) {
  assert.deepEqual([job.protocol, job.model, job.effort, job.seed, job.rounds, job.limit, job.timeout, job.parallel],
    [7, 'immvira-ai/qwen4-35b-a3b', 'high', 42, 1, 80, 480000, 8]);
}
const { statistics } = await import(pathToFileURL(resolve('bench/report.mjs')));
const report = statistics(runs.get('roadmap-quick/v8'), runs.get('roadmap-quick/v7'), { current: b, baseline: a });
assert.deepEqual([report.paired, report.matches], [5, 30]);
assert.deepEqual(report, read('comparison'));
console.log('quick', report.paired, report.matches);
