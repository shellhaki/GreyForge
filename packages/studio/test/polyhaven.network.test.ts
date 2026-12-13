import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { createPolyHavenAdapter } from "../src/index.js";
import { withTempDir } from "./polyhaven-helper.js";

// Live API test: only runs via `bun run test:network`. Skips cleanly offline.
const health = await createPolyHavenAdapter().healthCheck();
if (health.status !== "ok") {
  console.log(`skipping polyhaven.network.test.ts: ${health.detail}`);
}

describe.skipIf(health.status !== "ok")("polyhaven live API", () => {
  test(
    "texture.fetch downloads real PNG that passes validation",
    async () => {
      await withTempDir(async (dir) => {
        const adapter = createPolyHavenAdapter({ cacheDir: join(dir, "cache") });
        const result = await adapter.execute({
          capability: "texture.fetch",
          params: { slug: "dark_wood", resolution: "1k" },
          outputFormat: "png",
          outputDir: join(dir, "out"),
        });
        expect(result.ok).toBe(true);
        if (!result.ok) {
          return;
        }
        expect(existsSync(result.files[0].path)).toBe(true);
        const validation = result.metadata["validation"] as Record<string, unknown>;
        expect(validation["stats"]).toMatchObject({ width: 1024, height: 1024 });
        expect(result.metadata["licence"]).toMatchObject({ name: "CC0-1.0" });
      });
    },
    120000,
  );

  test(
    "model3d.fetch searches live and downloads a small bundle",
    async () => {
      await withTempDir(async (dir) => {
        const adapter = createPolyHavenAdapter({ cacheDir: join(dir, "cache") });
        const result = await adapter.execute({
          capability: "model3d.fetch",
          prompt: "Shelf_01",
          params: { maxBytes: 8 * 1024 * 1024 },
          outputFormat: "gltf",
          outputDir: join(dir, "out"),
        });
        expect(result.ok).toBe(true);
        if (!result.ok) {
          return;
        }
        expect(result.metadata["slug"]).toBe("Shelf_01");
        expect(result.metadata["sourceUrl"]).toBe("https://polyhaven.com/a/Shelf_01");
        expect(result.files.length).toBeGreaterThan(1);
        for (const file of result.files) {
          expect(existsSync(file.path)).toBe(true);
        }
      });
    },
    120000,
  );

  test(
    "hdri.fetch downloads a real HDR file",
    async () => {
      await withTempDir(async (dir) => {
        const adapter = createPolyHavenAdapter({ cacheDir: join(dir, "cache") });
        const result = await adapter.execute({
          capability: "hdri.fetch",
          params: { slug: "brown_photostudio_03", resolution: "1k" },
          outputFormat: "hdr",
          outputDir: join(dir, "out"),
        });
        expect(result.ok).toBe(true);
        if (!result.ok) {
          return;
        }
        expect(result.files[0].format).toBe("hdr");
        expect(existsSync(result.files[0].path)).toBe(true);
      });
    },
    120000,
  );

  test(
    "real JPEG fails validation with the validator code",
    async () => {
      await withTempDir(async (dir) => {
        const adapter = createPolyHavenAdapter({ cacheDir: join(dir, "cache") });
        const result = await adapter.execute({
          capability: "texture.fetch",
          params: { slug: "dark_wood", resolution: "1k" },
          outputFormat: "jpg",
          outputDir: join(dir, "out"),
        });
        expect(result.ok).toBe(false);
        if (result.ok) {
          return;
        }
        expect(result.errors[0]).toMatchObject({ code: "validation-failed" });
        expect(result.errors[0].message).toContain("unsupported-format");
      });
    },
    120000,
  );
});
