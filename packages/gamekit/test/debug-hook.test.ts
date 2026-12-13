import { afterEach, expect, test } from "bun:test";

import { installDebugHook } from "../src/debug-hook.js";

interface StubWindow {
  __greyforge?: { ready: boolean; getState: () => unknown };
}

function stubWindow(): StubWindow {
  const stub: StubWindow = {};
  (globalThis as { window?: unknown }).window = stub;
  return stub;
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

test("installs window.__greyforge with ready flag and getState", () => {
  const stub = stubWindow();
  const state = { score: 3, playerX: 10 };
  installDebugHook(() => state);
  expect(stub.__greyforge?.ready).toBe(true);
  expect(stub.__greyforge?.getState()).toBe(state);
});

test("later installs replace the earlier hook", () => {
  const stub = stubWindow();
  installDebugHook(() => ({ version: 1 }));
  installDebugHook(() => ({ version: 2 }));
  expect(stub.__greyforge?.getState()).toEqual({ version: 2 });
});
