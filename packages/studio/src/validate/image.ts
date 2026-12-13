import { statSync } from "node:fs";
import sharp from "sharp";

import type { ValidationIssue, ValidationReport } from "./report.js";

export interface ImageValidationRules {
  maxTextureSize?: number;
  frameSize?: [number, number];
  formats?: string[];
  requireTransparency?: boolean;
  warnPowerOfTwo?: boolean;
}

function isPowerOfTwo(value: number): boolean {
  return value > 0 && (value & (value - 1)) === 0;
}

function checkRules(rules: ImageValidationRules): void {
  if (rules.maxTextureSize !== undefined && rules.maxTextureSize <= 0) {
    throw new Error(`Invalid rule: maxTextureSize must be positive, got ${String(rules.maxTextureSize)}.`);
  }
  if (rules.frameSize !== undefined) {
    const [width, height] = rules.frameSize;
    if (width <= 0 || height <= 0) {
      throw new Error(`Invalid rule: frameSize must be positive, got [${String(width)}, ${String(height)}].`);
    }
  }
}

function unreadableReport(assetPath: string, message: string, fix: string): ValidationReport {
  return {
    assetPath,
    kind: "image",
    passed: false,
    issues: [{ severity: "error", code: "unreadable", message, fix }],
    stats: { fileBytes: 0 },
  };
}

export async function validateImage(
  assetPath: string,
  rules: ImageValidationRules = {},
): Promise<ValidationReport> {
  checkRules(rules);
  let fileBytes: number;
  try {
    fileBytes = statSync(assetPath).size;
  } catch {
    return unreadableReport(
      assetPath,
      `Cannot read ${assetPath}: file not found.`,
      `Check that ${assetPath} exists, then retry.`,
    );
  }
  let metadata;
  try {
    metadata = await sharp(assetPath).metadata();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return unreadableReport(assetPath, `Cannot decode ${assetPath}: ${detail}.`, `Re-export ${assetPath} as PNG or WebP.`);
  }
  const format = metadata.format ?? "unknown";
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  const hasAlpha = metadata.hasAlpha ?? false;
  const stats: Record<string, unknown> = {
    fileBytes,
    format,
    width,
    height,
    hasAlpha,
    channels: metadata.channels,
  };
  const issues: ValidationIssue[] = [];
  if (format !== "png" && format !== "webp") {
    issues.push({
      severity: "error",
      code: "unsupported-format",
      message: `${assetPath} is ${format}; only PNG and WebP are supported.`,
      fix: `Convert ${assetPath} to PNG or WebP.`,
    });
    return { assetPath, kind: "image", passed: false, issues, stats };
  }
  if (
    rules.formats !== undefined &&
    !rules.formats.some((allowed) => allowed.toLowerCase() === format)
  ) {
    issues.push({
      severity: "error",
      code: "format-not-allowed",
      message: `${assetPath} is ${format}; allowed formats: ${rules.formats.join(", ")}.`,
      fix: `Convert ${assetPath} to one of: ${rules.formats.join(", ")}.`,
    });
  }
  if (
    rules.maxTextureSize !== undefined &&
    (width > rules.maxTextureSize || height > rules.maxTextureSize)
  ) {
    issues.push({
      severity: "error",
      code: "too-large",
      message: `${assetPath} is ${String(width)}x${String(height)}; max is ${String(rules.maxTextureSize)}.`,
      fix: `Run: greyforge assets optimise ${assetPath} --max-size ${String(rules.maxTextureSize)}`,
    });
  }
  if (rules.requireTransparency === true && !hasAlpha) {
    issues.push({
      severity: "error",
      code: "missing-transparency",
      message: `${assetPath} has no alpha channel.`,
      fix: `Re-export ${assetPath} with transparency (RGBA).`,
    });
  }
  if (rules.frameSize !== undefined) {
    const [frameWidth, frameHeight] = rules.frameSize;
    if (width % frameWidth !== 0 || height % frameHeight !== 0) {
      issues.push({
        severity: "error",
        code: "bad-frame-division",
        message: `${assetPath} is ${String(width)}x${String(height)}, which ${String(frameWidth)}x${String(frameHeight)} frames do not divide evenly.`,
        fix: `Resize the canvas to a multiple of ${String(frameWidth)}x${String(frameHeight)}, or change the frame size.`,
      });
    }
  }
  if (rules.warnPowerOfTwo === true && (!isPowerOfTwo(width) || !isPowerOfTwo(height))) {
    issues.push({
      severity: "warning",
      code: "non-power-of-two",
      message: `${assetPath} is ${String(width)}x${String(height)}; power-of-two textures are preferred for WebGL1 mipmaps.`,
      fix: `Pad to power-of-two dimensions, or ignore this warning for WebGL2.`,
    });
  }
  return {
    assetPath,
    kind: "image",
    passed: issues.every((issue) => issue.severity !== "error"),
    issues,
    stats,
  };
}
