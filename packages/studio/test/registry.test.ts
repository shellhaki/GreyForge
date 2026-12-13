import { describe, expect, test } from "bun:test";

import { Registry } from "../src/index.js";
import { CAPABILITY_TAGS, type ToolAdapter, type ToolDescriptor } from "../src/tool.js";

function makeAdapter(id: string, overrides: Record<string, unknown> = {}): ToolAdapter {
  const descriptor = {
    id,
    name: `${id} tool`,
    description: "A fake tool for registry tests.",
    capabilities: ["sprite.fetch"],
    inputFormats: [],
    outputFormats: ["png"],
    interface: "library",
    install: { instructions: "bundled" },
    requirements: { gpu: false, network: false, apiKey: false },
    pricing: "free",
    licence: { name: "CC0", commercialUse: "yes" },
    platforms: ["linux", "macos", "windows"],
    verification: "unverified",
    ...overrides,
  } as unknown as ToolDescriptor;
  return {
    descriptor,
    healthCheck: async () => ({ status: "ok", detail: "fake healthy" }),
    execute: async () => ({ ok: true, files: [], metadata: {}, durationMs: 0 }),
  };
}

describe("Registry", () => {
  test("registering two tools works and list returns both", () => {
    const registry = new Registry();
    registry.register(makeAdapter("tool-a"));
    registry.register(makeAdapter("tool-b"));
    expect(registry.list().map((descriptor) => descriptor.id)).toEqual(["tool-a", "tool-b"]);
  });

  test("duplicate ids are rejected", () => {
    const registry = new Registry();
    registry.register(makeAdapter("tool-a"));
    expect(() => registry.register(makeAdapter("tool-a"))).toThrow(
      'Tool "tool-a" is already registered.',
    );
  });

  test("unknown capability tags are rejected with the valid list", () => {
    const registry = new Registry();
    const adapter = makeAdapter("tool-a", { capabilities: ["sprite.fetch", "teleport.object"] });
    expect(() => registry.register(adapter)).toThrow("teleport.object");
    expect(() => registry.register(adapter)).toThrow("sprite.generate");
  });

  test("malformed descriptors are rejected", () => {
    const registry = new Registry();
    const adapter = makeAdapter("tool-a", { interface: "carrier-pigeon" });
    expect(() => registry.register(adapter)).toThrow("invalid descriptor");
  });

  test("adapters() exposes registered adapters for discovery", () => {
    const registry = new Registry();
    registry.register(makeAdapter("tool-a"));
    const adapters = registry.adapters();
    expect(adapters.length).toBe(1);
    expect(adapters[0]?.descriptor.id).toBe("tool-a");
  });
});

describe("CAPABILITY_TAGS", () => {
  test("contains the documented starting set", () => {
    const expected = [
      "model3d.procedural",
      "model3d.character",
      "model3d.fetch",
      "texture.fetch",
      "hdri.fetch",
      "sprite.fetch",
      "sprite.generate",
      "spritesheet.generate",
      "tileset.generate",
      "audio.fetch",
      "audio.generate",
      "mesh.optimise",
      "format.convert",
    ];
    for (const tag of expected) {
      expect(CAPABILITY_TAGS.includes(tag as (typeof CAPABILITY_TAGS)[number])).toBe(true);
    }
  });
});
