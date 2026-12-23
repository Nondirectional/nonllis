const byteLength = (value) => Buffer.byteLength(JSON.stringify(value), 'utf8');

const INSTRUCTION_ROLES = new Set(['system', 'developer']);
const RESULT_TYPES = new Set([
  'function_call_output',
  'custom_tool_call_output',
  'tool_search_output',
  'tool_result',
]);
const CALL_TYPES = new Set([
  'function_call',
  'custom_tool_call',
  'tool_search_call',
  'tool_call',
]);

function category(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return 'other';
  const role = item.role;
  const type = item.type;
  if (INSTRUCTION_ROLES.has(role) || type === 'instructions') return 'instructions';
  if (role === 'tool' || RESULT_TYPES.has(type)) return 'results';
  if (role === 'assistant' || CALL_TYPES.has(type)) return 'assistant';
  if (role === 'user' || type === 'input_text' || type === 'input_image') return 'user';
  return 'other';
}

/**
 * 按 UTF-8 JSON 序列化字节计量请求体，细分项互斥且之和等于 total。
 * 仅输出数字分类，不保留消息、参数或路径。
 */
export function payloadBytes(body) {
  const total = byteLength(body);
  const sizes = { tools: 0, instructions: 0, user: 0, assistant: 0, results: 0, other: 0 };
  if (body?.tools !== undefined) sizes.tools = byteLength(body.tools);
  if (body?.instructions !== undefined) sizes.instructions += byteLength(body.instructions);
  const messages = body?.messages ?? body?.input;
  for (const item of Array.isArray(messages) ? messages : []) {
    sizes[category(item)] += byteLength(item);
  }
  sizes.other = total - (sizes.tools + sizes.instructions + sizes.user + sizes.assistant + sizes.results);
  sizes.total = total;
  return sizes;
}
