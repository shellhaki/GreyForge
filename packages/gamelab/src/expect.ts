import type { LabExpectation } from "@greyforge/gamespec";

export interface ExpectationResult {
  expectation: LabExpectation;
  passed: boolean;
  detail: string;
}

export interface ExpectationContext {
  expectations: LabExpectation[];
  states: { name: string; value: unknown }[];
  consoleErrors: string[];
  pageErrors: string[];
  avgFps?: number;
}

function formatValue(value: unknown): string {
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}

function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) {
    return false;
  }
  if (Array.isArray(left) !== Array.isArray(right)) {
    return false;
  }
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord);
  const rightKeys = Object.keys(rightRecord);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  return leftKeys.every(
    (key) => key in rightRecord && deepEqual(leftRecord[key], rightRecord[key]),
  );
}

function getPath(state: unknown, path: string): unknown {
  let current = state;
  for (const segment of path.split(".")) {
    if (typeof current !== "object" || current === null || !(segment in current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function missingHookDetail(what: string): string {
  return `${what} could not be checked: window.__greyforge is missing or returned nothing. Fix: the game must call installDebugHook(getState) from @greyforge/gamekit.`;
}

function checkNoConsoleErrors(context: ExpectationContext): { passed: boolean; detail: string } {
  const consoleCount = context.consoleErrors.length;
  const pageCount = context.pageErrors.length;
  if (consoleCount === 0 && pageCount === 0) {
    return { passed: true, detail: "0 console errors and 0 page errors." };
  }
  const first = context.consoleErrors[0] ?? context.pageErrors[0] ?? "";
  return {
    passed: false,
    detail: `${String(consoleCount)} console error(s), ${String(pageCount)} page error(s). First: ${first}`,
  };
}

function checkStateEquals(
  context: ExpectationContext,
  path: string,
  expected: unknown,
): { passed: boolean; detail: string } {
  if (context.states.length === 0) {
    return {
      passed: false,
      detail: `No state was recorded. Fix: add an evalState step and ensure the game calls installDebugHook(getState).`,
    };
  }
  const last = context.states[context.states.length - 1]?.value;
  if (last === null || last === undefined) {
    return { passed: false, detail: missingHookDetail(`"${path}"`) };
  }
  const actual = getPath(last, path);
  if (deepEqual(actual, expected)) {
    return { passed: true, detail: `"${path}" equals ${formatValue(expected)}.` };
  }
  return {
    passed: false,
    detail: `Expected "${path}" to equal ${formatValue(expected)}, got ${formatValue(actual)}.`,
  };
}

function checkStateChanged(
  context: ExpectationContext,
  path: string,
): { passed: boolean; detail: string } {
  if (context.states.length < 2) {
    return {
      passed: false,
      detail: `stateChanged needs at least two recorded states, got ${String(context.states.length)}. Fix: add evalState steps before and after the action, and ensure the game calls installDebugHook(getState).`,
    };
  }
  const first = context.states[0]?.value;
  const last = context.states[context.states.length - 1]?.value;
  if (first === null || first === undefined || last === null || last === undefined) {
    return { passed: false, detail: missingHookDetail(`"${path}"`) };
  }
  const before = getPath(first, path);
  const after = getPath(last, path);
  if (!deepEqual(before, after)) {
    return {
      passed: true,
      detail: `"${path}" changed from ${formatValue(before)} to ${formatValue(after)}.`,
    };
  }
  return { passed: false, detail: `"${path}" did not change (stayed ${formatValue(after)}).` };
}

function checkMinFps(
  context: ExpectationContext,
  value: number,
): { passed: boolean; detail: string } {
  if (context.avgFps === undefined) {
    return { passed: false, detail: "Frames per second could not be measured." };
  }
  if (context.avgFps >= value) {
    return { passed: true, detail: `Average ${String(context.avgFps)} fps, minimum ${String(value)}.` };
  }
  return {
    passed: false,
    detail: `Average ${String(context.avgFps)} fps is below the minimum ${String(value)}.`,
  };
}

export function checkExpectations(context: ExpectationContext): ExpectationResult[] {
  return context.expectations.map((expectation) => {
    switch (expectation.kind) {
      case "noConsoleErrors": {
        const result = checkNoConsoleErrors(context);
        return { expectation, ...result };
      }
      case "stateEquals": {
        const result = checkStateEquals(context, expectation.path, expectation.value);
        return { expectation, ...result };
      }
      case "stateChanged": {
        const result = checkStateChanged(context, expectation.path);
        return { expectation, ...result };
      }
      case "minFps": {
        const result = checkMinFps(context, expectation.value);
        return { expectation, ...result };
      }
    }
  });
}
