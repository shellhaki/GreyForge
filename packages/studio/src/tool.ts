import { z } from "zod";

export const CAPABILITY_TAGS = [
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
] as const;

export const CapabilityTagSchema = z.enum(CAPABILITY_TAGS);

export const ToolDescriptorSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  version: z.string().min(1).optional(),
  description: z.string().min(1),
  capabilities: z.array(CapabilityTagSchema),
  inputFormats: z.array(z.string()),
  outputFormats: z.array(z.string()),
  interface: z.enum(["cli", "mcp", "http", "sdk", "library", "rest", "gui"]),
  install: z.strictObject({
    instructions: z.string().min(1),
    check: z.string().min(1).optional(),
  }),
  requirements: z.strictObject({
    executable: z.string().min(1).optional(),
    gpu: z.boolean(),
    network: z.boolean(),
    apiKey: z.boolean(),
  }),
  pricing: z.enum(["free", "local", "credits", "paid"]),
  licence: z.strictObject({
    name: z.string().min(1),
    commercialUse: z.enum(["yes", "no", "unknown"]),
  }),
  platforms: z.array(z.enum(["linux", "macos", "windows"])),
  verification: z.enum(["verified", "unverified"]),
});

export type CapabilityTag = z.infer<typeof CapabilityTagSchema>;
export type ToolDescriptor = z.infer<typeof ToolDescriptorSchema>;

export interface ToolHealth {
  status: "ok" | "missing" | "misconfigured" | "unavailable";
  detail: string;
  fix?: string;
}

export interface AssetRequest {
  capability: string;
  prompt?: string;
  params?: Record<string, unknown>;
  outputFormat: string;
  artDirectionPath?: string;
  outputDir: string;
}

export type AssetResult =
  | {
      ok: true;
      files: { path: string; format: string }[];
      metadata: Record<string, unknown>;
      durationMs: number;
    }
  | { ok: false; errors: { code: string; message: string; fix?: string }[] };

export interface ToolAdapter {
  descriptor: ToolDescriptor;
  healthCheck: () => Promise<ToolHealth>;
  execute: (request: AssetRequest) => Promise<AssetResult>;
}
