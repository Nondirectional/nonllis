/** 仅返回当前显式兼容入口的包内说明，不解析用户参数。 */
export function aliasContext(host: "pi" | "codex", root: string, prompt: unknown, onAlias?: AliasObserver): string;
export type AliasObserver = (alias: { file: string; section: string }) => void;
export function ompRoleNames(text: string): string;
export function ompCommitRule(mode?: import("./toggle.ts").DelegateMode): string;
export const entries: readonly string[];
