import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "bun:test";

import { isBlank, runScenario, serveDir, type LabReport } from "../src/index.js";

const testDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(testDir, "..", "..", "..");
const gameDir = join(repoRoot, "examples", "hello-game");

function buildHelloGame(): void {
  try {
    execFileSync(process.execPath, ["--filter", "hello-game", "build"], {
      cwd: repoRoot,
      stdio: "pipe",
      encoding: "utf8",
    });
  } catch (error) {
    const output = `${(error as { stdout?: unknown }).stdout ?? ""}${(error as { stderr?: unknown }).stderr ?? ""}`;
    throw new Error(`hello-game build failed:\n${output}`, { cause: error });
  }
}

function assertPassed(report: LabReport): void {
  if (!report.passed) {
    throw new Error(`Scenario failed:\n${JSON.stringify(report, null, 2)}`);
  }
}

test(
  "hello-game boots, moves right and renders",
  async () => {
    buildHelloGame();
    const outDir = mkdtempSync(join(tmpdir(), "greyforge-hello-"));
    const server = serveDir(join(gameDir, "dist"));
    try {
      const scenario = JSON.parse(readFileSync(join(gameDir, "lab", "scenario.json"), "utf8"));
      const report = await runScenario(server.url, { ...scenario, outDir });
      assertPassed(report);
      expect(report.passed).toBe(true);
      const before = report.states.before as { score: number; playerX: number; playerY: number };
      const after = report.states.after as { score: number; playerX: number; playerY: number };
      expect(before.playerX).toBe(400);
      expect(after.playerX).toBeGreaterThan(before.playerX);
      expect(after.score).toBe(0);
      expect(report.screenshots.length).toBe(1);
      const shot = report.screenshots[0] as string;
      expect(statSync(shot).size).toBeGreaterThan(0);
      expect(await isBlank(shot)).toBe(false);
    } finally {
      server.close();
      rmSync(outDir, { recursive: true, force: true });
    }
  },
  120000,
);
