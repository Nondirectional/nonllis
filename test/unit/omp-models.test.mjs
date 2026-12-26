import { expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { preference, verifyModel } from '../../omp/models.mjs';
import { readProjectModels } from '../../delegate/models.mjs';

it('keeps Pi/Codex semantics while merging omp fields independently', ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'omp-models-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, '.nonllis'));
  expect(preference(root, 'worker').selector).toBeUndefined();
  writeFileSync(join(root, '.nonllis/agents.json'), JSON.stringify({
    worker: { model: 'fixture/shared', thinking: 'low', omp: { thinking: 'high' }, pi: { thinking: 'off' } },
  }));
  expect(readProjectModels(root, 'pi').worker.thinking).toBe('off');
  expect(readProjectModels(root, 'codex').worker.thinking).toBe('low');
  const pref = preference(root, 'worker');
  expect(pref.selector).toBe('fixture/shared:high');
  const model = { provider: 'fixture', id: 'shared' };
  const payload = { model: 'shared', reasoning_effort: 'high' };
  expect(() => verifyModel(pref, model, 'high', payload)).not.toThrow();
  expect(() => verifyModel(pref, model, 'low', payload)).toThrow();
  expect(() => verifyModel(pref, model, 'high', { ...payload, model: 'other' })).toThrow();
  expect(() => verifyModel(pref, model, 'high', { ...payload, reasoning_effort: 'low' })).toThrow();
});
