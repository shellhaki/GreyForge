import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "bun:test";

import { launchPage, serveDir, type ServedDir } from "../src/index.js";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

let server: ServedDir;

beforeAll(() => {
  server = serveDir(fixturesDir);
});

afterAll(() => {
  server.close();
});

test("serveDir serves files and 404s on missing paths", async () => {
  const ok = await fetch(`${server.url}/clean.html`);
  expect(ok.status).toBe(200);
  expect(await ok.text()).toContain("<h1>clean</h1>");
  const missing = await fetch(`${server.url}/does-not-exist.html`);
  expect(missing.status).toBe(404);
});

test("serveDir does not escape the root on traversal paths", async () => {
  const response = await fetch(`${server.url}/..%2f..%2fpackage.json`);
  expect(response.status).toBe(404);
});

test("clean page reports no errors", async () => {
  const launched = await launchPage(`${server.url}/clean.html`);
  try {
    expect(launched.consoleErrors).toEqual([]);
    expect(launched.pageErrors).toEqual([]);
  } finally {
    await launched.close();
  }
});

test("console.error is detected", async () => {
  const launched = await launchPage(`${server.url}/console-error.html`);
  try {
    expect(launched.consoleErrors.length).toBe(1);
    expect(launched.consoleErrors[0]).toContain("console boom");
    expect(launched.pageErrors).toEqual([]);
  } finally {
    await launched.close();
  }
});

test("uncaught page error is detected", async () => {
  const launched = await launchPage(`${server.url}/page-error.html`);
  try {
    expect(launched.pageErrors.length).toBe(1);
    expect(launched.pageErrors[0]).toContain("page boom");
  } finally {
    await launched.close();
  }
});

test("viewport option sets the page size", async () => {
  const launched = await launchPage(`${server.url}/clean.html`, {
    viewport: { width: 800, height: 600 },
  });
  try {
    expect(launched.page.viewportSize()).toEqual({ width: 800, height: 600 });
  } finally {
    await launched.close();
  }
});
