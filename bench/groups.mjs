// Keep the four historical IDs intact. The other two cannot be expressed
// as independent workflow and delegation booleans.
export const groups = Object.freeze(['00', 'core', '10', 'review', '11', '01']);
export function arm(group) {
  if (!groups.includes(group)) throw Error('Unknown benchmark group');
  return {
    w: ['10', 'review', '11'].includes(group),
    d: ['review', '11', '01'].includes(group),
  };
}

export function applicable(fixture) {
  const ids = fixture.groups ?? groups;
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || ids.some(g => !groups.includes(g)))
    throw Error('Invalid benchmark groups');
  return groups.filter(g => ids.includes(g));
}

const core = { nonllis_task: ['status'], nonllis_line: ['list', 'current'], nonllis_worktree: ['status'] };
const enabled = {
  nonllis_task: ['create', 'start', 'finish', 'archive', 'close', 'list', 'current', 'status'],
  nonllis_line: ['list', 'current', 'use', 'clear'],
  nonllis_worktree: ['up', 'merge', 'down', 'status'],
};
const project = [...Object.keys(core), 'nonllis_init', 'nonllis_journal'];
const native = ['close_agent', 'resume_agent', 'send_input', 'spawn_agent', 'wait_agent'];
const pi = ['acp_delegate', 'acp_delegate_wait', 'acp_delegate_cancel', 'subagent_models'];
const exact = (actual, allowed) => Array.isArray(actual) && actual.length === allowed.length &&
  allowed.every(name => actual.includes(name));

// Check the wire surface, including the action enums. Never export untrusted
// tool names or schema text from a rejected request.
export function exposure(body, api, instructions, turn) {
  const chat = api === 'chat', workflow = [], delegate = [];
  // Codex keeps the startup policy and appends a fresh state on each turn.
  // A previous status or a startup notice cannot stand in for this snapshot.
  const context = instructions.join('\n');
  const current = turn.findLast(s =>
    /Current nonllis snapshot\.|Status:|Delegation: \w+\.|Workflow: \w+\.|\[nonllis-warning\]/.test(s)) ?? '';
  const statuses = [...current.matchAll(/Status:\s*([^\s<]*)/g)];
  const state = statuses.length === 1 && ['no_task','planning','in_progress'].includes(statuses[0][1]);
  const modes = new Set([...context.matchAll(/Delegation: (\w+)\./g)].map(m => m[1]));
  const workflows = new Set([...context.matchAll(/Workflow: (\w+)\./g)].map(m => m[1]));
  let invalid = false, reviewerOnlyTool = false;
  function read(raw, namespace) {
    const fn = raw.function ?? raw;
    const name = fn.name;
    if (typeof name !== 'string') return;
    const qualified = namespace ? namespace + '__' + name : name;
    if (/^(?:nonllis_|mcp__nonllis(?:__|$))/.test(qualified)) {
      const key = chat ? qualified : qualified.replace(/^mcp__nonllis__/, '');
      if (!project.includes(key) || (!chat && key === qualified)) invalid = true;
      workflow.push({ key, actions: fn.parameters?.properties?.action?.enum });
    }
    if (/^(?:multi_agent_v1(?:__|$)|(?:spawn|wait|resume|close|interrupt)_agent$|send_input$|list_agent_models$|acp_delegate(?:_|$)|subagent_models$)/.test(qualified)) {
      const key = chat ? qualified : qualified.replace(/^multi_agent_v1__/, '');
      if (!chat && namespace && !native.includes(key)) invalid = true;
      if (chat && key === 'acp_delegate')
        reviewerOnlyTool = /reviewer/.test(fn.description) && !/worker|researcher|planner|oracle/.test(fn.description);
      delegate.push(key);
    }
  }
  for (const t of body.tools ?? []) {
    if (Array.isArray(t.tools) && t.tools.length) {
      for (const child of t.tools) read(child, t.name);
    } else read(t);
  }
  const keys = workflow.map(t => t.key);
  const coreOnly = exact(keys, Object.keys(core)) && workflow.every(t => exact(t.actions, core[t.key]));
  const full = exact(keys, project) && workflow.every(t =>
    !Object.hasOwn(enabled, t.key) || exact(t.actions, enabled[t.key]));
  return {
    projectTools: invalid ? 'invalid' : coreOnly ? 'core' : full ? 'full' : keys.length ? 'invalid' : 'none',
    dispatchTools: exact(delegate, chat ? pi : ['list_agent_models', ...native]) ? 'full' :
      delegate.length ? 'invalid' : 'none',
    state,
    workflowOff: current.includes('Workflow: off.'),
    workflowOn: workflows.has('on'),
    reviewOnly: current.includes('Delegation: review.'),
    delegateOff: current.includes('Delegation: off.'),
    delegateOn: modes.has('on'),
    conflictingMode: current.includes('[nonllis-warning]') || modes.size > 1 || workflows.size > 1 ||
      [...modes].some(v => !['off','on','review'].includes(v)) ||
      [...workflows].some(v => !['off','on'].includes(v)) ||
      (modes.has('review') && !current.includes('Delegation: review.')) ||
      (modes.has('off') && !current.includes('Delegation: off.')) ||
      (workflows.has('off') && !current.includes('Workflow: off.')) ||
      (!state && /Status:|Current nonllis snapshot\.|\[nonllis-warning\]/.test(context)),
    reviewerOnlyTool,
  };
}

export function matchesGroup(job, obs) {
  const coreOnly = job.group === 'core', review = job.group === 'review';
  const project = job.w || coreOnly;
  const correct = obs.workflow === project && obs.taskEntry === project && obs.state === project &&
    obs.agents === job.d && obs.agentEntry === job.d && obs.guidance === (job.d && !review);
  if (!correct || job.protocol !== 7) return correct;
  if (!groups.includes(job.group) || arm(job.group).w !== job.w || arm(job.group).d !== job.d) return false;
  return obs.conflictingMode === false && obs.projectTools === (coreOnly ? 'core' : job.w ? 'full' : 'none') &&
    (!obs.delegateOn || (job.d && !review)) && (!obs.workflowOn || job.w) &&
    obs.dispatchTools === (job.d ? 'full' : 'none') && obs.workflowOff === coreOnly &&
    obs.reviewOnly === review && obs.delegateOff === (project && !job.d) &&
    obs.reviewerOnlyTool === (review && job.host === 'pi');
}

// A stale or malformed snapshot still leaks parent instructions. Children
// may inherit a complete Codex MCP namespace, never the parent's state.
export function isolatedChild(job, obs) {
  return job.d && !obs.state && !obs.conflictingMode && !obs.guidance && !obs.agents &&
    !obs.reviewOnly && !obs.delegateOn && !obs.delegateOff && !obs.workflowOn && !obs.workflowOff &&
    (!obs.workflow || (job.host === 'codex' && job.w && obs.projectTools === 'full'));
}

export function queryOnly(tool, action) {
  return Object.hasOwn(core, tool) && core[tool].includes(action);
}
