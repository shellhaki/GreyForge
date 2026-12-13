import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, test } from "bun:test";
import sharp from "sharp";

import { AssetRegistry, optimiseImage, validateImage } from "../src/index.js";

function withTempDir(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "greyforge-opt-"));
  return body(dir).finally(() => {
    rmSync(dir, { recursive: true, force: true });
  });
}

async function makePng(dir: string, name: string, width: number, height: number): Promise<string> {
  const path = join(dir, name);
  await sharp({
    create: { width, height, channels: 4, background: { r: 200, g: 50, b: 50, alpha: 1 } },
  })
    .png()
    .toFile(path);
  return path;
}

describe("optimiseImage", () => {
  test("big PNG becomes a smaller WebP", async () => {
    await withTempDir(async (dir) => {
      const input = await makePng(dir, "big.png", 256, 128);
      const outDir = join(dir, "out");
      const result = await optimiseImage(input, { format: "webp", outDir });
      expect(result.format).toBe("webp");
      expect(result.width).toBe(256);
      expect(result.height).toBe(128);
      expect(basename(result.outputPath)).toBe("big.webp");
      expect(existsSync(result.outputPath)).toBe(true);
      expect(result.bytesAfter).toBeLessThan(result.bytesBefore);
      const check = await validateImage(result.outputPath);
      expect(check.passed).toBe(true);
      expect(check.stats).toMatchObject({ format: "webp", width: 256, height: 128 });
    });
  });

  test("resizes down to maxSize keeping aspect and format", async () => {
    await withTempDir(async (dir) => {
      const input = await makePng(dir, "big.png", 256, 128);
      const outDir = join(dir, "out");
      const result = await optimiseImage(input, { maxSize: 64, outDir });
      expect(result.format).toBe("png");
      expect(result.width).toBe(64);
      expect(result.height).toBe(32);
      expect(basename(result.outputPath)).toBe("big.png");
    });
  });

  test("never upscales small images", async () => {
    await withTempDir(async (dir) => {
      const input = await makePng(dir, "small.png", 32, 16);
      const result = await optimiseImage(input, { maxSize: 128, outDir: join(dir, "out") });
      expect(result.width).toBe(32);
      expect(result.height).toBe(16);
    });
  });

  test("estimates spritesheet packing when frameSize is given", async () => {
    await withTempDir(async (dir) => {
      const input = await makePng(dir, "sheet.png", 96, 64);
      const result = await optimiseImage(input, {
        frameSize: [32, 32],
        outDir: join(dir, "out"),
      });
      expect(result.framesPerRow).toBe(3);
      expect(result.rows).toBe(2);
    });
  });

  test("optimisation is recorded in the registry", async () => {
    await withTempDir(async (dir) => {
      const rawDir = join(dir, "assets", "raw");
      mkdirSync(rawDir, { recursive: true });
      const input = await makePng(rawDir, "hero.png", 128, 128);
      const registry = new AssetRegistry(dir);
      registry.add({
        id: "hero",
        path: join("assets", "raw", "hero.png"),
        type: "sprite",
        sourceTool: "test",
        generation: {},
        inputs: [],
        licence: { name: "CC0", attributionRequired: false, commercialUse: "yes" },
        stats: {},
        validation: { status: "unvalidated" },
        optimisation: { status: "none" },
        engineCompat: ["phaser"],
      });
      const result = await optimiseImage(input, {
        maxSize: 64,
        format: "webp",
        outDir: join(dir, "assets", "optimised"),
        registry,
        assetId: "hero",
      });
      expect(result.recorded).toBe(true);
      expect(existsSync(result.outputPath)).toBe(true);
      const record = registry.get("hero");
      expect(record?.optimisation.status).toBe("optimised");
      expect(record?.optimisation.notes).toContain("128x128");
      expect(record?.optimisation.notes).toContain("64x64");
      expect(new AssetRegistry(dir).get("hero")?.optimisation.status).toBe("optimised");
    });
  });

  test("works without a registry and reports recorded false", async () => {
    await withTempDir(async (dir) => {
      const input = await makePng(dir, "plain.png", 64, 64);
      const result = await optimiseImage(input, { outDir: join(dir, "out") });
      expect(result.recorded).toBe(false);
      expect(existsSync(result.outputPath)).toBe(true);
    });
  });

  test("unknown asset id throws an actionable error", async () => {
    await withTempDir(async (dir) => {
      const input = await makePng(dir, "plain.png", 64, 64);
      const registry = new AssetRegistry(dir);
      await expect(optimiseImage(input, { outDir: join(dir, "out"), registry, assetId: "ghost" })).rejects.toThrow(
        'no asset "ghost"',
      );
    });
  });

  test("missing input throws an actionable error", async () => {
    await withTempDir(async (dir) => {
      await expect(optimiseImage(join(dir, "missing.png"), { outDir: join(dir, "out") })).rejects.toThrow(
        "file not found",
      );
    });
  });

  test("corrupt input throws an actionable error", async () => {
    await withTempDir(async (dir) => {
      const path = join(dir, "bad.png");
      writeFileSync(path, "not image data");
      await expect(optimiseImage(path, { outDir: join(dir, "out") })).rejects.toThrow("decode failed");
    });
  });

  test("invalid options throw programmer errors", async () => {
    await withTempDir(async (dir) => {
      const input = await makePng(dir, "ok.png", 64, 64);
      const outDir = join(dir, "out");
      await expect(optimiseImage(input, { maxSize: 0, outDir })).rejects.toThrow("maxSize");
      await expect(optimiseImage(input, { frameSize: [0, 16], outDir })).rejects.toThrow("frameSize");
    });
  });
});
