import { describe, expect, test } from "bun:test";

import { findTools, Registry } from "../src/index.js";
import type { ToolAdapter, ToolDescriptor, ToolHealth } from "../src/tool.js";

interface FakeOptions {
  capabilities?: string[];
  outputFormats?: string[];
  pricing?: ToolDescriptor["pricing"];
  gpu?: boolean;
  network?: boolean;
  health?: ToolHealth | "throw";
}

function makeAdapter(id: string, options: FakeOptions = {}): ToolAdapter {
  const descriptor = {
    id,
    name: `${id} tool`,
    description: "A fake tool for discovery tests.",
    capabilities: options.capabilities ?? ["sprite.generate"],
    inputFormats: [],
    outputFormats: options.outputFormats ?? ["png"],
    interface: "library",
    install: { instructions: "bundled" },
    requirements: {
      gpu: options.gpu ?? false,
      network: options.network ?? false,
      apiKey: false,
    },
    pricing: options.pricing ?? "local",
    licence: { name: "CC0", commercialUse: "yes" },
    platforms: ["linux", "macos", "windows"],
    verification: "unverified",
  } as unknown as ToolDescriptor;
  return {
    descriptor,
    healthCheck: async () => {
      if (options.health === "throw") {
        throw new Error("boom");
      }
      return options.health ?? { status: "ok", detail: "fake healthy" };
    },
    execute: async () => ({ ok: true, files: [], metadata: {}, durationMs: 0 }),
  };
}

function fourToolRegistry(): Registry {
  const registry = new Registry();
  registry.register(makeAdapter("local-proc"));
  registry.register(makeAdapter("free-lib", { pricing: "free", network: true }));
  registry.register(makeAdapter("gpu-gen", { gpu: true }));
  registry.register(makeAdapter("paid-api", { pricing: "paid", network: true }));
  return registry;
}

describe("findTools", () => {
  test("orders local, library, gpu, paid with reasons under default config", async () => {
    const results = await findTools(fourToolRegistry(), { capability: "sprite.generate" });
    expect(results.map((result) => result.tool.id)).toEqual([
      "local-proc",
      "free-lib",
      "gpu-gen",
      "paid-api",
    ]);
    expect(results[0]?.usable).toBe(true);
    expect(results[0]?.reasons).toEqual(["healthy local tool"]);
    expect(results[1]?.usable).toBe(true);
    expect(results[1]?.reasons).toEqual(["free asset library"]);
    expect(results[2]?.usable).toBe(false);
    expect(results[2]?.reasons.join(" ")).toContain("GPU");
    expect(results[3]?.usable).toBe(false);
    expect(results[3]?.reasons).toContain("paid provider not enabled in greyforge.json");
  });

  test("all four are usable when paid is allowed and a gpu exists", async () => {
    const results = await findTools(
      fourToolRegistry(),
      { capability: "sprite.generate" },
      { allowPaid: true, hasGpu: true },
    );
    expect(results.map((result) => result.tool.id)).toEqual([
      "local-proc",
      "free-lib",
      "gpu-gen",
      "paid-api",
    ]);
    expect(results.every((result) => result.usable)).toBe(true);
  });

  test("finds the tool that can create a low-poly tree as GLB", async () => {
    const registry = new Registry();
    registry.register(
      makeAdapter("tree-proc", { capabilities: ["model3d.procedural"], outputFormats: ["glb"] }),
    );
    registry.register(
      makeAdapter("sprite-lib", {
        capabilities: ["sprite.fetch"],
        outputFormats: ["png"],
        pricing: "free",
        network: true,
      }),
    );
    registry.register(
      makeAdapter("obj-lib", {
        capabilities: ["model3d.fetch"],
        outputFormats: ["obj"],
        pricing: "free",
        network: true,
      }),
    );
    const results = await findTools(registry, {
      capability: "model3d.procedural",
      outputFormat: "glb",
    });
    expect(results.map((result) => result.tool.id)).toEqual(["tree-proc"]);
    expect(results[0]?.usable).toBe(true);
  });

  test("outputFormat filter is case-insensitive", async () => {
    const registry = new Registry();
    registry.register(
      makeAdapter("tree-proc", { capabilities: ["model3d.procedural"], outputFormats: ["glb"] }),
    );
    const results = await findTools(registry, {
      capability: "model3d.procedural",
      outputFormat: "GLB",
    });
    expect(results.map((result) => result.tool.id)).toEqual(["tree-proc"]);
  });

  test("capability mismatch returns an empty list", async () => {
    const results = await findTools(fourToolRegistry(), { capability: "audio.generate" });
    expect(results).toEqual([]);
  });

  test("freeOnly excludes paid tools", async () => {
    const results = await findTools(
      fourToolRegistry(),
      { capability: "sprite.generate", freeOnly: true },
      { allowPaid: true, hasGpu: true },
    );
    expect(results.map((result) => result.tool.id)).toEqual(["local-proc", "free-lib", "gpu-gen"]);
  });

  test("noGpu excludes gpu tools", async () => {
    const results = await findTools(
      fourToolRegistry(),
      { capability: "sprite.generate", noGpu: true },
      { allowPaid: true, hasGpu: true },
    );
    expect(results.map((result) => result.tool.id)).toEqual(["local-proc", "free-lib", "paid-api"]);
  });

  test("unhealthy tools are unusable with the fix in reasons", async () => {
    const registry = new Registry();
    registry.register(
      makeAdapter("broken", {
        health: { status: "missing", detail: "binary not found", fix: "install it with foo" },
      }),
    );
    const results = await findTools(registry, { capability: "sprite.generate" });
    expect(results[0]?.usable).toBe(false);
    expect(results[0]?.reasons.join(" ")).toContain("install it with foo");
  });

  test("throwing healthCheck is caught and reported", async () => {
    const registry = new Registry();
    registry.register(makeAdapter("thrower", { health: "throw" }));
    const results = await findTools(registry, { capability: "sprite.generate" });
    expect(results[0]?.usable).toBe(false);
    expect(results[0]?.health.status).toBe("unavailable");
    expect(results[0]?.reasons.join(" ")).toContain("healthCheck threw");
  });
});
