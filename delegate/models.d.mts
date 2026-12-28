export const roleNames: readonly string[];
export type AutoPolicy = { strategy?: string; maxThinking?: string };
export function validateAuto(auto: unknown, allowed: readonly string[], path?: string): asserts auto is AutoPolicy;
export type RolePreferences = { auto?: AutoPolicy; model?: string; thinking?: string };
export function readProjectModels(root: string, host: "pi" | "codex" | "omp"): Record<string, RolePreferences>;
