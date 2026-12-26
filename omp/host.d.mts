import type { ExecFn } from "../extensions/nonllis/git.ts";

export function install(api: {
  exec: ExecFn;
  on: Function;
  registerTool: Function;
  registerCommand: Function;
  getActiveTools(): string[];
  setActiveTools(names: string[]): unknown;
  sendUserMessage: Function;
}, home: string, env?: NodeJS.ProcessEnv): void;
