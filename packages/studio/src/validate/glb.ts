import { readFile } from "node:fs/promises";

import {
  checkBounds,
  checkImages,
  checkMeshes,
  checkTextureRefs,
  issue,
  type GltfJson,
} from "./glb-checks.js";
import type { ValidationIssue, ValidationReport } from "./report.js";

export interface GlbValidationRules {
  maxPolys?: number;
}

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;

function fatal(
  assetPath: string,
  fileBytes: number,
  problem: ValidationIssue,
  extraStats: Record<string, unknown> = {},
): ValidationReport {
  return {
    assetPath,
    kind: "glb",
    passed: false,
    issues: [problem],
    stats: { fileBytes, ...extraStats },
  };
}

function parseDocument(
  assetPath: string,
  data: Buffer,
): { json: GltfJson; version: number } | { problem: ValidationIssue } {
  if (data.length < 12) {
    return {
      problem: issue("error", "unreadable", `${assetPath} is ${String(data.length)} bytes; a GLB header needs 12.`, `The file is truncated or not a GLB. Re-export ${assetPath}.`),
    };
  }
  if (data.readUInt32LE(0) !== GLB_MAGIC) {
    return {
      problem: issue("error", "bad-magic", `${assetPath} is not a GLB file (bad magic).`, `Re-export ${assetPath} as binary glTF (.glb).`),
    };
  }
  const version = data.readUInt32LE(4);
  if (version !== 2) {
    return {
      problem: issue("error", "bad-version", `${assetPath} is glTF version ${String(version)}; only version 2 is supported.`, `Re-export ${assetPath} as glTF 2.0.`),
    };
  }
  const declaredLength = data.readUInt32LE(8);
  if (declaredLength !== data.length) {
    return {
      problem: issue("error", "truncated", `${assetPath} declares ${String(declaredLength)} bytes but the file holds ${String(data.length)}.`, `Re-export ${assetPath}; the file is truncated or has trailing garbage.`),
    };
  }
  if (data.length < 20 || data.readUInt32LE(16) !== JSON_CHUNK) {
    return {
      problem: issue("error", "missing-json", `${assetPath} has no JSON chunk.`, `Re-export ${assetPath} as binary glTF.`),
    };
  }
  const jsonLength = data.readUInt32LE(12);
  if (20 + jsonLength > data.length) {
    return {
      problem: issue("error", "truncated", `${assetPath} ends inside its JSON chunk.`, `Re-export ${assetPath}; the file is truncated.`),
    };
  }
  try {
    const json = JSON.parse(data.subarray(20, 20 + jsonLength).toString("utf8")) as GltfJson;
    return { json, version };
  } catch {
    return {
      problem: issue("error", "bad-json", `${assetPath} has a JSON chunk that does not parse.`, `Re-export ${assetPath}; its JSON chunk is corrupt.`),
    };
  }
}

export async function validateGlb(
  assetPath: string,
  rules: GlbValidationRules = {},
): Promise<ValidationReport> {
  if (rules.maxPolys !== undefined && rules.maxPolys <= 0) {
    throw new Error(`Invalid rule: maxPolys must be positive, got ${String(rules.maxPolys)}.`);
  }
  let data: Buffer;
  try {
    data = await readFile(assetPath);
  } catch {
    return fatal(
      assetPath,
      0,
      issue("error", "unreadable", `Cannot read ${assetPath}: file not found.`, `Check that ${assetPath} exists, then retry.`),
    );
  }
  const parsed = parseDocument(assetPath, data);
  if ("problem" in parsed) {
    return fatal(assetPath, data.length, parsed.problem);
  }
  const { json, version } = parsed;
  const issues: ValidationIssue[] = [];
  const meshes = json.meshes ?? [];
  const materials = json.materials ?? [];
  const images = json.images ?? [];

  const meshResult = checkMeshes(json);
  issues.push(...meshResult.issues);
  issues.push(...checkTextureRefs(json));
  issues.push(...checkImages(json));
  if (meshes.length > 0 && materials.length === 0) {
    issues.push(issue("warning", "no-materials", "No materials are defined; meshes render with the default material.", "Assign materials, or ignore if the default look is intended.", "materials"));
  }
  const boundsResult = checkBounds(json);
  issues.push(...boundsResult.issues);

  if (rules.maxPolys !== undefined && meshResult.polyCount > rules.maxPolys) {
    issues.push(issue("error", "over-budget", `${assetPath} has ${String(meshResult.polyCount)} polygons; max is ${String(rules.maxPolys)}.`, `Decimate the mesh below ${String(rules.maxPolys)} polygons, or raise maxPolys.`));
  }

  const skinCount = json.skins?.length ?? 0;
  const animationCount = json.animations?.length ?? 0;
  const stats: Record<string, unknown> = {
    fileBytes: data.length,
    format: "glb",
    version,
    meshCount: meshes.length,
    primitiveCount: meshResult.primitiveCount,
    polyCount: meshResult.polyCount,
    materialCount: materials.length,
    imageCount: images.length,
    embeddedImageCount: images.filter((image) => image.bufferView !== undefined).length,
    skinCount,
    animationCount,
    hasSkins: skinCount > 0,
    hasAnimations: animationCount > 0,
  };
  if (boundsResult.boundingBox !== undefined) {
    stats.boundingBox = boundsResult.boundingBox;
  }
  return {
    assetPath,
    kind: "glb",
    passed: issues.every((entry) => entry.severity !== "error"),
    issues,
    stats,
  };
}
