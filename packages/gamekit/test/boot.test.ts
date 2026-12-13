import { expect, mock, test } from "bun:test";

import type { GameSpec } from "@greyforge/gamespec";

const constructed: unknown[] = [];

class FakeGame {
  config: unknown;

  constructor(config: unknown) {
    this.config = config;
    constructed.push(config);
  }
}

mock.module("phaser", () => ({
  default: {
    AUTO: "auto-marker",
    Game: FakeGame,
    Scale: { ScaleModes: { FIT: "fit-marker", RESIZE: "resize-marker" } },
  },
}));

const { buildPhaserConfig, createGame } = await import("../src/index.js");

function makeSpec(scaleMode: "fit" | "resize", engine = "phaser"): GameSpec {
  return {
    engine,
    viewport: { width: 800, height: 600, scaleMode },
  } as GameSpec;
}

test("fit maps to Phaser.Scale.ScaleModes.FIT", () => {
  const config = buildPhaserConfig(makeSpec("fit"), { parent: "game", scenes: [] });
  expect<unknown>(config.scale?.mode).toBe("fit-marker");
});

test("resize maps to Phaser.Scale.ScaleModes.RESIZE", () => {
  const config = buildPhaserConfig(makeSpec("resize"), { parent: "game", scenes: [] });
  expect<unknown>(config.scale?.mode).toBe("resize-marker");
});

test("passes viewport, parent, scenes and renderer type through", () => {
  const scenes = [{ key: "main" }];
  const config = buildPhaserConfig(makeSpec("fit"), { parent: "game", scenes });
  expect(config.width).toBe(800);
  expect(config.height).toBe(600);
  expect(config.parent).toBe("game");
  expect<unknown>(config.type).toBe("auto-marker");
  expect(config.scene).toBe(scenes);
});

test("createGame constructs a Phaser.Game with the built config", () => {
  constructed.length = 0;
  const options = { parent: "game", scenes: [] };
  const game = createGame(makeSpec("fit"), options);
  expect(game).toBeInstanceOf(FakeGame);
  expect(constructed).toHaveLength(1);
  expect(constructed[0]).toEqual(buildPhaserConfig(makeSpec("fit"), options));
});

test("rejects a non-phaser engine", () => {
  const spec = makeSpec("fit", "unity");
  expect(() => buildPhaserConfig(spec, { parent: "game", scenes: [] })).toThrow(
    'gamekit supports engine "phaser" only, got "unity".',
  );
});
