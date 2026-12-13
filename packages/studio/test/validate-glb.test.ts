import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { validateGlb } from "../src/index.js";
import { makeGlb } from "./glb-helper.js";

function withTempDir(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "greyforge-glb-"));
  return body(dir).finally(() => {
    rmSync(dir, { recursive: true, force: true });
  });
}

function mutateValid(dir: string, name: string, mutate: (bytes: Buffer) => void): Promise<string> {
  return makeGlb(dir, "valid.glb").then((validPath) => {
    const bytes = readFileSync(validPath);
    mutate(bytes);
    const path = join(dir, name);
    writeFileSync(path, bytes);
    return path;
  });
}

describe("validateGlb", () => {
  test("valid GLB passes with stats", async () => {
    await withTempDir(async (dir) => {
      const report = await validateGlb(await makeGlb(dir, "ok.glb"));
      expect(report.passed).toBe(true);
      expect(report.issues).toEqual([]);
      expect(report.stats).toMatchObject({
        format: "glb",
        version: 2,
        meshCount: 1,
        primitiveCount: 1,
        polyCount: 2,
        materialCount: 1,
        embeddedImageCount: 1,
        hasSkins: false,
        hasAnimations: false,
      });
      expect(report.stats.boundingBox).toEqual({ min: [0, 0, 0], max: [1, 1, 0], size: [1, 1, 0] });
    });
  });

  test("missing file reports unreadable", async () => {
    await withTempDir(async (dir) => {
      const report = await validateGlb(join(dir, "missing.glb"));
      expect(report.passed).toBe(false);
      expect(report.issues[0]?.code).toBe("unreadable");
      expect(report.issues[0]?.fix.length).toBeGreaterThan(0);
    });
  });

  test("truncated file reports truncated", async () => {
    await withTempDir(async (dir) => {
      const valid = await makeGlb(dir, "valid.glb");
      const path = join(dir, "cut.glb");
      writeFileSync(path, readFileSync(valid).subarray(0, 100));
      const report = await validateGlb(path);
      expect(report.passed).toBe(false);
      expect(report.issues[0]?.code).toBe("truncated");
      expect(report.issues[0]?.fix.length).toBeGreaterThan(0);
    });
  });

  test("bad magic is rejected", async () => {
    await withTempDir(async (dir) => {
      const path = await mutateValid(dir, "magic.glb", (bytes) => {
        bytes[0] = 0;
      });
      const report = await validateGlb(path);
      expect(report.issues[0]?.code).toBe("bad-magic");
    });
  });

  test("non-2 version is rejected", async () => {
    await withTempDir(async (dir) => {
      const path = await mutateValid(dir, "v1.glb", (bytes) => {
        bytes.writeUInt32LE(1, 4);
      });
      const report = await validateGlb(path);
      expect(report.issues[0]?.code).toBe("bad-version");
    });
  });

  test("corrupt JSON chunk reports bad-json", async () => {
    await withTempDir(async (dir) => {
      const path = await mutateValid(dir, "json.glb", (bytes) => {
        bytes.write("{nope", 20);
      });
      const report = await validateGlb(path);
      expect(report.issues[0]?.code).toBe("bad-json");
    });
  });

  test("first chunk of another type reports missing-json", async () => {
    await withTempDir(async (dir) => {
      const path = await mutateValid(dir, "nochunk.glb", (bytes) => {
        bytes.writeUInt32LE(0x004e4942, 16);
      });
      const report = await validateGlb(path);
      expect(report.issues[0]?.code).toBe("missing-json");
    });
  });

  test("over-budget polys report over-budget", async () => {
    await withTempDir(async (dir) => {
      const path = await makeGlb(dir, "big.glb", { quads: 50 });
      const over = await validateGlb(path, { maxPolys: 10 });
      expect(over.passed).toBe(false);
      expect(over.issues[0]?.code).toBe("over-budget");
      expect(over.stats.polyCount).toBe(100);
      expect(over.issues[0]?.fix.length).toBeGreaterThan(0);
      const under = await validateGlb(path, { maxPolys: 100 });
      expect(under.passed).toBe(true);
    });
  });

  test("textured mesh without UVs reports missing-uvs", async () => {
    await withTempDir(async (dir) => {
      const report = await validateGlb(await makeGlb(dir, "nouv.glb", { uvs: false }));
      expect(report.passed).toBe(false);
      expect(report.issues[0]?.code).toBe("missing-uvs");
      expect(report.issues[0]?.location).toBe("meshes.0.primitives.0");
    });
  });

  test("untextured mesh without UVs only warns", async () => {
    await withTempDir(async (dir) => {
      const report = await validateGlb(await makeGlb(dir, "plain.glb", { uvs: false, textured: false }));
      expect(report.passed).toBe(true);
      expect(report.issues[0]?.severity).toBe("warning");
      expect(report.issues[0]?.code).toBe("no-uvs");
    });
  });

  test("external texture URI is rejected", async () => {
    await withTempDir(async (dir) => {
      const report = await validateGlb(await makeGlb(dir, "ext.glb", { externalTexture: true }));
      expect(report.passed).toBe(false);
      expect(report.issues[0]?.code).toBe("external-texture");
    });
  });

  test("image with no data source reports bad-image", async () => {
    await withTempDir(async (dir) => {
      const report = await validateGlb(await makeGlb(dir, "empty.glb", { imageEmpty: true }));
      expect(report.passed).toBe(false);
      expect(report.issues[0]?.code).toBe("bad-image");
    });
  });

  test("dangling texture and material refs are rejected", async () => {
    await withTempDir(async (dir) => {
      const badTexture = await validateGlb(await makeGlb(dir, "tex.glb", { textureSource: 9 }));
      expect(badTexture.issues[0]?.code).toBe("bad-texture-ref");
      const badMaterial = await validateGlb(await makeGlb(dir, "mat.glb", { materialIndex: 5 }));
      expect(badMaterial.issues[0]?.code).toBe("bad-material-ref");
      const badSlot = await validateGlb(await makeGlb(dir, "slot.glb", { baseColorIndex: 7 }));
      expect(badSlot.issues[0]?.code).toBe("bad-texture-ref");
      const badAccessor = await validateGlb(await makeGlb(dir, "acc.glb", { indicesAccessor: 99 }));
      expect(badAccessor.issues[0]?.code).toBe("bad-accessor-ref");
    });
  });

  test("missing materials only warn", async () => {
    await withTempDir(async (dir) => {
      const report = await validateGlb(await makeGlb(dir, "nomat.glb", { noMaterials: true }));
      expect(report.passed).toBe(true);
      expect(report.issues[0]?.code).toBe("no-materials");
    });
  });

  test("missing POSITION min/max warns and drops the bounding box", async () => {
    await withTempDir(async (dir) => {
      const report = await validateGlb(await makeGlb(dir, "nobounds.glb", { noMinMax: true }));
      expect(report.passed).toBe(true);
      expect(report.issues[0]?.code).toBe("missing-bounds");
      expect(report.stats.boundingBox).toBeUndefined();
    });
  });

  test("skins and animations are reported in stats", async () => {
    await withTempDir(async (dir) => {
      const report = await validateGlb(await makeGlb(dir, "rig.glb", { skins: true, animations: true }));
      expect(report.passed).toBe(true);
      expect(report.stats).toMatchObject({ skinCount: 1, animationCount: 1, hasSkins: true, hasAnimations: true });
    });
  });

  test("non-indexed mesh counts from POSITION", async () => {
    await withTempDir(async (dir) => {
      const report = await validateGlb(await makeGlb(dir, "flat.glb", { nonIndexed: true }));
      expect(report.passed).toBe(true);
      expect(report.stats.polyCount).toBe(1);
    });
  });

  test("invalid rules throw programmer errors", async () => {
    await withTempDir(async (dir) => {
      const path = await makeGlb(dir, "ok.glb");
      await expect(validateGlb(path, { maxPolys: 0 })).rejects.toThrow("maxPolys");
    });
  });
});
