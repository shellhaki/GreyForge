import Phaser from "phaser";

import type { GameSpec } from "@greyforge/gamespec";

export interface CreateGameOptions {
  parent: Phaser.Types.Core.GameConfig["parent"];
  scenes: Phaser.Types.Core.GameConfig["scene"];
}

export function buildPhaserConfig(
  spec: GameSpec,
  options: CreateGameOptions,
): Phaser.Types.Core.GameConfig {
  if (spec.engine !== "phaser") {
    throw new Error(`gamekit supports engine "phaser" only, got "${spec.engine}".`);
  }
  return {
    type: Phaser.AUTO,
    parent: options.parent,
    width: spec.viewport.width,
    height: spec.viewport.height,
    scale: {
      mode:
        spec.viewport.scaleMode === "fit"
          ? Phaser.Scale.ScaleModes.FIT
          : Phaser.Scale.ScaleModes.RESIZE,
    },
    scene: options.scenes,
  };
}

export function createGame(spec: GameSpec, options: CreateGameOptions): Phaser.Game {
  return new Phaser.Game(buildPhaserConfig(spec, options));
}
