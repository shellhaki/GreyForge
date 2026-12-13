import { readFile } from "node:fs/promises";

import type { ValidationIssue, ValidationReport } from "./report.js";

export interface AudioValidationRules {
  clippingTolerance?: number;
  formats?: string[];
}

const DEFAULT_CLIPPING_TOLERANCE = 0.001;

function report(
  assetPath: string,
  issues: ValidationIssue[],
  stats: Record<string, unknown>,
): ValidationReport {
  return {
    assetPath,
    kind: "audio",
    passed: issues.every((entry) => entry.severity !== "error"),
    issues,
    stats,
  };
}

function countClipped(
  data: Buffer,
  bitsPerSample: number,
  channels: number,
  audioFormat: number,
): { clipped: number; samples: number } | null {
  const isFloat = audioFormat === 3;
  if ((!isFloat && ![8, 16, 24, 32].includes(bitsPerSample)) || (isFloat && bitsPerSample !== 32)) {
    return null;
  }
  const frameBytes = (bitsPerSample / 8) * channels;
  const frames = Math.floor(data.length / frameBytes);
  let clipped = 0;
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < channels; channel += 1) {
      const offset = frame * frameBytes + channel * (bitsPerSample / 8);
      if (isFloat) {
        const value = data.readFloatLE(offset);
        if (!Number.isFinite(value) || value >= 1 || value <= -1) {
          clipped += 1;
        }
      } else if (bitsPerSample === 8) {
        const value = data[offset] as number;
        if (value === 0 || value === 255) {
          clipped += 1;
        }
      } else if (bitsPerSample === 16) {
        const value = data.readInt16LE(offset);
        if (value === 32767 || value === -32768) {
          clipped += 1;
        }
      } else if (bitsPerSample === 24) {
        const value = data.readIntLE(offset, 3);
        if (value === 8388607 || value === -8388608) {
          clipped += 1;
        }
      } else {
        const value = data.readInt32LE(offset);
        if (value === 2147483647 || value === -2147483648) {
          clipped += 1;
        }
      }
    }
  }
  return { clipped, samples: frames * channels };
}

export async function validateAudio(
  assetPath: string,
  rules: AudioValidationRules = {},
): Promise<ValidationReport> {
  const tolerance = rules.clippingTolerance ?? DEFAULT_CLIPPING_TOLERANCE;
  if (tolerance < 0 || tolerance > 1) {
    throw new Error(`Invalid rule: clippingTolerance must be between 0 and 1, got ${String(tolerance)}.`);
  }
  let data: Buffer;
  try {
    data = await readFile(assetPath);
  } catch {
    return report(assetPath, [
      { severity: "error", code: "unreadable", message: `Cannot read ${assetPath}: file not found.`, fix: `Check that ${assetPath} exists, then retry.` },
    ], { fileBytes: 0 });
  }
  if (data.length < 4) {
    return report(assetPath, [
      { severity: "error", code: "unreadable", message: `${assetPath} is ${String(data.length)} bytes; too short to identify.`, fix: `Re-export ${assetPath}; the file is truncated.` },
    ], { fileBytes: data.length });
  }
  const magic = data.subarray(0, 4).toString("ascii");
  const isOgg = magic === "OggS";
  const isRiffWave = magic === "RIFF" && data.length >= 12 && data.subarray(8, 12).toString("ascii") === "WAVE";
  if (!isOgg && !isRiffWave) {
    return report(assetPath, [
      { severity: "error", code: "unsupported-format", message: `${assetPath} is neither WAV nor OGG.`, fix: `Convert ${assetPath} to WAV or OGG.` },
    ], { fileBytes: data.length });
  }
  const format = isOgg ? "ogg" : "wav";
  if (rules.formats !== undefined && !rules.formats.some((allowed) => allowed.toLowerCase() === format)) {
    return report(assetPath, [
      { severity: "error", code: "format-not-allowed", message: `${assetPath} is ${format}; allowed formats: ${rules.formats.join(", ")}.`, fix: `Convert ${assetPath} to one of: ${rules.formats.join(", ")}.` },
    ], { fileBytes: data.length, format });
  }
  if (isOgg) {
    return report(assetPath, [], { fileBytes: data.length, format: "ogg" });
  }

  const issues: ValidationIssue[] = [];
  let fmt: Buffer | null = null;
  let samples: Buffer | null = null;
  let offset = 12;
  while (offset + 8 <= data.length) {
    const id = data.subarray(offset, offset + 4).toString("ascii");
    const size = data.readUInt32LE(offset + 4);
    const body = data.subarray(offset + 8, Math.min(offset + 8 + size, data.length));
    if (id === "fmt " && fmt === null) {
      fmt = Buffer.from(body);
    } else if (id === "data" && samples === null) {
      samples = Buffer.from(body);
    }
    offset += 8 + size + (size % 2);
  }
  if (fmt === null || fmt.length < 16 || samples === null) {
    issues.push({
      severity: "error",
      code: "bad-header",
      message: `${assetPath} has a corrupt WAV header (missing or truncated fmt/data chunk).`,
      fix: `Re-export ${assetPath} as WAV; its chunks are broken.`,
    });
    return report(assetPath, issues, { fileBytes: data.length, format: "wav" });
  }
  const audioFormat = fmt.readUInt16LE(0);
  const channels = fmt.readUInt16LE(2);
  const sampleRate = fmt.readUInt32LE(4);
  const bitsPerSample = fmt.readUInt16LE(14);
  if (channels === 0 || sampleRate === 0 || bitsPerSample === 0) {
    issues.push({
      severity: "error",
      code: "bad-header",
      message: `${assetPath} has a corrupt WAV header (zero channels, sample rate or bit depth).`,
      fix: `Re-export ${assetPath} as WAV; its fmt chunk carries nonsense values.`,
    });
    return report(assetPath, issues, { fileBytes: data.length, format: "wav" });
  }
  if (audioFormat !== 1 && audioFormat !== 3) {
    issues.push({
      severity: "error",
      code: "unsupported-encoding",
      message: `${assetPath} uses WAV encoding ${String(audioFormat)}; only PCM (1) and IEEE float (3) are supported.`,
      fix: `Re-export ${assetPath} as PCM or 32-bit float WAV.`,
    });
    return report(assetPath, issues, { fileBytes: data.length, format: "wav" });
  }

  const frameBytes = (bitsPerSample / 8) * channels;
  const durationSec = samples.length / frameBytes / sampleRate;
  const stats: Record<string, unknown> = {
    fileBytes: data.length,
    format: "wav",
    audioFormat,
    channels,
    sampleRate,
    bitsPerSample,
    durationSec,
  };
  const scan = countClipped(samples, bitsPerSample, channels, audioFormat);
  if (scan === null) {
    issues.push({
      severity: "warning",
      code: "unscanned-samples",
      message: `${assetPath} is ${String(bitsPerSample)}-bit; clipping was not scanned.`,
      fix: `Convert ${assetPath} to 8, 16, 24 or 32-bit for full validation, or ignore.`,
    });
  } else {
    const fraction = scan.samples === 0 ? 0 : scan.clipped / scan.samples;
    stats.clippedSamples = scan.clipped;
    stats.clippedFraction = fraction;
    if (fraction > tolerance) {
      issues.push({
        severity: "error",
        code: "clipping",
        message: `${assetPath} clips: ${(fraction * 100).toFixed(2)}% of samples at full scale (tolerance ${(tolerance * 100).toFixed(2)}%).`,
        fix: `Reduce the gain and re-export ${assetPath}.`,
      });
    }
  }
  return report(assetPath, issues, stats);
}
