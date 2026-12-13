import type { GameSpec } from "@greyforge/gamespec";
import { createGame, installDebugHook } from "@greyforge/gamekit";

import specJson from "../game.spec.json";
import { MainScene } from "./scenes/MainScene.js";

const spec = specJson as GameSpec;
const game = createGame(spec, { parent: "game", scenes: [MainScene] });

installDebugHook(() => {
  const scene = game.scene.getScene("main") as MainScene;
  return { score: scene.score, playerX: scene.playerX, playerY: scene.playerY };
});
