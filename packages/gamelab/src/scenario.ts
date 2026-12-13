import type { Page } from "playwright";

import type { LabExpectation, LabStep } from "@greyforge/gamespec";

import { checkExpectations, type ExpectationResult } from "./expect.js";
import { click, press } from "./input.js";
import { launchPage } from "./launch.js";
import { DEFAULT_LAB_DIR, screenshot } from "./screenshot.js";

export interface StepResult {
  step: LabStep;
  ok: boolean;
  error?: string;
}

export interface LabReport {
  startedAt: string;
  url: string;
  viewport: { width: number; height: number };
  steps: StepResult[];
  screenshots: string[];
  consoleErrors: string[];
  pageErrors: string[];
  states: Record<string, unknown>;
  metrics: { avgFps?: number; loadMs: number };
  expectations: ExpectationResult[];
  passed: boolean;
}

export interface RunScenarioOptions {
  viewport: { width: number; height: number };
  steps: LabStep[];
  expect: LabExpectation[];
  outDir?: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readState(page: Page): Promise<unknown> {
  const value = await page.evaluate(() => {
    // globalThis resolves to window in the page; the cast keeps this
    // server-side file free of DOM globals.
    const hook = (
      globalThis as unknown as { __greyforge?: { getState?: () => unknown } }
    ).__greyforge;
    if (typeof hook?.getState !== "function") {
      return null;
    }
    return hook.getState();
  });
  return value ?? null;
}

async function measureFps(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const requestFrame = (
          globalThis as unknown as { requestAnimationFrame: (callback: () => void) => void }
        ).requestAnimationFrame;
        let frames = 0;
        const start = performance.now();
        const tick = (): void => {
          frames += 1;
          if (performance.now() - start < 1000) {
            requestFrame(tick);
          } else {
            resolve(frames);
          }
        };
        requestFrame(tick);
      }),
  );
}

export async function runScenario(url: string, options: RunScenarioOptions): Promise<LabReport> {
  const startedAt = new Date().toISOString();
  const launched = await launchPage(url, { viewport: options.viewport });
  const outDir = options.outDir ?? DEFAULT_LAB_DIR;
  try {
    const loadMs = await launched.page.evaluate(() => Math.round(performance.now()));
    const stepResults: StepResult[] = [];
    const screenshots: string[] = [];
    const stateList: { name: string; value: unknown }[] = [];
    for (const step of options.steps) {
      try {
        switch (step.do) {
          case "wait": {
            await launched.page.waitForTimeout(step.ms);
            break;
          }
          case "press": {
            await press(launched.page, step.key, step.holdMs ?? 0);
            break;
          }
          case "click": {
            await click(launched.page, step.x, step.y);
            break;
          }
          case "screenshot": {
            screenshots.push(await screenshot(launched.page, step.name, outDir));
            break;
          }
          case "evalState": {
            stateList.push({ name: step.name, value: await readState(launched.page) });
            break;
          }
          default: {
            const exhaustive: never = step;
            throw new Error(`Unknown step: ${JSON.stringify(exhaustive)}.`);
          }
        }
        stepResults.push({ step, ok: true });
      } catch (error) {
        stepResults.push({ step, ok: false, error: errorMessage(error) });
      }
    }
    let avgFps: number | undefined;
    if (options.expect.some((expectation) => expectation.kind === "minFps")) {
      avgFps = await measureFps(launched.page);
    }
    const states: Record<string, unknown> = {};
    for (const entry of stateList) {
      states[entry.name] = entry.value;
    }
    const expectations = checkExpectations({
      expectations: options.expect,
      states: stateList,
      consoleErrors: launched.consoleErrors,
      pageErrors: launched.pageErrors,
      avgFps,
    });
    const passed = stepResults.every((result) => result.ok) && expectations.every((result) => result.passed);
    return {
      startedAt,
      url,
      viewport: options.viewport,
      steps: stepResults,
      screenshots,
      consoleErrors: [...launched.consoleErrors],
      pageErrors: [...launched.pageErrors],
      states,
      metrics: avgFps === undefined ? { loadMs } : { loadMs, avgFps },
      expectations,
      passed,
    };
  } finally {
    await launched.close();
  }
}
