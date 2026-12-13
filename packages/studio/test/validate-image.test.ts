import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import sharp from "sharp";

import { validateImage } from "../src/index.js";

interface ImageOptions {
  width: number;
  height: number;
  alpha: boolean;
  format?: "png" | "webp" | "jpeg";
}

async function makeImage(dir: string, name: string, options: ImageOptions): Promise<string> {
  const path = join(dir, name);
  const pipeline = sharp({
    create: {
      width: options.width,
      height: options.height,
      channels: options.alpha ? 4 : 3,
      background: options.alpha ? { r: 255, g: 0, b: 0, alpha: 0.5 } : "#00ff00",
    },
  });
  const format = options.format ?? "png";
  if (format === "webp") {
    await pipeline.webp().toFile(path);
  } else if (format === "jpeg") {
    await pipeline.jpeg().toFile(path);
  } else {
    await pipeline.png().toFile(path);
  }
  return path;
}

function withTempDir(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "greyforge-img-"));
  return body(dir).finally(() => {
    rmSync(dir, { recursive: true, force: true });
  });
}

describe("validateImage", () => {
  test("valid PNG passes with stats", async () => {
    await withTempDir(async (dir) => {
      const path = await makeImage(dir, "ok.png", { width: 64, height: 64, alpha: true });
      const report = await validateImage(path);
      expect(report.passed).toBe(true);
      expect(report.issues).toEqual([]);
      expect(report.stats).toMatchObject({ format: "png", width: 64, height: 64, hasAlpha: true });
      expect(report.stats.fileBytes as number).toBeGreaterThan(0);
    });
  });

  test("valid WebP passes", async () => {
    await withTempDir(async (dir) => {
      const path = await makeImage(dir, "ok.webp", { width: 64, height: 64, alpha: false, format: "webp" });
      const report = await validateImage(path);
      expect(report.passed).toBe(true);
      expect(report.stats).toMatchObject({ format: "webp" });
    });
  });

  test("missing file reports unreadable with a fix", async () => {
    await withTempDir(async (dir) => {
      const report = await validateImage(join(dir, "missing.png"));
      expect(report.passed).toBe(false);
      expect(report.issues[0]?.code).toBe("unreadable");
      expect(report.issues[0]?.fix.length).toBeGreaterThan(0);
    });
  });

  test("corrupt file reports unreadable with a fix", async () => {
    await withTempDir(async (dir) => {
      const path = join(dir, "bad.png");
      writeFileSync(path, "this is not image data, just plain text bytes");
      const report = await validateImage(path);
      expect(report.passed).toBe(false);
      expect(report.issues[0]?.code).toBe("unreadable");
      expect(report.issues[0]?.fix.length).toBeGreaterThan(0);
    });
  });

  test("non-PNG/WebP format reports unsupported-format", async () => {
    await withTempDir(async (dir) => {
      const path = await makeImage(dir, "pic.jpg", { width: 32, height: 32, alpha: false, format: "jpeg" });
      const report = await validateImage(path);
      expect(report.passed).toBe(false);
      expect(report.issues[0]?.code).toBe("unsupported-format");
      expect(report.issues[0]?.fix.length).toBeGreaterThan(0);
    });
  });

  test("formats rule narrows allowed formats", async () => {
    await withTempDir(async (dir) => {
      const path = await makeImage(dir, "ok.webp", { width: 32, height: 32, alpha: false, format: "webp" });
      const report = await validateImage(path, { formats: ["png"] });
      expect(report.passed).toBe(false);
      expect(report.issues[0]?.code).toBe("format-not-allowed");
      expect(report.issues[0]?.fix).toContain("png");
    });
  });

  test("oversized image reports too-large with an optimise fix", async () => {
    await withTempDir(async (dir) => {
      const path = await makeImage(dir, "big.png", { width: 100, height: 50, alpha: true });
      const report = await validateImage(path, { maxTextureSize: 64 });
      expect(report.passed).toBe(false);
      expect(report.issues[0]?.code).toBe("too-large");
      expect(report.issues[0]?.message).toContain("100x50");
      expect(report.issues[0]?.fix).toContain("greyforge assets optimise");
    });
  });

  test("image within budget passes the size check", async () => {
    await withTempDir(async (dir) => {
      const path = await makeImage(dir, "ok.png", { width: 100, height: 50, alpha: true });
      const report = await validateImage(path, { maxTextureSize: 128 });
      expect(report.passed).toBe(true);
    });
  });

  test("missing alpha reports missing-transparency when required", async () => {
    await withTempDir(async (dir) => {
      const path = await makeImage(dir, "rgb.png", { width: 32, height: 32, alpha: false });
      const report = await validateImage(path, { requireTransparency: true });
      expect(report.passed).toBe(false);
      expect(report.issues[0]?.code).toBe("missing-transparency");
      expect(report.issues[0]?.fix.length).toBeGreaterThan(0);
    });
  });

  test("alpha image passes the transparency check", async () => {
    await withTempDir(async (dir) => {
      const path = await makeImage(dir, "rgba.png", { width: 32, height: 32, alpha: true });
      const report = await validateImage(path, { requireTransparency: true });
      expect(report.passed).toBe(true);
    });
  });

  test("frame size must divide the image evenly", async () => {
    await withTempDir(async (dir) => {
      const bad = await makeImage(dir, "bad.png", { width: 100, height: 100, alpha: true });
      const badReport = await validateImage(bad, { frameSize: [30, 30] });
      expect(badReport.passed).toBe(false);
      expect(badReport.issues[0]?.code).toBe("bad-frame-division");
      expect(badReport.issues[0]?.fix.length).toBeGreaterThan(0);
      const good = await makeImage(dir, "good.png", { width: 96, height: 64, alpha: true });
      const goodReport = await validateImage(good, { frameSize: [32, 32] });
      expect(goodReport.passed).toBe(true);
    });
  });

  test("power-of-two warning fires only when enabled and never fails", async () => {
    await withTempDir(async (dir) => {
      const path = await makeImage(dir, "odd.png", { width: 100, height: 50, alpha: true });
      const silent = await validateImage(path);
      expect(silent.issues).toEqual([]);
      const warned = await validateImage(path, { warnPowerOfTwo: true });
      expect(warned.passed).toBe(true);
      expect(warned.issues[0]?.severity).toBe("warning");
      expect(warned.issues[0]?.code).toBe("non-power-of-two");
      const pot = await makeImage(dir, "pot.png", { width: 64, height: 128, alpha: true });
      const clean = await validateImage(pot, { warnPowerOfTwo: true });
      expect(clean.issues).toEqual([]);
    });
  });

  test("invalid rules throw programmer errors", async () => {
    await withTempDir(async (dir) => {
      const path = await makeImage(dir, "ok.png", { width: 32, height: 32, alpha: true });
      await expect(validateImage(path, { maxTextureSize: 0 })).rejects.toThrow("maxTextureSize");
      await expect(validateImage(path, { frameSize: [0, 32] })).rejects.toThrow("frameSize");
    });
  });
});
