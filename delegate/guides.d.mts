import type { Capabilities } from "../extensions/nonllis/capabilities.ts";
export const guideNames: readonly string[];
export type GuideObserver = (name: string) => void;
export function taskGuide(prompt: unknown, caps: Capabilities, onGuide?: GuideObserver): {
  onReady(): void;
  render(startup?: string, budget?: number): string;
};
