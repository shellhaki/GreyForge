import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { loadGameSpec } from "../src/load.js";
import { validateGameSpec } from "../src/validate.js";

function baseSpec(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    id: "tiny-game",
    title: "Tiny Game",
    concept: "A minimal valid spec.",
    engine: "phaser",
    viewport: { width: 100, height: 100, scaleMode: "fit" },
    coreLoop: [],
    controls: [],
    entities: [{ id: "player", kind: "player", components: [] }],
    mechanics: [],
    systems: [],
    scenes: [{ id: "main", purpose: "Play.", entities: ["player"] }],
    assetRequirements: [],
    artDirectionRef: "art-direction.json",
    performance: { targetFps: 60, maxBundleKb: 1 },
    tests: [],
  };
}

function mutate(mutator: (spec: Record<string, unknown>) => void): unknown {
  const spec = baseSpec();
  mutator(spec);
  return spec;
}

describe("validateGameSpec", () => {
  test("accepts a valid spec", () => {
    const result = validateGameSpec(baseSpec());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.spec.id).toBe("tiny-game");
    }
  });

  test("surfaces schema errors with path and fix", () => {
    const result = validateGameSpec(
      mutate((spec) => {
        delete spec.id;
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]?.path).toBe("id");
      expect(result.errors[0]?.fix).toContain("missing field");
    }
  });

  test("enum errors list the allowed options in the fix", () => {
    const result = validateGameSpec(
      mutate((spec) => {
        spec.engine = "unity";
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]?.fix).toContain("phaser");
    }
  });

  test("strict-object errors name the bad key in the fix", () => {
    const result = validateGameSpec(
      mutate((spec) => {
        spec.typoKey = 1;
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]?.fix).toContain("typoKey");
    }
  });

  test("rejects an entity assetRef with no matching asset requirement", () => {
    const result = validateGameSpec(
      mutate((spec) => {
        spec.entities = [{ id: "player", kind: "player", components: [], assetRef: "ghost" }];
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]?.path).toBe("entities.0.assetRef");
      expect(result.errors[0]?.message).toContain("ghost");
      expect(result.errors[0]?.fix).toContain("ghost");
    }
  });

  test("accepts an assetRef that matches an asset requirement", () => {
    const result = validateGameSpec(
      mutate((spec) => {
        spec.entities = [{ id: "player", kind: "player", components: [], assetRef: "hero" }];
        spec.assetRequirements = [
          { id: "hero", type: "sprite", description: "Hero.", constraints: {} },
        ];
      }),
    );
    expect(result.ok).toBe(true);
  });

  test("rejects a scene entity id with no matching entity", () => {
    const result = validateGameSpec(
      mutate((spec) => {
        spec.scenes = [{ id: "main", purpose: "Play.", entities: ["player", "ghost"] }];
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]?.path).toBe("scenes.0.entities.1");
      expect(result.errors[0]?.message).toContain("ghost");
      expect(result.errors[0]?.fix.length).toBeGreaterThan(0);
    }
  });

  test("rejects a system with empty reads", () => {
    const result = validateGameSpec(
      mutate((spec) => {
        spec.systems = [{ id: "s", description: "S.", reads: [], writes: ["x"] }];
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]?.path).toBe("systems.0.reads");
      expect(result.errors[0]?.fix.length).toBeGreaterThan(0);
    }
  });

  test("rejects a system with empty writes", () => {
    const result = validateGameSpec(
      mutate((spec) => {
        spec.systems = [{ id: "s", description: "S.", reads: ["x"], writes: [] }];
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]?.path).toBe("systems.0.writes");
      expect(result.errors[0]?.fix.length).toBeGreaterThan(0);
    }
  });

  test("rejects duplicate entity ids", () => {
    const result = validateGameSpec(
      mutate((spec) => {
        spec.entities = [
          { id: "player", kind: "player", components: [] },
          { id: "player", kind: "npc", components: [] },
        ];
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]?.path).toBe("entities.1.id");
      expect(result.errors[0]?.message).toContain("player");
      expect(result.errors[0]?.fix.length).toBeGreaterThan(0);
    }
  });

  test("rejects duplicate asset requirement ids", () => {
    const result = validateGameSpec(
      mutate((spec) => {
        spec.assetRequirements = [
          { id: "hero", type: "sprite", description: "A.", constraints: {} },
          { id: "hero", type: "sprite", description: "B.", constraints: {} },
        ];
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]?.path).toBe("assetRequirements.1.id");
      expect(result.errors[0]?.fix.length).toBeGreaterThan(0);
    }
  });

  test("returns every problem found, not just the first", () => {
    const result = validateGameSpec(
      mutate((spec) => {
        spec.entities = [{ id: "player", kind: "player", components: [], assetRef: "ghost" }];
        spec.scenes = [{ id: "main", purpose: "Play.", entities: ["phantom"] }];
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.length).toBe(2);
    }
  });

  test("every error from a battery of broken inputs has a non-empty fix", () => {
    const broken: unknown[] = [
      mutate((spec) => {
        delete spec.engine;
      }),
      mutate((spec) => {
        spec.viewport = { width: -1, height: 100, scaleMode: "fit" };
      }),
      mutate((spec) => {
        spec.entities = [{ id: "x", kind: "dragon", components: [] }];
      }),
      mutate((spec) => {
        spec.tests = [{ id: "t", description: "T.", steps: [{ do: "dance" }], expect: [] }];
      }),
      mutate((spec) => {
        spec.title = "";
      }),
      mutate((spec) => {
        spec.id = "Not Kebab";
      }),
      mutate((spec) => {
        spec.mechanics = [{ id: "m", description: "M.", parameters: { p: [1] } }];
      }),
      null,
      42,
      "nope",
    ];
    for (const input of broken) {
      const result = validateGameSpec(input);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors.length).toBeGreaterThan(0);
        for (const error of result.errors) {
          expect(error.fix.length).toBeGreaterThan(0);
          expect(error.message.length).toBeGreaterThan(0);
        }
      }
    }
  });
});

describe("loadGameSpec", () => {
  function withTempDir(body: (dir: string) => Promise<void> | void): Promise<void> {
    const dir = mkdtempSync(join(tmpdir(), "greyforge-spec-"));
    const done = body(dir);
    return Promise.resolve(done).finally(() => {
      rmSync(dir, { recursive: true, force: true });
    });
  }

  test("loads and validates a spec file", async () => {
    await withTempDir(async (dir) => {
      const path = join(dir, "game.spec.json");
      writeFileSync(path, JSON.stringify(baseSpec()));
      const result = await loadGameSpec(path);
      expect(result.ok).toBe(true);
    });
  });

  test("reports a missing file with a fix", async () => {
    const result = await loadGameSpec(join(tmpdir(), "greyforge-does-not-exist-12345.json"));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]?.message).toContain("Cannot read");
      expect(result.errors[0]?.fix.length).toBeGreaterThan(0);
    }
  });

  test("reports invalid JSON with a fix", async () => {
    await withTempDir(async (dir) => {
      const path = join(dir, "bad.json");
      writeFileSync(path, "{ nope\n");
      const result = await loadGameSpec(path);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors[0]?.message).toContain("not valid JSON");
        expect(result.errors[0]?.fix.length).toBeGreaterThan(0);
      }
    });
  });

  test("reports spec errors from a file", async () => {
    await withTempDir(async (dir) => {
      const path = join(dir, "bad-spec.json");
      const spec = baseSpec();
      spec.entities = [{ id: "player", kind: "player", components: [], assetRef: "ghost" }];
      writeFileSync(path, JSON.stringify(spec));
      const result = await loadGameSpec(path);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors[0]?.path).toBe("entities.0.assetRef");
      }
    });
  });
});
