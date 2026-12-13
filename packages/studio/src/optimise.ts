import { statSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import sharp from "sharp";

import type { AssetRegistry } from "./asset-registry.js";

export interface OptimiseImageOptions {
  maxSize?: number;
  format?: "webp" | "png";
  frameSize?: [number, number];
  outDir?: string;
  registry?: AssetRegistry;
  assetId?: string;
}

export interface OptimiseImageResult {
  outputPath: string;
  width: number;
  height: number;
  format: string;
  bytesBefore: number;
  bytesAfter: number;
  framesPerRow?: number;
  rows?: number;
  recorded: boolean;
}

export const DEFAULT_OPTIMISED_DIR = "assets/optimised";

export async function optimiseImage(
  inputPath: string,
  options: OptimiseImageOptions = {},
): Promise<OptimiseImageResult> {
  if (options.maxSize !== undefined && options.maxSize <= 0) {
    throw new Error(`Invalid option: maxSize must be positive, got ${String(options.maxSize)}.`);
  }
  if (options.frameSize !== undefined) {
    const [frameWidth, frameHeight] = options.frameSize;
    if (frameWidth <= 0 || frameHeight <= 0) {
      throw new Error(
        `Invalid option: frameSize must be positive, got [${String(frameWidth)}, ${String(frameHeight)}].`,
      );
    }
  }
  let bytesBefore: number;
  try {
    bytesBefore = statSync(inputPath).size;
  } catch {
    throw new Error(
      `Cannot optimise ${inputPath}: file not found. Fix: check the path, then retry.`,
    );
  }
  let metadata;
  try {
    metadata = await sharp(inputPath).metadata();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Cannot optimise ${inputPath}: decode failed (${detail}). Fix: re-export the file as PNG or WebP.`,
      { cause: error },
    );
  }
  const sourceWidth = metadata.width ?? 0;
  const sourceHeight = metadata.height ?? 0;
  const sourceFormat = metadata.format ?? "png";
  const format = options.format ?? (sourceFormat === "webp" ? "webp" : "png");
  const scale =
    options.maxSize === undefined
      ? 1
      : Math.min(1, options.maxSize / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));

  const outDir = options.outDir ?? DEFAULT_OPTIMISED_DIR;
  await mkdir(outDir, { recursive: true });
  const base = basename(inputPath, extname(inputPath));
  const outputPath = resolve(join(outDir, `${base}.${format}`));
  let pipeline = sharp(inputPath).resize(width, height);
  pipeline = format === "webp" ? pipeline.webp() : pipeline.png();
  await pipeline.toFile(outputPath);
  const bytesAfter = statSync(outputPath).size;

  let framesPerRow: number | undefined;
  let rows: number | undefined;
  if (options.frameSize !== undefined) {
    const [frameWidth, frameHeight] = options.frameSize;
    framesPerRow = Math.floor(width / frameWidth);
    rows = Math.floor(height / frameHeight);
  }

  let recorded = false;
  if (options.registry !== undefined && options.assetId !== undefined) {
    const record = options.registry.get(options.assetId);
    if (record === undefined) {
      throw new Error(
        `Cannot record optimisation: no asset "${options.assetId}" in the registry. Fix: check the id, or add the asset first.`,
      );
    }
    options.registry.update(options.assetId, {
      optimisation: {
        status: "optimised",
        notes: `${String(sourceWidth)}x${String(sourceHeight)} ${sourceFormat} -> ${String(width)}x${String(height)} ${format} (${String(bytesBefore)} -> ${String(bytesAfter)} bytes): ${outputPath}`,
      },
    });
    recorded = true;
  }
  return { outputPath, width, height, format, bytesBefore, bytesAfter, framesPerRow, rows, recorded };
}
