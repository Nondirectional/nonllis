import { readProjectModels } from '../delegate/models.mjs';

export function preference(root, key) {
  const { model, thinking } = readProjectModels(root, 'omp')[key] ?? {};
  const source = '.nonllis/agents.json (' + key + ', omp > shared)';
  if (model && !/^[\w.-]+\/[\w./-]+$/.test(model)) throw Error(source + ' requires exact provider/model-id');
  // Route via the native task field so the operator's grants and effort cap
  // remain authoritative. A thinking-only rule must agree with native routing.
  const selector = model && (thinking ? model + ':' + thinking : model);
  return { model, thinking, selector, source };
}

export function verifyModel(pref, model, level, payload) {
  if ((pref.model && (pref.model !== model?.provider + '/' + model?.id || payload.model !== model?.id)) ||
      (pref.thinking && (level !== pref.thinking ||
        (level === 'off' ? payload.reasoning_effort && payload.reasoning_effort !== 'none' :
          payload.reasoning_effort !== level)))) {
    throw Error(pref.source + ' conflicts with omp model or thinking level. Check task.maxEffort, task.capEffortAtParent and provider support.');
  }
}
