export const roleNames: readonly string[];
export type RolePreferences = { model?: string; thinking?: string };
export function readProjectModels(root: string, host: "pi" | "codex"): Record<string, RolePreferences>;
