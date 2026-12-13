import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "bun:test";

import { ArtDirectionSchema } from "../src/art-direction.js";
import { loadGameSpec } from "../src/load.js";
import type { ValidateGameSpecResult } from "../src/validate.js";

const testDir = dirname(fileURLToPath(import.meta.url));
const examplesDir = join(testDir, "..", "..", "..", "examples");

function examplePath(game: string, file: string): string {
  return join(examplesDir, game, file);
}

function assertValid(path: string, result: ValidateGameSpecResult): void {
  if (!result.ok) {
    throw new Error(`Invalid spec at ${path}:\n${JSON.stringify(result.errors, null, 2)}`);
  }
}

describe("example specs", () => {
  test("hello-game spec validates", async () => {
    const path = examplePath("hello-game", "game.spec.json");
    const result = await loadGameSpec(path);
    assertValid(path, result);
    if (result.ok) {
      expect(result.spec.id).toBe("hello-game");
      expect(result.spec.entities.map((entity) => entity.id).sort()).toEqual(["dot", "player"]);
    }
  });

  test("hello-game art direction parses", () => {
    const raw = readFileSync(examplePath("hello-game", "art-direction.json"), "utf8");
    const result = ArtDirectionSchema.safeParse(JSON.parse(raw));
    expect(result.success).toBe(true);
  });

  test("ecosystem-survival spec validates with fire, water, weather and wildlife systems", async () => {
    const path = examplePath("ecosystem-survival", "game.spec.json");
    const result = await loadGameSpec(path);
    assertValid(path, result);
    if (result.ok) {
      const systems = result.spec.systems.map((system) => system.id).sort();
      expect(systems).toEqual(["fire", "water", "weather", "wildlife"]);
      expect(result.spec.assetRequirements.length).toBeGreaterThan(0);
      for (const system of result.spec.systems) {
        expect(system.reads.length).toBeGreaterThan(0);
        expect(system.writes.length).toBeGreaterThan(0);
      }
    }
  });

  test("ecosystem-survival art direction parses", () => {
    const raw = readFileSync(examplePath("ecosystem-survival", "art-direction.json"), "utf8");
    const result = ArtDirectionSchema.safeParse(JSON.parse(raw));
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.palette.length).toBeGreaterThanOrEqual(4);
    }
  });
});
