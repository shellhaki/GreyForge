import { describe, expect, test } from "bun:test";

import { ArtDirectionSchema, HexColorSchema } from "../src/art-direction.js";

function validArtDirection(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    style: "flat vector",
    palette: ["#1a2b3c", "#4d5e6f", "#ffffff", "#000000"],
    lighting: "even daylight, no harsh shadows",
    referenceImages: [],
    approvedAssets: [],
    constraints: ["no gradients"],
  };
}

describe("HexColorSchema", () => {
  test("accepts 3, 4, 6 and 8 digit hex colours", () => {
    for (const colour of ["#abc", "#abcd", "#a1b2c3", "#a1b2c3dd", "#FFF", "#000000"]) {
      expect(HexColorSchema.safeParse(colour).success).toBe(true);
    }
  });

  test("rejects invalid colours", () => {
    for (const colour of ["red", "123456", "#12", "#12345", "#ggg", "#12g45z", "", "#"]) {
      expect(HexColorSchema.safeParse(colour).success).toBe(false);
    }
  });
});

describe("ArtDirectionSchema", () => {
  test("parses a valid art direction", () => {
    const result = ArtDirectionSchema.safeParse(validArtDirection());
    expect(result.success).toBe(true);
  });

  test("parses a 12-colour palette with all optional fields", () => {
    const palette = Array.from({ length: 12 }, (_, i) => `#${i.toString(16).padStart(6, "0")}`);
    const result = ArtDirectionSchema.safeParse({
      ...validArtDirection(),
      palette,
      geometryStyle: "rounded boxes",
      materialNotes: "matte plastic",
      proportions: "big heads",
    });
    expect(result.success).toBe(true);
  });

  test("rejects a palette with fewer than 4 colours", () => {
    const result = ArtDirectionSchema.safeParse({
      ...validArtDirection(),
      palette: ["#111111", "#222222", "#333333"],
    });
    expect(result.success).toBe(false);
  });

  test("rejects a palette with more than 12 colours", () => {
    const palette = Array.from({ length: 13 }, () => "#123456");
    const result = ArtDirectionSchema.safeParse({ ...validArtDirection(), palette });
    expect(result.success).toBe(false);
  });

  test("rejects a palette containing an invalid colour", () => {
    const result = ArtDirectionSchema.safeParse({
      ...validArtDirection(),
      palette: ["#111111", "#222222", "#333333", "blue"],
    });
    expect(result.success).toBe(false);
  });

  test("rejects unknown keys", () => {
    const result = ArtDirectionSchema.safeParse({ ...validArtDirection(), mood: "dark" });
    expect(result.success).toBe(false);
  });
});
