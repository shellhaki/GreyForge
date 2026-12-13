import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { AssetRegistry, type NewAssetRecord } from "../src/index.js";

const ABC_SHA256 = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

function withProject(body: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "greyforge-assets-"));
  try {
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeAsset(dir: string, name: string, content: string): string {
  const rawDir = join(dir, "assets", "raw");
  mkdirSync(rawDir, { recursive: true });
  writeFileSync(join(rawDir, name), content);
  return join("assets", "raw", name);
}

function newAsset(assetPath: string): NewAssetRecord {
  return {
    id: "hero",
    path: assetPath,
    type: "sprite",
    sourceTool: "test-fake",
    generation: {},
    inputs: [],
    licence: { name: "CC0", attributionRequired: false, commercialUse: "yes" },
    stats: {},
    validation: { status: "unvalidated" },
    optimisation: { status: "none" },
    engineCompat: ["phaser"],
  };
}

describe("AssetRegistry", () => {
  test("round trip: add, get and list", () => {
    withProject((dir) => {
      const assetPath = writeAsset(dir, "hero.png", "abc");
      const registry = new AssetRegistry(dir);
      const added = registry.add(newAsset(assetPath));
      expect(added.sha256).toBe(ABC_SHA256);
      expect(added.stats.fileBytes).toBe(3);
      expect(added.createdAt.length).toBeGreaterThan(0);
      expect(registry.get("hero")).toEqual(added);
      expect(registry.list().map((asset) => asset.id)).toEqual(["hero"]);
    });
  });

  test("records persist across instances", () => {
    withProject((dir) => {
      const assetPath = writeAsset(dir, "hero.png", "abc");
      new AssetRegistry(dir).add(newAsset(assetPath));
      const reopened = new AssetRegistry(dir);
      expect(reopened.get("hero")?.sha256).toBe(ABC_SHA256);
      expect(reopened.list().length).toBe(1);
    });
  });

  test("findBySha detects records by content hash", () => {
    withProject((dir) => {
      const first = writeAsset(dir, "a.png", "abc");
      const second = writeAsset(dir, "b.png", "abc");
      const registry = new AssetRegistry(dir);
      registry.add({ ...newAsset(first), id: "first" });
      registry.add({ ...newAsset(second), id: "second" });
      expect(registry.findBySha(ABC_SHA256)?.id).toBe("first");
      expect(registry.findBySha("0".repeat(64))).toBeUndefined();
    });
  });

  test("duplicate ids are rejected", () => {
    withProject((dir) => {
      const assetPath = writeAsset(dir, "hero.png", "abc");
      const registry = new AssetRegistry(dir);
      registry.add(newAsset(assetPath));
      expect(() => registry.add(newAsset(assetPath))).toThrow('Asset "hero" is already registered');
    });
  });

  test("update changes fields and persists", () => {
    withProject((dir) => {
      const assetPath = writeAsset(dir, "hero.png", "abc");
      const registry = new AssetRegistry(dir);
      registry.add(newAsset(assetPath));
      const updated = registry.update("hero", { validation: { status: "pass" } });
      expect(updated.validation.status).toBe("pass");
      expect(new AssetRegistry(dir).get("hero")?.validation.status).toBe("pass");
    });
  });

  test("update with a new path recomputes the hash", () => {
    withProject((dir) => {
      const first = writeAsset(dir, "a.png", "abc");
      const second = writeAsset(dir, "b.png", "hello world");
      const registry = new AssetRegistry(dir);
      registry.add(newAsset(first));
      const updated = registry.update("hero", { path: second });
      expect(updated.sha256).not.toBe(ABC_SHA256);
      expect(updated.stats.fileBytes).toBe(11);
      expect(updated.path).toBe(second);
    });
  });

  test("update of an unknown id throws an actionable error", () => {
    withProject((dir) => {
      const registry = new AssetRegistry(dir);
      expect(() => registry.update("ghost", { validation: { status: "pass" } })).toThrow(
        'Cannot update asset "ghost"',
      );
    });
  });

  test("add with a missing asset file throws an actionable error", () => {
    withProject((dir) => {
      const registry = new AssetRegistry(dir);
      expect(() => registry.add(newAsset(join("assets", "raw", "missing.png")))).toThrow(
        "file not found",
      );
    });
  });

  test("corrupt JSON throws an actionable error", () => {
    withProject((dir) => {
      mkdirSync(join(dir, "assets"), { recursive: true });
      writeFileSync(join(dir, "assets", "registry.json"), "{ corrupt\n");
      expect(() => new AssetRegistry(dir)).toThrow("Cannot parse asset registry");
      expect(() => new AssetRegistry(dir)).toThrow("Fix:");
    });
  });

  test("schema-invalid registry throws an actionable error", () => {
    withProject((dir) => {
      mkdirSync(join(dir, "assets"), { recursive: true });
      writeFileSync(join(dir, "assets", "registry.json"), JSON.stringify({ version: 1, assets: [{ id: "x" }] }));
      expect(() => new AssetRegistry(dir)).toThrow("Invalid asset registry");
    });
  });

  test("missing registry file starts empty", () => {
    withProject((dir) => {
      const registry = new AssetRegistry(dir);
      expect(registry.list()).toEqual([]);
    });
  });

  test("writes leave no temp files behind", () => {
    withProject((dir) => {
      const assetPath = writeAsset(dir, "hero.png", "abc");
      const registry = new AssetRegistry(dir);
      registry.add(newAsset(assetPath));
      registry.update("hero", { validation: { status: "pass" } });
      expect(readdirSync(join(dir, "assets")).sort()).toEqual(["raw", "registry.json"]);
    });
  });
});
