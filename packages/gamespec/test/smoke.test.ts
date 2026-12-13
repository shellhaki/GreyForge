import { expect, test } from "bun:test";

import { GAMESPEC_VERSION } from "../src/index.js";

test("GAMESPEC_VERSION is 1", () => {
  expect(GAMESPEC_VERSION).toBe(1);
});
