import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import type { PolyHavenFiles } from "../src/adapters/polyhaven-api.js";
import { createPolyHavenAdapter, type AssetRequest } from "../src/index.js";
import {
  bytesRoute,
  filesDarkWood,
  jsonRoute,
  md5,
  mockFetch,
  pngBytes,
  restamp,
  searchShelf,
  section,
  shelfModelSetup,
  withTempDir,
} from "./polyhaven-helper.js";

describe("cache", () => {
  test("second fetch serves binaries from cache without refetching", async () => {
    await withTempDir(async (dir) => {
      const cacheDir = join(dir, "cache");
      const { files, payloads } = shelfModelSetup();
      const binaryCalls: string[] = [];
      const routes = [
        jsonRoute((url: string) => url.includes("/search"), searchShelf),
        jsonRoute((url: string) => url.includes("/files/"), files),
        bytesRoute(
          (url: string) => payloads.has(url),
          (url: string) => {
            binaryCalls.push(url);
            return payloads.get(url) ?? Buffer.alloc(0);
          },
        ),
      ];
      const outDir = join(dir, "out");
      const req: AssetRequest = {
        capability: "model3d.fetch",
        prompt: "wooden shelf",
        outputFormat: "gltf",
        outputDir: outDir,
      };
      const first = await createPolyHavenAdapter({
        fetchImpl: mockFetch(routes, [], []),
        cacheDir,
      }).execute(req);
      expect(first.ok).toBe(true);
      expect(binaryCalls).toHaveLength(5);
      if (!first.ok) {
        return;
      }
      expect(first.metadata["cached"]).toBe(false);
      binaryCalls.length = 0;
      const second = await createPolyHavenAdapter({
        fetchImpl: mockFetch(routes, [], []),
        cacheDir,
      }).execute({ ...req, outputDir: join(dir, "out2") });
      expect(second.ok).toBe(true);
      if (!second.ok) {
        return;
      }
      expect(binaryCalls).toHaveLength(0);
      expect(second.metadata["cached"]).toBe(true);
    });
  });
});

describe("download guards", () => {
  async function textureAdapter(
    dir: string,
    mutate: (files: PolyHavenFiles) => PolyHavenFiles,
    status = 200,
  ): Promise<{ adapter: ReturnType<typeof createPolyHavenAdapter>; png: Buffer; url: string }> {
    const png = await pngBytes();
    const ref = section(filesDarkWood, "Diffuse")["1k"]["png"];
    const files = mutate(restamp(filesDarkWood, new Map([[ref.url, png]])));
    const adapter = createPolyHavenAdapter({
      fetchImpl: mockFetch(
        [
          jsonRoute((url) => url.includes("/files/"), files),
          bytesRoute(
            (url) => url === ref.url,
            () => png,
            status,
          ),
        ],
        [],
        [],
      ),
      cacheDir: join(dir, "cache"),
    });
    return { adapter, png, url: ref.url };
  }

  test("failed download returns download-failed, never throws", async () => {
    await withTempDir(async (dir) => {
      const { adapter } = await textureAdapter(dir, (files) => files, 500);
      const result = await adapter.execute({
        capability: "texture.fetch",
        params: { slug: "dark_wood" },
        outputFormat: "png",
        outputDir: join(dir, "out"),
      });
      expect(result.ok).toBe(false);
      if (result.ok) {
        return;
      }
      expect(result.errors[0]).toMatchObject({ code: "download-failed" });
    });
  });

  test("short download returns size-mismatch", async () => {
    await withTempDir(async (dir) => {
      const { adapter } = await textureAdapter(dir, (files) => {
        section(files, "Diffuse")["1k"]["png"].size += 5;
        return files;
      });
      const result = await adapter.execute({
        capability: "texture.fetch",
        params: { slug: "dark_wood" },
        outputFormat: "png",
        outputDir: join(dir, "out"),
      });
      expect(result.ok).toBe(false);
      if (result.ok) {
        return;
      }
      expect(result.errors[0]).toMatchObject({ code: "size-mismatch" });
    });
  });

  test("corrupt download returns checksum-mismatch", async () => {
    await withTempDir(async (dir) => {
      const { adapter } = await textureAdapter(dir, (files) => {
        section(files, "Diffuse")["1k"]["png"].md5 = "0".repeat(32);
        return files;
      });
      const result = await adapter.execute({
        capability: "texture.fetch",
        params: { slug: "dark_wood" },
        outputFormat: "png",
        outputDir: join(dir, "out"),
      });
      expect(result.ok).toBe(false);
      if (result.ok) {
        return;
      }
      expect(result.errors[0]).toMatchObject({ code: "checksum-mismatch" });
    });
  });

  test("maxBytes refuses large files before downloading", async () => {
    await withTempDir(async (dir) => {
      const binaryCalls: string[] = [];
      const png = await pngBytes();
      const ref = section(filesDarkWood, "Diffuse")["1k"]["png"];
      const files = restamp(filesDarkWood, new Map([[ref.url, png]]));
      const adapter = createPolyHavenAdapter({
        fetchImpl: mockFetch(
          [
            jsonRoute((url) => url.includes("/files/"), files),
            bytesRoute(
              (url) => url === ref.url,
              (url) => {
                binaryCalls.push(url);
                return png;
              },
            ),
          ],
          [],
          [],
        ),
        cacheDir: join(dir, "cache"),
      });
      const result = await adapter.execute({
        capability: "texture.fetch",
        params: { slug: "dark_wood", maxBytes: 10 },
        outputFormat: "png",
        outputDir: join(dir, "out"),
      });
      expect(result.ok).toBe(false);
      if (result.ok) {
        return;
      }
      expect(result.errors[0]).toMatchObject({ code: "file-too-large" });
      expect(binaryCalls).toHaveLength(0);
    });
  });

  test("path traversal in the file listing is refused", async () => {
    await withTempDir(async (dir) => {
      const gltfBytes = Buffer.from(JSON.stringify({ asset: { version: "2.0" } }));
      const evilFiles = {
        gltf: {
          "1k": {
            gltf: {
              url: "https://dl.polyhaven.org/evil.gltf",
              md5: md5(gltfBytes),
              size: gltfBytes.length,
              include: {
                "../escape.bin": { url: "https://dl.polyhaven.org/escape.bin", md5: "a".repeat(32), size: 4 },
              },
            },
          },
        },
      } as unknown as PolyHavenFiles;
      const adapter = createPolyHavenAdapter({
        fetchImpl: mockFetch(
          [
            jsonRoute((url) => url.includes("/files/"), evilFiles),
            bytesRoute(() => true, () => gltfBytes),
          ],
          [],
          [],
        ),
        cacheDir: join(dir, "cache"),
      });
      const result = await adapter.execute({
        capability: "model3d.fetch",
        params: { slug: "evil" },
        outputFormat: "gltf",
        outputDir: join(dir, "out"),
      });
      expect(result.ok).toBe(false);
      if (result.ok) {
        return;
      }
      expect(result.errors[0]).toMatchObject({ code: "unsafe-path" });
      expect(existsSync(join(dir, "escape.bin"))).toBe(false);
    });
  });
});

describe("request errors", () => {
  test("unknown capability, missing prompt and bad maxBytes explain themselves", async () => {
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
      const outDir = join(dir, "out");
      const badCapability = await adapter.execute({
        capability: "audio.fetch",
        prompt: "x",
        outputFormat: "wav",
        outputDir: outDir,
      });
      expect(badCapability.ok).toBe(false);
      if (badCapability.ok) {
        return;
      }
      expect(badCapability.errors[0]).toMatchObject({ code: "unsupported-capability" });
      const missingPrompt = await adapter.execute({
        capability: "model3d.fetch",
        outputFormat: "gltf",
        outputDir: outDir,
      });
      expect(missingPrompt.ok).toBe(false);
      if (missingPrompt.ok) {
        return;
      }
      expect(missingPrompt.errors[0]).toMatchObject({ code: "missing-prompt" });
      const badMaxBytes = await adapter.execute({
        capability: "model3d.fetch",
        params: { slug: "Shelf_01", maxBytes: -1 },
        outputFormat: "gltf",
        outputDir: outDir,
      });
      expect(badMaxBytes.ok).toBe(false);
      if (badMaxBytes.ok) {
        return;
      }
      expect(badMaxBytes.errors[0]).toMatchObject({ code: "invalid-params" });
    });
  });
});
