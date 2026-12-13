import { describe, expect, test } from "bun:test";

import { GameSpecSchema } from "../src/game-spec.js";
import { LabExpectationSchema, LabStepSchema } from "../src/lab.js";

function validSpec(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    id: "hello-game",
    title: "Hello Game",
    concept: "Move a square with WASD. Collect dots to score.",
    engine: "phaser",
    viewport: { width: 800, height: 600, scaleMode: "fit" },
    coreLoop: ["move", "collect", "score"],
    controls: [
      { action: "moveUp", inputs: ["W", "ArrowUp"] },
      { action: "moveDown", inputs: ["S", "ArrowDown"] },
    ],
    entities: [
      { id: "player", kind: "player", components: ["mover", "collector"], assetRef: "player-sprite" },
      { id: "dot", kind: "resource", components: ["collectable"] },
    ],
    mechanics: [
      {
        id: "collect",
        description: "Touching a dot removes it and adds one point.",
        parameters: { points: 1, sound: "blip", enabled: true },
      },
    ],
    systems: [{ id: "scoring", description: "Tracks the score.", reads: ["dot"], writes: ["score"] }],
    scenes: [{ id: "main", purpose: "The playfield.", entities: ["player", "dot"] }],
    assetRequirements: [
      {
        id: "player-sprite",
        type: "sprite",
        description: "Blue square player.",
        constraints: { maxTextureSize: 64, formats: ["png"] },
      },
      { id: "dot-sprite", type: "sprite", description: "Small dot.", constraints: {} },
    ],
    artDirectionRef: "./art-direction.json",
    performance: { targetFps: 60, maxBundleKb: 512 },
    tests: [
      {
        id: "move-right",
        description: "Player moves right while D is held.",
        steps: [
          { do: "wait", ms: 500 },
          { do: "press", key: "D", holdMs: 500 },
          { do: "click", x: 400, y: 300 },
          { do: "screenshot", name: "after-move" },
          { do: "evalState", name: "after" },
        ],
        expect: [
          { kind: "noConsoleErrors" },
          { kind: "stateChanged", path: "playerX" },
          { kind: "stateEquals", path: "score", value: 0 },
          { kind: "minFps", value: 30 },
        ],
      },
    ],
  };
}

function mutate(mutator: (spec: Record<string, unknown>) => void): unknown {
  const spec = validSpec();
  mutator(spec);
  return spec;
}

describe("GameSpecSchema", () => {
  test("parses a valid spec", () => {
    const result = GameSpecSchema.safeParse(validSpec());
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.id).toBe("hello-game");
      expect(result.data.tests).toHaveLength(1);
    }
  });

  test("rejects a missing id", () => {
    const result = GameSpecSchema.safeParse(
      mutate((spec) => {
        delete spec.id;
      }),
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["id"]);
    }
  });

  test("rejects a non-kebab-case id", () => {
    const result = GameSpecSchema.safeParse(mutate((spec) => {
      spec.id = "Hello Game!";
    }));
    expect(result.success).toBe(false);
  });

  test("rejects a bad engine", () => {
    const result = GameSpecSchema.safeParse(mutate((spec) => {
      spec.engine = "unity";
    }));
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["engine"]);
    }
  });

  test("rejects a negative viewport", () => {
    const result = GameSpecSchema.safeParse(mutate((spec) => {
      spec.viewport = { width: -800, height: 600, scaleMode: "fit" };
    }));
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["viewport", "width"]);
    }
  });

  test("rejects an unknown entity kind", () => {
    const result = GameSpecSchema.safeParse(mutate((spec) => {
      spec.entities = [{ id: "x", kind: "dragon", components: [] }];
    }));
    expect(result.success).toBe(false);
  });

  test("rejects a bad scaleMode", () => {
    const result = GameSpecSchema.safeParse(mutate((spec) => {
      spec.viewport = { width: 800, height: 600, scaleMode: "stretch" };
    }));
    expect(result.success).toBe(false);
  });

  test("rejects an unknown asset type", () => {
    const result = GameSpecSchema.safeParse(mutate((spec) => {
      spec.assetRequirements = [
        { id: "x", type: "voxel", description: "Nope.", constraints: {} },
      ];
    }));
    expect(result.success).toBe(false);
  });

  test("rejects a wrong schemaVersion", () => {
    const result = GameSpecSchema.safeParse(mutate((spec) => {
      spec.schemaVersion = 2;
    }));
    expect(result.success).toBe(false);
  });

  test("rejects an unknown lab step", () => {
    const badStep = { do: "dance", ms: 100 };
    const result = GameSpecSchema.safeParse(mutate((spec) => {
      const tests = spec.tests as { steps: unknown[] }[];
      tests[0]!.steps = [badStep];
    }));
    expect(result.success).toBe(false);
  });

  test("rejects unknown top-level keys", () => {
    const result = GameSpecSchema.safeParse(mutate((spec) => {
      spec.typoKey = true;
    }));
    expect(result.success).toBe(false);
  });
});

describe("LabStepSchema", () => {
  test("parses every step variant", () => {
    const steps = [
      { do: "wait", ms: 100 },
      { do: "press", key: "D" },
      { do: "press", key: "D", holdMs: 250 },
      { do: "click", x: 1, y: 2 },
      { do: "screenshot", name: "shot" },
      { do: "evalState", name: "state" },
    ];
    for (const step of steps) {
      expect(LabStepSchema.safeParse(step).success).toBe(true);
    }
  });

  test("rejects a press without a key", () => {
    expect(LabStepSchema.safeParse({ do: "press" }).success).toBe(false);
  });
});

describe("LabExpectationSchema", () => {
  test("parses every expectation variant", () => {
    const expectations = [
      { kind: "noConsoleErrors" },
      { kind: "stateEquals", path: "score", value: { nested: [1, "two"] } },
      { kind: "stateChanged", path: "playerX" },
      { kind: "minFps", value: 30 },
    ];
    for (const expectation of expectations) {
      expect(LabExpectationSchema.safeParse(expectation).success).toBe(true);
    }
  });

  test("rejects an unknown expectation kind", () => {
    expect(LabExpectationSchema.safeParse({ kind: "looksGood" }).success).toBe(false);
  });
});
