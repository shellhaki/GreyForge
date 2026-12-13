import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { createPolyHavenAdapter } from "../src/index.js";
import {
  bytesRoute,
  filesDarkWood,
  filesStudio,
  jpegBytes,
  jsonRoute,
  mockFetch,
  pngBytes,
  restamp,
  section,
  withTempDir,
} from "./polyhaven-helper.js";

describe("texture.fetch", () => {
  test("downloads the diffuse PNG, which passes the image validator", async () => {
    await withTempDir(async (dir) => {
      const png = await pngBytes();
      const ref = section(filesDarkWood, "Diffuse")["1k"]["png"];
      const files = restamp(filesDarkWood, new Map([[ref.url, png]]));
      const adapter = createPolyHavenAdapter({
        fetchImpl: mockFetch(
          [
            jsonRoute((url) => url.includes("/files/"), files),
            bytesRoute((url) => url === ref.url, () => png),
          ],
          [],
          [],
        ),
        cacheDir: join(dir, "cache"),
      });
      const result = await adapter.execute({
        capability: "texture.fetch",
        params: { slug: "dark_wood" },
        outputFormat: "png",
        outputDir: join(dir, "out"),
      });
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(result.files).toHaveLength(1);
      expect(result.files[0].format).toBe("png");
      expect(result.files[0].path).toContain("diff");
      const validation = result.metadata["validation"] as Record<string, unknown>;
      expect(validation["kind"]).toBe("image");
      expect(validation["stats"]).toMatchObject({ width: 64, height: 64 });
    });
  });

  test("JPEG fails validation loudly with the validator code", async () => {
    await withTempDir(async (dir) => {
      const jpg = await jpegBytes();
      const ref = section(filesDarkWood, "Diffuse")["1k"]["jpg"];
      const files = restamp(filesDarkWood, new Map([[ref.url, jpg]]));
      const adapter = createPolyHavenAdapter({
        fetchImpl: mockFetch(
          [
            jsonRoute((url) => url.includes("/files/"), files),
            bytesRoute((url) => url === ref.url, () => jpg),
          ],
          [],
          [],
        ),
        cacheDir: join(dir, "cache"),
      });
      const result = await adapter.execute({
        capability: "texture.fetch",
        params: { slug: "dark_wood" },
        outputFormat: "jpg",
        outputDir: join(dir, "out"),
      });
      expect(result.ok).toBe(false);
      if (result.ok) {
        return;
      }
      expect(result.errors[0]).toMatchObject({ code: "validation-failed" });
      expect(result.errors[0].message).toContain("unsupported-format");
      expect(result.errors[0].fix ?? "").not.toBe("");
    });
  });

  test("unknown map and resolution return actionable errors", async () => {
    await withTempDir(async (dir) => {
      const png = await pngBytes();
      const ref = section(filesDarkWood, "Diffuse")["1k"]["png"];
      const files = restamp(filesDarkWood, new Map([[ref.url, png]]));
      const adapter = createPolyHavenAdapter({
        fetchImpl: mockFetch(
          [
            jsonRoute((url) => url.includes("/files/"), files),
            bytesRoute((url) => url === ref.url, () => png),
          ],
          [],
          [],
        ),
        cacheDir: join(dir, "cache"),
      });
      const outDir = join(dir, "out");
      const badMap = await adapter.execute({
        capability: "texture.fetch",
        params: { slug: "dark_wood", map: "nope" },
        outputFormat: "png",
        outputDir: outDir,
      });
      expect(badMap.ok).toBe(false);
      if (badMap.ok) {
        return;
      }
      expect(badMap.errors[0]).toMatchObject({ code: "map-not-found" });
      const badRes = await adapter.execute({
        capability: "texture.fetch",
        params: { slug: "dark_wood", resolution: "16k" },
        outputFormat: "png",
        outputDir: outDir,
      });
      expect(badRes.ok).toBe(false);
      if (badRes.ok) {
        return;
      }
      expect(badRes.errors[0]).toMatchObject({ code: "unknown-resolution" });
    });
  });
});

describe("hdri.fetch", () => {
  test("downloads an HDR file with verified magic bytes", async () => {
    await withTempDir(async (dir) => {
      const payload = Buffer.concat([Buffer.from("#?RADIANCE\n", "ascii"), Buffer.alloc(100, 1)]);
      const ref = section(filesStudio, "hdri")["1k"]["hdr"];
      const files = restamp(filesStudio, new Map([[ref.url, payload]]));
      const adapter = createPolyHavenAdapter({
        fetchImpl: mockFetch(
          [
            jsonRoute((url) => url.includes("/files/"), files),
            bytesRoute((url) => url === ref.url, () => payload),
          ],
          [],
          [],
        ),
        cacheDir: join(dir, "cache"),
      });
      const result = await adapter.execute({
        capability: "hdri.fetch",
        params: { slug: "brown_photostudio_03" },
        outputFormat: "hdr",
        outputDir: join(dir, "out"),
      });
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(result.files[0].format).toBe("hdr");
      expect(result.metadata["validation"]).toMatchObject({ kind: "hdri-magic", format: "hdr" });
    });
  });

  test("bad magic bytes fail validation", async () => {
    await withTempDir(async (dir) => {
      const payload = Buffer.alloc(111, 2);
      const ref = section(filesStudio, "hdri")["1k"]["hdr"];
      const files = restamp(filesStudio, new Map([[ref.url, payload]]));
      const adapter = createPolyHavenAdapter({
        fetchImpl: mockFetch(
          [
            jsonRoute((url) => url.includes("/files/"), files),
            bytesRoute((url) => url === ref.url, () => payload),
          ],
          [],
          [],
        ),
        cacheDir: join(dir, "cache"),
      });
      const result = await adapter.execute({
        capability: "hdri.fetch",
        params: { slug: "brown_photostudio_03" },
        outputFormat: "hdr",
        outputDir: join(dir, "out"),
      });
      expect(result.ok).toBe(false);
      if (result.ok) {
        return;
      }
      expect(result.errors[0]).toMatchObject({ code: "validation-failed" });
      expect(result.errors[0].fix ?? "").not.toBe("");
    });
  });
});
