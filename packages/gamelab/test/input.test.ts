import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "bun:test";

import { click, launchPage, press, serveDir, type ServedDir } from "../src/index.js";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

let server: ServedDir;

beforeAll(() => {
  server = serveDir(fixturesDir);
});

afterAll(() => {
  server.close();
});

async function lastText(page: { textContent: (selector: string) => Promise<string | null> }): Promise<string | null> {
  return page.textContent("#last");
}

test("key press reaches the page with the physical code", async () => {
  const launched = await launchPage(`${server.url}/keys.html`);
  try {
    await click(launched.page, 5, 5);
    await press(launched.page, "d");
    expect(await lastText(launched.page)).toBe("KeyD");
  } finally {
    await launched.close();
  }
});

test("uppercase key press produces the same physical code", async () => {
  const launched = await launchPage(`${server.url}/keys.html`);
  try {
    await click(launched.page, 5, 5);
    await press(launched.page, "D");
    expect(await lastText(launched.page)).toBe("KeyD");
  } finally {
    await launched.close();
  }
});

test("press with holdMs holds the key down", async () => {
  const launched = await launchPage(`${server.url}/keys.html`);
  try {
    await click(launched.page, 5, 5);
    await press(launched.page, "a", 300);
    expect(await lastText(launched.page)).toBe("KeyA");
  } finally {
    await launched.close();
  }
});

test("click reports coordinates", async () => {
  const launched = await launchPage(`${server.url}/keys.html`);
  try {
    await click(launched.page, 30, 40);
    expect(await lastText(launched.page)).toBe("click:30,40");
  } finally {
    await launched.close();
  }
});
