import type { ValidationIssue } from "./report.js";

export interface GltfAccessor {
  bufferView?: number;
  count?: number;
  min?: number[];
  max?: number[];
}

export interface GltfPrimitive {
  attributes?: Record<string, number>;
  indices?: number;
  material?: number;
  mode?: number;
}

export interface GltfMesh {
  primitives?: GltfPrimitive[];
}

export interface GltfTextureInfo {
  index?: number;
}

export interface GltfMaterial {
  pbrMetallicRoughness?: {
    baseColorTexture?: GltfTextureInfo;
    metallicRoughnessTexture?: GltfTextureInfo;
  };
  normalTexture?: GltfTextureInfo;
  occlusionTexture?: GltfTextureInfo;
  emissiveTexture?: GltfTextureInfo;
}

export interface GltfTexture {
  source?: number;
}

export interface GltfImage {
  bufferView?: number;
  mimeType?: string;
  uri?: string;
}

export interface GltfJson {
  meshes?: GltfMesh[];
  accessors?: GltfAccessor[];
  materials?: GltfMaterial[];
  textures?: GltfTexture[];
  images?: GltfImage[];
  skins?: unknown[];
  animations?: unknown[];
}

export function issue(
  severity: "error" | "warning",
  code: string,
  message: string,
  fix: string,
  location?: string,
): ValidationIssue {
  return location === undefined
    ? { severity, code, message, fix }
    : { severity, code, message, location, fix };
}

function primitivePolys(primitive: GltfPrimitive, accessors: GltfAccessor[]): number {
  const mode = primitive.mode ?? 4;
  let vertexCount: number | undefined;
  if (primitive.indices !== undefined) {
    vertexCount = accessors[primitive.indices]?.count;
  } else {
    const position = primitive.attributes?.POSITION;
    vertexCount = position === undefined ? undefined : accessors[position]?.count;
  }
  if (vertexCount === undefined) {
    return 0;
  }
  if (mode === 4) {
    return Math.floor(vertexCount / 3);
  }
  if (mode === 5 || mode === 6) {
    return Math.max(0, vertexCount - 2);
  }
  return 0;
}

export function materialTextureSlots(material: GltfMaterial): { slot: string; index: number }[] {
  const candidates: [string, GltfTextureInfo | undefined][] = [
    ["pbrMetallicRoughness.baseColorTexture", material.pbrMetallicRoughness?.baseColorTexture],
    ["pbrMetallicRoughness.metallicRoughnessTexture", material.pbrMetallicRoughness?.metallicRoughnessTexture],
    ["normalTexture", material.normalTexture],
    ["occlusionTexture", material.occlusionTexture],
    ["emissiveTexture", material.emissiveTexture],
  ];
  const slots: { slot: string; index: number }[] = [];
  for (const [slot, info] of candidates) {
    if (info?.index !== undefined) {
      slots.push({ slot, index: info.index });
    }
  }
  return slots;
}

export interface MeshCheckResult {
  issues: ValidationIssue[];
  polyCount: number;
  primitiveCount: number;
}

export function checkMeshes(json: GltfJson): MeshCheckResult {
  const issues: ValidationIssue[] = [];
  const meshes = json.meshes ?? [];
  const accessors = json.accessors ?? [];
  const materials = json.materials ?? [];
  let polyCount = 0;
  let primitiveCount = 0;
  meshes.forEach((mesh, meshIndex) => {
    for (const [primitiveIndex, primitive] of (mesh.primitives ?? []).entries()) {
      primitiveCount += 1;
      const where = `meshes.${String(meshIndex)}.primitives.${String(primitiveIndex)}`;
      const attributeRefs = Object.values(primitive.attributes ?? {});
      const refs =
        primitive.indices === undefined ? attributeRefs : [...attributeRefs, primitive.indices];
      const badRef = refs.find((ref) => !Number.isInteger(ref) || ref < 0 || ref >= accessors.length);
      if (badRef !== undefined) {
        issues.push(issue("error", "bad-accessor-ref", `${where} references missing accessor ${String(badRef)}.`, "Re-export the mesh; its accessor table is corrupt.", where));
        continue;
      }
      polyCount += primitivePolys(primitive, accessors);
      const materialIndex = primitive.material;
      if (materialIndex !== undefined && (materialIndex < 0 || materialIndex >= materials.length)) {
        issues.push(issue("error", "bad-material-ref", `${where} references missing material ${String(materialIndex)}.`, "Assign an existing material to the primitive, or re-export.", where));
        continue;
      }
      const material = materialIndex === undefined ? undefined : materials[materialIndex];
      const textured = material !== undefined && materialTextureSlots(material).length > 0;
      const hasUv = primitive.attributes?.TEXCOORD_0 !== undefined;
      if (!hasUv && textured) {
        issues.push(issue("error", "missing-uvs", `${where} has a textured material but no TEXCOORD_0 UVs.`, `Add UVs to the mesh, or remove the textures from material ${String(materialIndex)}.`, where));
      } else if (!hasUv) {
        issues.push(issue("warning", "no-uvs", `${where} has no TEXCOORD_0 UVs.`, "Add UVs if the mesh will ever use textures; otherwise ignore.", where));
      }
    }
  });
  return { issues, polyCount, primitiveCount };
}

export function checkTextureRefs(json: GltfJson): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const materials = json.materials ?? [];
  const textures = json.textures ?? [];
  const images = json.images ?? [];
  materials.forEach((material, materialIndex) => {
    for (const { slot, index } of materialTextureSlots(material)) {
      if (index < 0 || index >= textures.length) {
        const where = `materials.${String(materialIndex)}.${slot}`;
        issues.push(issue("error", "bad-texture-ref", `${where} references missing texture ${String(index)}.`, "Point the slot at an existing texture, or re-export.", where));
      }
    }
  });
  textures.forEach((texture, textureIndex) => {
    if (texture.source !== undefined && (texture.source < 0 || texture.source >= images.length)) {
      const where = `textures.${String(textureIndex)}`;
      issues.push(issue("error", "bad-texture-ref", `${where} references missing image ${String(texture.source)}.`, "Point the texture at an existing image, or re-export.", where));
    }
  });
  return issues;
}

export function checkImages(json: GltfJson): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const [imageIndex, image] of (json.images ?? []).entries()) {
    const where = `images.${String(imageIndex)}`;
    if (image.uri !== undefined && !image.uri.startsWith("data:")) {
      issues.push(issue("error", "external-texture", `${where} points at external file "${image.uri}"; GLB images must be embedded.`, `Embed the image bytes in the GLB (bufferView + mimeType) instead of "${image.uri}".`, where));
    } else if (image.bufferView === undefined && image.uri === undefined) {
      issues.push(issue("error", "bad-image", `${where} has neither bufferView nor uri; it carries no pixels.`, "Give the image a bufferView with bytes, or remove it.", where));
    }
  }
  return issues;
}

export interface BoundsCheckResult {
  issues: ValidationIssue[];
  boundingBox?: { min: number[]; max: number[]; size: number[] };
}

export function checkBounds(json: GltfJson): BoundsCheckResult {
  const issues: ValidationIssue[] = [];
  const accessors = json.accessors ?? [];
  const positionRefs = new Set<number>();
  for (const mesh of json.meshes ?? []) {
    for (const primitive of mesh.primitives ?? []) {
      const position = primitive.attributes?.POSITION;
      if (position !== undefined && position >= 0 && position < accessors.length) {
        positionRefs.add(position);
      }
    }
  }
  const boundsMin = [Infinity, Infinity, Infinity];
  const boundsMax = [-Infinity, -Infinity, -Infinity];
  let bounded = 0;
  for (const ref of positionRefs) {
    const accessor = accessors[ref];
    if (accessor?.min === undefined || accessor?.max === undefined) {
      issues.push(issue("warning", "missing-bounds", `accessors.${String(ref)} (POSITION) has no min/max; bounding boxes cannot be computed exactly.`, "Re-export with accessor min/max (required by the glTF spec for POSITION).", `accessors.${String(ref)}`));
      continue;
    }
    bounded += 1;
    for (let axis = 0; axis < 3; axis += 1) {
      const low = accessor.min[axis] ?? Infinity;
      const high = accessor.max[axis] ?? -Infinity;
      if (low < boundsMin[axis]) {
        boundsMin[axis] = low;
      }
      if (high > boundsMax[axis]) {
        boundsMax[axis] = high;
      }
    }
  }
  if (bounded === 0) {
    return { issues };
  }
  return {
    issues,
    boundingBox: {
      min: boundsMin,
      max: boundsMax,
      size: boundsMax.map((high, axis) => high - boundsMin[axis]),
    },
  };
}
