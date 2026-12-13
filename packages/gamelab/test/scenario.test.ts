import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "bun:test";

import { runScenario, serveDir, type ServedDir } from "../src/index.js";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

let server: ServedDir;

beforeAll(() => {
  server = serveDir(fixturesDir);
});

afterAll(() => {
  server.close();
});

function withTempDir(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "greyforge-lab-"));
  return body(dir).finally(() => {
    rmSync(dir, { recursive: true, force: true });
  });
}

test("passing scenario produces a passing report", async () => {
  await withTempDir(async (dir) => {
    const report = await runScenario(`${server.url}/game.html`, {
      viewport: { width: 800, height: 600 },
      outDir: dir,
      steps: [
        { do: "wait", ms: 50 },
        { do: "evalState", name: "before" },
        { do: "press", key: "d" },
        { do: "evalState", name: "after" },
        { do: "screenshot", name: "s1" },
      ],
      expect: [
        { kind: "noConsoleErrors" },
        { kind: "stateChanged", path: "x" },
        { kind: "stateEquals", path: "nested.v", value: 1 },
        { kind: "minFps", value: 1 },
      ],
    });
    expect(report.passed).toBe(true);
    expect(report.url).toBe(`${server.url}/game.html`);
    expect(report.viewport).toEqual({ width: 800, height: 600 });
    expect(Number.isNaN(Date.parse(report.startedAt))).toBe(false);
    expect(report.steps.length).toBe(5);
    expect(report.steps.every((step) => step.ok)).toBe(true);
    expect(report.screenshots.length).toBe(1);
    expect(statSync(report.screenshots[0] as string).size).toBeGreaterThan(0);
    expect(report.states.before).toEqual({ x: 0, nested: { v: 1 } });
    expect(report.states.after).toEqual({ x: 1, nested: { v: 1 } });
    expect(report.metrics.loadMs).toBeGreaterThanOrEqual(0);
    expect(report.metrics.avgFps).toBeGreaterThan(0);
    expect(report.expectations.every((item) => item.passed)).toBe(true);
  });
});

test("stateEquals failure produces a failing report with detail", async () => {
  await withTempDir(async (dir) => {
    const report = await runScenario(`${server.url}/game.html`, {
      viewport: { width: 800, height: 600 },
      outDir: dir,
      steps: [{ do: "evalState", name: "only" }],
      expect: [{ kind: "stateEquals", path: "x", value: 999 }],
    });
    expect(report.passed).toBe(false);
    expect(report.expectations[0]?.passed).toBe(false);
    expect(report.expectations[0]?.detail).toContain("999");
  });
});

test("stateChanged fails when the value stays the same", async () => {
  await withTempDir(async (dir) => {
    const report = await runScenario(`${server.url}/game.html`, {
      viewport: { width: 800, height: 600 },
      outDir: dir,
      steps: [
        { do: "evalState", name: "before" },
        { do: "evalState", name: "after" },
      ],
      expect: [{ kind: "stateChanged", path: "nested.v" }],
    });
    expect(report.passed).toBe(false);
    expect(report.expectations[0]?.detail).toContain("did not change");
  });
});

test("missing hook fails state expectations with an installDebugHook fix", async () => {
  await withTempDir(async (dir) => {
    const report = await runScenario(`${server.url}/blank.html`, {
      viewport: { width: 800, height: 600 },
      outDir: dir,
      steps: [
        { do: "evalState", name: "a" },
        { do: "evalState", name: "b" },
      ],
      expect: [
        { kind: "stateEquals", path: "x", value: 1 },
        { kind: "stateChanged", path: "x" },
        { kind: "noConsoleErrors" },
      ],
    });
    expect(report.passed).toBe(false);
    expect(report.expectations[0]?.passed).toBe(false);
    expect(report.expectations[0]?.detail).toContain("installDebugHook");
    expect(report.expectations[1]?.passed).toBe(false);
    expect(report.expectations[1]?.detail).toContain("installDebugHook");
    expect(report.expectations[2]?.passed).toBe(true);
  });
});

test("console errors fail noConsoleErrors", async () => {
  await withTempDir(async (dir) => {
    const report = await runScenario(`${server.url}/console-error.html`, {
      viewport: { width: 800, height: 600 },
      outDir: dir,
      steps: [],
      expect: [{ kind: "noConsoleErrors" }],
    });
    expect(report.passed).toBe(false);
    expect(report.steps).toEqual([]);
    expect(report.consoleErrors.length).toBe(1);
    expect(report.expectations[0]?.detail).toContain("1 console error(s)");
  });
});

test("throwing getState fails the evalState step", async () => {
  await withTempDir(async (dir) => {
    const report = await runScenario(`${server.url}/hook-throw.html`, {
      viewport: { width: 800, height: 600 },
      outDir: dir,
      steps: [{ do: "evalState", name: "a" }],
      expect: [],
    });
    expect(report.passed).toBe(false);
    expect(report.steps[0]?.ok).toBe(false);
    expect(report.steps[0]?.error).toContain("state boom");
  });
});

test("unreachable minFps fails", async () => {
  await withTempDir(async (dir) => {
    const report = await runScenario(`${server.url}/blank.html`, {
      viewport: { width: 800, height: 600 },
      outDir: dir,
      steps: [],
      expect: [{ kind: "minFps", value: 1000000000 }],
    });
    expect(report.passed).toBe(false);
    expect(report.expectations[0]?.detail).toContain("below the minimum");
  });
});
