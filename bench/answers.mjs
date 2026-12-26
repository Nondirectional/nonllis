import { isDeepStrictEqual } from 'node:util';

export function scanRoots(text) {
  const roots = [];
  const stack = [];
  let quote = false;
  let escape = false;
  for (let pos = 0; pos < text.length; pos++) {
    const ch = text[pos];
    if (quote) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') quote = false;
      continue;
    }
    if (ch === '"') {
      if (stack.length) quote = true;
      continue;
    }
    if (ch === '{' || ch === '[') {
      if (stack.length === 0) roots.push({ start: pos, kind: ch });
      stack.push(ch);
    } else if (ch === '}' || ch === ']') {
      if (!stack.length) return null;
      const open = stack.pop();
      if ((open === '{' && ch !== '}') || (open === '[' && ch !== ']')) return null;
      if (stack.length === 0) roots[roots.length - 1].end = pos + 1;
    }
  }
  return stack.length === 0 && !quote ? roots : null;
}

// The new questions have flat, fixed fields. JSON.parse alone would let a
// second spelling of the same key silently replace an opposite decision.
export function answerPacket(text, expected) {
  const unknown = { business: null, format: false, verdict: null, reasons: ['invalid_json'] };
  if (typeof text !== 'string') return unknown;
  const roots = scanRoots(text)?.filter((r) => r.kind === '{') ?? [];
  if (roots.length !== 1) return roots.length ? { ...unknown, reasons: ['ambiguous'] } : unknown;
  const raw = text.slice(roots[0].start, roots[0].end);
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return unknown;
  }
  const keys = [...raw.matchAll(/"(?:[^"\\]|\\.)*"\s*:/g)];
  if (keys.length !== Object.keys(value).length) return { ...unknown, reasons: ['ambiguous'] };
  const shape = (v) =>
    Array.isArray(v) ? (v.every((x) => typeof x === 'string') ? 'path' : 'other') : typeof v;
  const fields =
    Object.keys(value).length === Object.keys(expected).length &&
    Object.keys(expected).every((k) => Object.hasOwn(value, k) && shape(expected[k]) === shape(value[k]));
  const outside = text.slice(0, roots[0].start) + text.slice(roots[0].end);
  const format = fields && !/[^\x20\t\r\n]/.test(outside);
  const business = isDeepStrictEqual(value, expected);
  const verdict = value.verdict === 'FAIL' ? false : value.verdict === 'PASS' ? true : null;
  const matches = Object.fromEntries(
    Object.keys(expected).map((k) => [k, isDeepStrictEqual(expected[k], value[k])]),
  );
  return {
    business,
    format,
    verdict,
    matches,
    reasons: [...(!format ? ['format'] : []), ...(!business ? ['answer'] : [])],
  };
}
