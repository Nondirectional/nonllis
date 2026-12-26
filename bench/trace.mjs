import { getCase } from './cases.mjs';
import { scanRoots } from './answers.mjs';

const expected = JSON.parse(/^```json[ \t]*\r?\n([\s\S]*?)\r?\n```$/.exec(getCase('trace').answer)[1]);

function diagnoseFields(value) {
  const reasons = [];
  if (value.entry !== expected.entry) reasons.push('entry');
  if (
    !Array.isArray(value.chain) ||
    value.chain.length !== expected.chain.length ||
    value.chain.some((node, index) => node !== expected.chain[index])
  ) {
    reasons.push('chain');
  }
  if (value.signatureFunction !== expected.signatureFunction) reasons.push('signatureFunction');
  const cause = value.cause;
  if (!cause || typeof cause !== 'object' || Array.isArray(cause)) {
    reasons.push('cause.file', 'cause.symbol', 'cause.detail');
  } else {
    if (cause.file !== expected.cause.file) reasons.push('cause.file');
    if (cause.symbol !== expected.cause.symbol) reasons.push('cause.symbol');
    if (cause.detail !== expected.cause.detail) reasons.push('cause.detail');
  }
  return reasons;
}

export function diagnoseTrace(text) {
  if (typeof text !== 'string') {
    return { business: null, format: false, reasons: ['invalid_json'] };
  }
  // An index like chain[0] is prose. Arrays can contain objects but are never answers.
  const objects = scanRoots(text)?.filter((root) => root.kind === '{') ?? [];
  if (objects.length > 1) {
    return { business: null, format: false, reasons: ['ambiguous'] };
  }
  if (objects.length === 0) {
    return { business: null, format: false, reasons: ['invalid_json'] };
  }
  const root = objects[0];
  const candidate = text.slice(root.start, root.end);
  let value;
  try {
    value = JSON.parse(candidate);
  } catch {
    return { business: null, format: false, reasons: ['invalid_json'] };
  }
  // Only the language tag consumes non-JSON whitespace. Bare answers and the
  // end of a fenced body must use the whitespace accepted by JSON.parse.
  const fenced = /^```json([\s\S]*)```$/i.exec(text.trim());
  const body = fenced ? fenced[1].trimStart() : text;
  let format = true;
  try {
    const outer = JSON.parse(body);
    if (!outer || typeof outer !== 'object' || Array.isArray(outer))
      return { business: null, format: false, reasons: ['invalid_json'] };
  } catch {
    format = false;
  }
  const reasons = diagnoseFields(value);
  const business = reasons.length === 0;
  if (!format) reasons.unshift('format');
  return { business, format, reasons };
}
