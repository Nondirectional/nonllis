import { describe, expect, it } from 'vitest';
import { definitions } from '../../omp/roles.mjs';
import { verdict, role } from '../../omp/reviewer.mjs';
import { readFileSync } from 'node:fs';

describe('managed omp reviewer', () => {
  const final = 'DONE PASS\nThe candidate passed validation';
  const run = { session: 'child', agent: 'registry-id', ended: true, requests: 1, final };
  const child = { agent: role, agentSource: 'user', id: run.agent, exitCode: 0, truncated: false, output: final };
  const event = (overrides = {}) => ({ details: { results: [{ ...child, ...overrides }] } });
  it('derives a read-only definition and the actual source from the observed child', () => {
    const { file } = definitions(process.cwd())[role];
    expect(file).toContain(readFileSync('agents/_shared/subagent-conduct.md', 'utf8').trim());
    expect(file).toContain('tools: [read]\nmcp: none');
    expect(file).toContain('DONE FAIL');
    expect(file).toContain('受管格式优先');
    expect(file).not.toContain('tools: read, bash');
    expect(verdict(run, event()).source).toBe('omp/child');
  });
  it.each(['DONE FAIL\nincorrect scope', 'BLOCKED missing evidence', 'DONE PASS', 'DONE PASS\n   '])(
    'requires a pass with evidence even when host and child both return %j', output => {
      expect(() => verdict({ ...run, final: output }, event({ output }))).toThrow();
    });
  it.each([{ agentSource: 'project' }, { agentSource: undefined }, { id: 'other' }, { aborted: true },
    { output: 'DONE PASS' }, { truncated: true }, { truncated: undefined }, { exitCode: 1 }, { error: 'error' }])(
    'does not accept a partial or unrelated result %j', partial => {
      expect(() => verdict(run, event(partial))).toThrow();
    });
  it.each([undefined, null, '', ' ', 0])('rejects missing or invalid matching identities %j', id => {
    expect(() => verdict({ ...run, agent: id }, event({ id }))).toThrow();
    expect(() => verdict({ ...run, session: id }, event())).toThrow();
  });
  it.each([{ ended: false }, { invalid: true }, { requests: 0 }, { final: '' }])('requires child terminal evidence %j', partial => {
    expect(() => verdict({ ...run, ...partial }, event())).toThrow();
  });
});
