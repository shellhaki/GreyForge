import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

import { AssetTypeSchema } from "@greyforge/gamespec";

export const AssetRecordSchema = z.strictObject({
  id: z.string().min(1),
  path: z.string().min(1),
  type: AssetTypeSchema,
  sourceTool: z.string().min(1),
  sourceProvider: z.string().min(1).optional(),
  generation: z.strictObject({
    prompt: z.string().optional(),
    params: z.record(z.string(), z.unknown()).optional(),
  }),
  inputs: z.array(z.string()),
  artDirection: z.string().min(1).optional(),
  licence: z.strictObject({
    name: z.string().min(1),
    url: z.string().optional(),
    attributionRequired: z.boolean(),
    attributionText: z.string().optional(),
    commercialUse: z.enum(["yes", "no", "unknown"]),
  }),
  sha256: z.string().min(1),
  stats: z.strictObject({
    width: z.number().optional(),
    height: z.number().optional(),
    polyCount: z.number().optional(),
    textureSizes: z.array(z.tuple([z.number(), z.number()])).optional(),
    durationSec: z.number().optional(),
    fileBytes: z.number(),
  }),
  rig: z
    .strictObject({
      hasSkeleton: z.boolean(),
      animationNames: z.array(z.string()),
    })
    .optional(),
  validation: z.strictObject({
    status: z.enum(["pass", "warn", "fail", "unvalidated"]),
    reportPath: z.string().optional(),
  }),
  optimisation: z.strictObject({
    status: z.enum(["none", "optimised"]),
    notes: z.string().optional(),
  }),
  engineCompat: z.array(z.string()),
  createdAt: z.string().min(1),
});

const RegistryFileSchema = z.strictObject({
  version: z.literal(1),
  assets: z.array(AssetRecordSchema),
});

export type AssetRecord = z.infer<typeof AssetRecordSchema>;

export interface NewAssetRecord extends Omit<AssetRecord, "sha256" | "createdAt" | "stats"> {
  stats: Omit<AssetRecord["stats"], "fileBytes">;
}

function hashFile(filePath: string): { sha256: string; fileBytes: number } {
  const bytes = readFileSync(filePath);
  return { sha256: createHash("sha256").update(bytes).digest("hex"), fileBytes: bytes.length };
}

export class AssetRegistry {
  private readonly filePath: string;
  private readonly projectDir: string;
  private assets: AssetRecord[];

  constructor(projectDir: string) {
    this.projectDir = projectDir;
    this.filePath = join(projectDir, "assets", "registry.json");
    this.assets = this.load();
  }

  private load(): AssetRecord[] {
    if (!existsSync(this.filePath)) {
      return [];
    }
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(this.filePath, "utf8"));
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Cannot parse asset registry at ${this.filePath}: ${detail}. ` +
          `Fix: repair the JSON, or delete the file to start fresh (asset files on disk are kept).`,
        { cause: error },
      );
    }
    const parsed = RegistryFileSchema.safeParse(raw);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const where = first === undefined ? "" : ` at "${first.path.join(".")}"`;
      const what = first === undefined ? "invalid registry" : first.message;
      throw new Error(
        `Invalid asset registry at ${this.filePath}${where}: ${what}. ` +
          `Fix: correct the entry, or delete the file to start fresh.`,
      );
    }
    return parsed.data.assets;
  }

  private persist(): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    writeFileSync(tmpPath, `${JSON.stringify({ version: 1, assets: this.assets }, null, 2)}\n`);
    renameSync(tmpPath, this.filePath);
  }

  private resolveAsset(assetPath: string): string {
    return join(this.projectDir, assetPath);
  }

  add(input: NewAssetRecord): AssetRecord {
    if (this.assets.some((asset) => asset.id === input.id)) {
      throw new Error(
        `Asset "${input.id}" is already registered. Fix: use update() to change it, or add under a different id.`,
      );
    }
    const filePath = this.resolveAsset(input.path);
    if (!existsSync(filePath)) {
      throw new Error(
        `Cannot add asset "${input.id}": file not found at ${filePath}. Fix: check the path (relative to the project root).`,
      );
    }
    const { sha256, fileBytes } = hashFile(filePath);
    const record = { ...input, stats: { ...input.stats, fileBytes }, sha256, createdAt: new Date().toISOString() };
    const parsed = AssetRecordSchema.safeParse(record);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const where = first === undefined ? "" : ` at "${first.path.join(".")}"`;
      const what = first === undefined ? "invalid record" : first.message;
      throw new Error(`Invalid asset record for "${input.id}"${where}: ${what}.`);
    }
    this.assets.push(parsed.data);
    this.persist();
    return parsed.data;
  }

  get(id: string): AssetRecord | undefined {
    return this.assets.find((asset) => asset.id === id);
  }

  list(): AssetRecord[] {
    return [...this.assets];
  }

  findBySha(sha256: string): AssetRecord | undefined {
    return this.assets.find((asset) => asset.sha256 === sha256);
  }

  update(id: string, patch: Partial<AssetRecord>): AssetRecord {
    const index = this.assets.findIndex((asset) => asset.id === id);
    const current = this.assets[index];
    if (index === -1 || current === undefined) {
      throw new Error(
        `Cannot update asset "${id}": no such asset. Fix: check the id, or add it first.`,
      );
    }
    const { id: _id, sha256: _sha, createdAt: _created, ...rest } = patch;
    void _id;
    void _sha;
    void _created;
    const merged: AssetRecord = { ...current, ...rest };
    if (rest.path !== undefined && rest.path !== current.path) {
      const filePath = this.resolveAsset(rest.path);
      if (!existsSync(filePath)) {
        throw new Error(
          `Cannot move asset "${id}": file not found at ${filePath}. Fix: check the path (relative to the project root).`,
        );
      }
      const { sha256, fileBytes } = hashFile(filePath);
      merged.sha256 = sha256;
      merged.stats = { ...merged.stats, fileBytes };
    }
    const parsed = AssetRecordSchema.safeParse(merged);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const where = first === undefined ? "" : ` at "${first.path.join(".")}"`;
      const what = first === undefined ? "invalid record" : first.message;
      throw new Error(`Invalid update for asset "${id}"${where}: ${what}.`);
    }
    this.assets[index] = parsed.data;
    this.persist();
    return parsed.data;
  }
}
