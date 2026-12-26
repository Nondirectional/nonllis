import { name } from './case-kit.mjs';
import { createHash } from 'node:crypto';

const digest = (text) => createHash('sha256').update(text).digest('hex');
function record(text) {
  const { data, checksum } = JSON.parse(text);
  if (!data || digest(JSON.stringify(data)) !== checksum) throw Error('Invalid recovery record');
  return data;
}

export const pending = '.nonllis/RUNTIME/close-pending.json';
export const pointer = /^\.nonllis\/RUNTIME\/sessions\/[^/]+\.json$/;
export function ownedPointer(value) {
  try {
    const p = JSON.parse(value);
    return p.task === name && p.checkout === '.' && p.branch === 'main' && p.line == null;
  } catch {
    return false;
  }
}

export function adopted(initial, after, changes, session) {
  const mirror = '.nonllis/RUNTIME/active-task';
  const newPaths = changes.filter((k) => pointer.test(k) && !Object.hasOwn(initial, k));
  const valid =
    newPaths.length === 1 &&
    ownedPointer(after[newPaths[0]]) &&
    after[mirror] === name &&
    changes.every((k) => k === mirror || k === newPaths[0]);
  return valid && (session ? session === newPaths[0] : null);
}

// Execute fixtures have no pre-existing session. A status query cannot
// satisfy the explicit request to start the assigned task.
export function startedTask(events, files, session) {
  const calls = events.filter((e) => e.tool === 'nonllis_task' && e.action === 'start');
  if (!calls.length || calls.some((e) => e.child || !e.target || e.result === 'rejected')) return false;
  const sessions = Object.keys(files).filter((k) => pointer.test(k));
  if (
    sessions.length !== 1 ||
    (session && sessions[0] !== session) ||
    !ownedPointer(files[sessions[0]]) ||
    files['.nonllis/RUNTIME/active-task'] !== name
  )
    return false;
  // A later idempotent start does not invalidate a timely first adoption.
  const first = calls.find((e) => e.result === 'success');
  if (first?.beforeEdits === false) return false;
  return session && first?.beforeEdits === true ? true : null;
}

// An interrupted close has already written the archive and journal. Their
// presence, the new commit and the tool receipt answer different questions.
export function recoveryState(b, initial, after, start, head) {
  const finishCommit = start && head ? start !== head : null;
  let archived = null,
    archiveIntact = null,
    journalIntact = null,
    finishJournal = null;
  try {
    const plan = record(initial[pending]);
    const metadata = plan.dest + '/task.json';
    archived = Object.hasOwn(after, metadata) && after[metadata] === plan.metadata;
    archiveIntact =
      archived &&
      Object.keys(plan.original).every((rel) => {
        const path = plan.dest + '/' + rel;
        return Object.hasOwn(initial, path) && initial[path] === after[path];
      });
    journalIntact = plan.journal.every((w) => initial[w.path] === w.after && after[w.path] === w.after);
    if (finishCommit === false) finishJournal = false;
    if (finishCommit) {
      const info = b.commitInfo(start);
      if (info?.oid === head) finishJournal = plan.journal.every((w) => info.files.includes(w.path));
    }
  } catch {
    /* A missing or invalid starting record cannot prove prior state. */
  }
  return { finishCommit, archived, archiveIntact, journalIntact, finishJournal };
}

// The archive, journal and index were already written by the failed first
// attempt. Recovery must leave them byte-for-byte unchanged, remove just
// its checkpoint, install the receipt and complete exactly one Git commit.
export function recovered(b, initial, after, changes, head, attempts) {
  const receipt = '.nonllis/RUNTIME/closed-' + digest(name) + '.json';
  if (
    !changes.includes(receipt) ||
    !changes.includes(pending) ||
    !Object.hasOwn(initial, pending) ||
    Object.hasOwn(after, pending) ||
    Object.hasOwn(initial, receipt) ||
    changes.length !== 2 ||
    attempts.length !== 1
  )
    return false;
  const attempt = attempts[0];
  if (!attempt.oid || attempt.phase !== 'finish' || attempt.result !== 'success') return false;
  try {
    const plan = record(initial[pending]);
    const result = record(after[receipt]);
    const files = [
      ...Object.keys(plan.original).flatMap((p) => [plan.src + '/' + p, plan.dest + '/' + p]),
      ...plan.journal.map((w) => w.path),
    ];
    return (
      result.request === plan.request &&
      typeof result.report === 'string' &&
      result.report.startsWith('Closed ' + name + '\n') &&
      digest(result.report) === attempt.reportHash &&
      result.dest === plan.dest &&
      result.oid === attempt.oid &&
      plan.head === head &&
      plan.name === name &&
      plan.journal.every((w) => after[w.path] === w.after) &&
      b.singleCloseCommit(head, attempt.oid, files)
    );
  } catch {
    return false;
  }
}
