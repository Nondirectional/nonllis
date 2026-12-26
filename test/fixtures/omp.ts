import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, vi } from "vitest";

// The agent override does not relocate the plugin receipt. Give the simulated
// host its own registry even when the developer has already installed omp.
export function isolatedOmpHome() {
  const home = mkdtempSync(join(tmpdir(), "nonllis-omp-home-"));
  vi.stubEnv("HOME", home).stubEnv("USERPROFILE", home);
  onTestFinished(() => {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  });
  return home;
}
