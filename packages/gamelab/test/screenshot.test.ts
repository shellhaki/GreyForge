import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "bun:test";

import { isBlank, launchPage, screenshot, serveDir, type ServedDir } from "../src/index.js";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

let server: ServedDir;

beforeAll(() => {
  server = serveDir(fixturesDir);
});

afterAll(() => {
  server.close();
});

function withTempDir(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "greyforge-shots-"));
  return body(dir).finally(() => {
    rmSync(dir, { recursive: true, force: true });
  });
}

test("screenshot saves a file and returns its path", async () => {
  await withTempDir(async (dir) => {
    const launched = await launchPage(`${server.url}/drawn.html`);
    try {
      const path = await screenshot(launched.page, "shot", dir);
      expect(basename(path)).toBe("shot.png");
      expect(statSync(path).size).toBeGreaterThan(0);
    } finally {
      await launched.close();
    }
  });
});

test("screenshot sanitizes unsafe names", async () => {
  await withTempDir(async (dir) => {
    const launched = await launchPage(`${server.url}/drawn.html`);
    try {
      const path = await screenshot(launched.page, "a/b", dir);
      expect(basename(path)).toBe("a_b.png");
      expect(statSync(path).size).toBeGreaterThan(0);
    } finally {
      await launched.close();
    }
  });
});

test("isBlank is true for a blank page", async () => {
  await withTempDir(async (dir) => {
    const launched = await launchPage(`${server.url}/blank.html`);
    try {
      const path = await screenshot(launched.page, "blank", dir);
      expect(await isBlank(path)).toBe(true);
    } finally {
      await launched.close();
    }
  });
});

test("isBlank is false for a drawn page", async () => {
  await withTempDir(async (dir) => {
    const launched = await launchPage(`${server.url}/drawn.html`);
    try {
      const path = await screenshot(launched.page, "drawn", dir);
      expect(await isBlank(path)).toBe(false);
    } finally {
      await launched.close();
    }
  });
});

test("isBlank is true for a solid-colour page", async () => {
  await withTempDir(async (dir) => {
    const launched = await launchPage(`${server.url}/solid.html`);
    try {
      const path = await screenshot(launched.page, "solid", dir);
      expect(await isBlank(path)).toBe(true);
    } finally {
      await launched.close();
    }
  });
});

test("isBlank rejects non-PNG input", async () => {
  await withTempDir(async (dir) => {
    const badPath = join(dir, "bad.png");
    writeFileSync(badPath, "not a png");
    await expect(isBlank(badPath)).rejects.toThrow("Not a PNG file");
  });
});
