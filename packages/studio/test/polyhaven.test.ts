import { existsSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, test } from "bun:test";

import { createPolyHavenAdapter, ToolDescriptorSchema } from "../src/index.js";
import {
  bytesRoute,
  jsonRoute,
  mockFetch,
  searchShelf,
  shelfModelSetup,
  withTempDir,
} from "./polyhaven-helper.js";

describe("descriptor", () => {
  test("matches the tool schema and is marked verified", () => {
    const adapter = createPolyHavenAdapter({ fetchImpl: mockFetch([], [], []) });
    expect(ToolDescriptorSchema.safeParse(adapter.descriptor).success).toBe(true);
    expect(adapter.descriptor.verification).toBe("verified");
    expect(adapter.descriptor.capabilities).toEqual(["model3d.fetch", "texture.fetch", "hdri.fetch"]);
    expect(adapter.descriptor.requirements).toMatchObject({ network: true, apiKey: false, gpu: false });
  });
});

describe("healthCheck", () => {
  test("reports ok and sends a GreyForge User-Agent", async () => {
    const headers: unknown[] = [];
    const adapter = createPolyHavenAdapter({
      fetchImpl: mockFetch([jsonRoute(() => true, "Welcome")], [], headers),
    });
    const health = await adapter.healthCheck();
    expect(health).toMatchObject({ status: "ok" });
    const sent = (headers[0] ?? {}) as Record<string, string>;
    expect(sent["User-Agent"] ?? "").toContain("GreyForge");
  });

  test("returns unavailable instead of throwing", async () => {
    const failing = (async (): Promise<Response> => {
      throw new Error("no network");
    }) as unknown as typeof fetch;
    const adapter = createPolyHavenAdapter({ fetchImpl: failing });
    const health = await adapter.healthCheck();
    expect(health.status).toBe("unavailable");
    expect(health.fix ?? "").toContain("network");
  });
});

describe("model3d.fetch", () => {
  test("searches by prompt and downloads the gltf bundle", async () => {
    await withTempDir(async (dir) => {
      const { files, payloads } = shelfModelSetup();
      const calls: string[] = [];
      const adapter = createPolyHavenAdapter({
        fetchImpl: mockFetch(
          [
            jsonRoute((url) => url.includes("/search"), searchShelf),
            jsonRoute((url) => url.includes("/files/"), files),
            bytesRoute(
              (url) => payloads.has(url),
              (url) => payloads.get(url) ?? Buffer.alloc(0),
            ),
          ],
          calls,
          [],
        ),
        cacheDir: join(dir, "cache"),
      });
      const outDir = join(dir, "out");
      const result = await adapter.execute({
        capability: "model3d.fetch",
        prompt: "wooden shelf",
        outputFormat: "gltf",
        outputDir: outDir,
      });
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(result.files).toHaveLength(5);
      for (const file of result.files) {
        expect(file.path.startsWith(outDir + sep)).toBe(true);
        expect(existsSync(file.path)).toBe(true);
      }
      expect(result.files[0].path.endsWith("Shelf_01_1k.gltf")).toBe(true);
      expect(result.metadata["slug"]).toBe("Shelf_01");
      expect(result.metadata["sourceUrl"]).toBe("https://polyhaven.com/a/Shelf_01");
      expect(result.metadata["licence"]).toMatchObject({ name: "CC0-1.0", commercialUse: "yes" });
      expect(result.metadata["cached"]).toBe(false);
      expect(result.metadata["validation"]).toMatchObject({ kind: "model-bundle", refsResolved: 4 });
      expect(calls.some((url) => url.includes("/search"))).toBe(true);
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
    });
  });

  test("params.slug skips the search call", async () => {
    await withTempDir(async (dir) => {
      const { files, payloads } = shelfModelSetup();
      const calls: string[] = [];
      const adapter = createPolyHavenAdapter({
        fetchImpl: mockFetch(
          [
            jsonRoute((url) => url.includes("/files/"), files),
            bytesRoute(
              (url) => payloads.has(url),
              (url) => payloads.get(url) ?? Buffer.alloc(0),
            ),
          ],
          calls,
          [],
        ),
        cacheDir: join(dir, "cache"),
      });
      const result = await adapter.execute({
        capability: "model3d.fetch",
        params: { slug: "Shelf_01" },
        outputFormat: "gltf",
        outputDir: join(dir, "out"),
      });
      expect(result.ok).toBe(true);
      expect(calls.some((url) => url.includes("/search"))).toBe(false);
      expect(calls.some((url) => url.includes("/files/Shelf_01"))).toBe(true);
    });
  });

  test("rejects glb with a fix pointing at gltf", async () => {
    await withTempDir(async (dir) => {
      const { files, payloads } = shelfModelSetup();
      const adapter = createPolyHavenAdapter({
        fetchImpl: mockFetch(
          [
            jsonRoute((url) => url.includes("/files/"), files),
            bytesRoute(
              (url) => payloads.has(url),
              (url) => payloads.get(url) ?? Buffer.alloc(0),
            ),
          ],
          [],
          [],
        ),
        cacheDir: join(dir, "cache"),
      });
      const result = await adapter.execute({
        capability: "model3d.fetch",
        params: { slug: "Shelf_01" },
        outputFormat: "glb",
        outputDir: join(dir, "out"),
      });
      expect(result.ok).toBe(false);
      if (result.ok) {
        return;
      }
      expect(result.errors[0]).toMatchObject({ code: "unsupported-format" });
      expect(result.errors[0].fix ?? "").toContain("gltf");
    });
  });

  test("unknown slug returns asset-not-found", async () => {
    await withTempDir(async (dir) => {
      const adapter = createPolyHavenAdapter({
        fetchImpl: mockFetch([jsonRoute((url) => url.includes("/files/"), "No asset", 404)], [], []),
        cacheDir: join(dir, "cache"),
      });
      const result = await adapter.execute({
        capability: "model3d.fetch",
        params: { slug: "ghost" },
        outputFormat: "gltf",
        outputDir: join(dir, "out"),
      });
      expect(result.ok).toBe(false);
      if (result.ok) {
        return;
      }
      expect(result.errors[0]).toMatchObject({ code: "asset-not-found" });
      expect(result.errors[0].fix ?? "").not.toBe("");
    });
  });

  test("empty search results return asset-not-found", async () => {
    await withTempDir(async (dir) => {
      const adapter = createPolyHavenAdapter({
        fetchImpl: mockFetch([jsonRoute((url) => url.includes("/search"), { results: [] })], [], []),
        cacheDir: join(dir, "cache"),
      });
      const result = await adapter.execute({
        capability: "model3d.fetch",
        prompt: "zzz nothing matches this",
        outputFormat: "gltf",
        outputDir: join(dir, "out"),
      });
      expect(result.ok).toBe(false);
      if (result.ok) {
        return;
      }
      expect(result.errors[0]).toMatchObject({ code: "asset-not-found" });
    });
  });
});

