/** 只拼接 nonllis 在主会话生成的指引。入口模板单列，避免把它误当作系统消息。 */
import { join } from 'node:path';
import { codexContext } from '../codex/hooks.ts';
import { aliases, readEntry } from '../delegate/skills.mjs';
import { modeNotice } from '../delegate/toggle.ts';
import { DELEGATE_SYSTEM_NOTE, NOTIFICATION_NOTE } from '../extensions/delegate/notify.ts';
import { renderPiSections } from '../extensions/nonllis/runtime.ts';
import { expand } from '../omp/entries.mjs';
import { ompContext } from '../omp/host.mjs';
import { inspectWorkspace, packageFor } from './inspect.mjs';

function entryFor(key, root, caps, sources) {
  const { host } = caps;
  const entry = readEntry(root, host, key, host === 'omp');
  if (!entry.file) return { key, native: true, body: '' };
  sources.push({ kind: 'entry', file: entry.file, section: entry.section });
  let body = entry.body;
  if (host === 'omp') body = expand(root, key, '', caps.delegation);
  if (host === 'pi') body = body.replaceAll('$ARGUMENTS', '');
  const prompt = host === 'codex' ? '$nonllis:nonllis-' + key
    : entry.file.endsWith('SKILL.md') ? '<skill name="nonllis-' + key + '" location="' + entry.file + '">' : body;
  return { key, native: false, body, prompt };
}

export async function previewContext(root, cmd, cwd, env) {
  const { binding, caps, ctx, warnings } = await inspectWorkspace(root, cmd, cwd, env);
  const { ws, exec } = binding;
  const { host, phase, entry: key } = cmd;
  const pkg = packageFor(root, host);
  const sources = [];
  function source(workflow) {
    if (caps.workflow === 'on' || workflow.source === 'project') {
      sources.push({ kind: workflow.source, file: workflow.file, missing: workflow.missing });
    }
    if (workflow.local !== null) sources.push({ kind: 'local', file: join(ws.checkoutRoot, '.nonllis/workflow.local.md') });
  }
  const onAlias = alias => sources.push({ kind: 'alias', ...alias });
  let entry;
  if (key) {
    // Pi 和 Codex 的 status 是独立的只读模板，项目外和 Core 模式仍可见。
    // omp 则先检查关闭与修复提示。写入类模板在无权限或配置不明时不预览。
    const status = key === 'status' && (host !== 'omp' || (caps.workflow === 'on' && !binding.repair));
    const allowed = caps.workflow === 'on' && typeof caps.delegation === 'string' && !binding.repair &&
      (ws || key === 'init');
    if (status || allowed) entry = entryFor(key, pkg, caps, sources);
    else warnings.push('当前设置或工作区只提供状态提示，未展开此入口。');
  }
  const onGuide = section => sources.push({ kind: 'guide', file: join(root, 'delegate/guides.mjs'), section });
  const prompt = cmd.guide ? '[nonllis:' + cmd.guide + ']\n…' : entry?.prompt;
  let sections = {};
  if (host === 'codex') {
    const name = phase === 'turn' ? 'UserPromptSubmit' : 'SessionStart';
    const result = await codexContext(name, { source: phase, prompt }, binding, pkg, { source, onAlias, onGuide });
    if (result.hookSpecificOutput) sections[name] = result.hookSpecificOutput.additionalContext;
  } else if (host === 'omp') {
    const text = await ompContext(binding, ctx, pkg, {
      prompt, source, onGuide, onRule: (file, kind) => sources.push({ kind, file }),
    });
    if (text) sections.before_agent_start = text;
  } else {
    sections = await renderPiSections(ws, exec, pkg, caps, { firstTurn: phase === 'start', prompt, source, onAlias, onGuide });
    if (caps.delegation !== 'on') sections.nonllis_delegation = modeNotice(caps.delegation);
    if (['on', 'review'].includes(caps.delegation)) {
      sections['acp-delegate-notifications'] = caps.delegation === 'review' ? NOTIFICATION_NOTE : DELEGATE_SYSTEM_NOTE;
    }
  }
  if (cmd.guide && !sources.some(s => s.kind === 'guide')) {
    warnings.push('未加入本轮建议，请核对项目、工作流、状态警告和宿主长度限制。');
  }
  const output = Object.values(sections);
  if (entry) {
    delete entry.prompt;
    if (entry.native) warnings.push('这是 Pi 原生命令，没有提示模板。');
    else if (ws && caps.workflow === 'on' && host !== 'omp' &&
             Object.hasOwn(aliases, key) && !sources.some(s => s.kind === 'alias')) {
      warnings.push('未附带兼容章节，按包内入口说明定位。');
    }
    if (entry.body) output.push(entry.body);
  }
  return {
    version: 1, host, phase, root: ws?.checkoutRoot ?? null, binding: cmd.session ? 'session' : 'unbound',
    workflow: caps.workflow, delegation: caps.delegation, sources, warnings, sections, entry,
    bytes: output.reduce((n, text) => n + Buffer.byteLength(text, 'utf8'), 0),
  };
}

export function printContext(result, json) {
  if (json) return JSON.stringify(result, null, 2);
  const mode = v => typeof v === 'object' ? 'warning' : v;
  const lines = [
    'nonllis · ' + result.host + ' · ' + result.phase + ' · ' + result.bytes + ' B',
    (result.root ?? '项目外') + ' · ' + (result.binding === 'session' ? '指定会话' : '新会话预览') +
      ' · Workflow ' + mode(result.workflow) + ' · Delegate ' + mode(result.delegation),
    ...result.warnings.map(t => '[!] ' + t),
    ...result.sources.map(s => '· ' + s.kind + '  ' + s.file + (s.section ? ' #' + s.section : '')),
  ];
  for (const [k, t] of Object.entries(result.sections)) lines.push('', '── ' + k, t);
  if (result.entry?.body) lines.push('', '── nonllis-' + result.entry.key, result.entry.body);
  return lines.join('\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '?');
}
