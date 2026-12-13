import { writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

export interface GlbOptions {
  quads?: number;
  uvs?: boolean;
  textured?: boolean;
  externalTexture?: boolean;
  imageEmpty?: boolean;
  skins?: boolean;
  animations?: boolean;
  materialIndex?: number;
  textureSource?: number;
  baseColorIndex?: number;
  noMaterials?: boolean;
  noMinMax?: boolean;
  indicesAccessor?: number;
  nonIndexed?: boolean;
}

function padded(length: number): number {
  return length + ((4 - (length % 4)) % 4);
}

export async function makeGlb(dir: string, name: string, options: GlbOptions = {}): Promise<string> {
  const quads = options.quads ?? 1;
  const withUvs = options.uvs ?? true;
  const textured = options.textured ?? true;
  const positions = new Float32Array(quads * 12);
  const uvs = new Float32Array(quads * 8);
  const indices = new Uint16Array(quads * 6);
  const cornerX = [0, 1, 1, 0];
  const cornerY = [0, 0, 1, 1];
  const strip = [0, 1, 2, 0, 2, 3];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let quad = 0; quad < quads; quad += 1) {
    const offsetX = quad * 2;
    for (let vertex = 0; vertex < 4; vertex += 1) {
      const x = offsetX + (cornerX[vertex] as number);
      const y = cornerY[vertex] as number;
      positions[(quad * 4 + vertex) * 3] = x;
      positions[(quad * 4 + vertex) * 3 + 1] = y;
      uvs[(quad * 4 + vertex) * 2] = cornerX[vertex] as number;
      uvs[(quad * 4 + vertex) * 2 + 1] = y;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
    for (let i = 0; i < 6; i += 1) {
      indices[quad * 6 + i] = quad * 4 + (strip[i] as number);
    }
  }

  const segments: Buffer[] = [Buffer.from(positions.buffer), Buffer.from(uvs.buffer), Buffer.from(indices.buffer)];
  if (!options.externalTexture && !options.imageEmpty) {
    const imageBytes = await sharp({
      create: { width: 4, height: 4, channels: 4, background: { r: 0, g: 255, b: 0, alpha: 1 } },
    })
      .png()
      .toBuffer();
    segments.push(imageBytes);
  }
  const bufferViews: Record<string, unknown>[] = [];
  let byteOffset = 0;
  for (const [segmentIndex, segment] of segments.entries()) {
    const target = segmentIndex === 2 ? 34963 : segmentIndex === 3 ? undefined : 34962;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: segment.length,
      ...(target === undefined ? {} : { target }),
    });
    byteOffset += padded(segment.length);
  }
  const binary = Buffer.concat(
    segments.map((segment) => Buffer.concat([segment, Buffer.alloc(padded(segment.length) - segment.length)])),
  );

  const positionAccessor: Record<string, unknown> = {
    bufferView: 0,
    componentType: 5126,
    count: quads * 4,
    type: "VEC3",
  };
  if (!options.noMinMax) {
    positionAccessor.min = [minX, minY, 0];
    positionAccessor.max = [maxX, maxY, 0];
  }
  const accessors: Record<string, unknown>[] = [
    positionAccessor,
    { bufferView: 1, componentType: 5126, count: quads * 4, type: "VEC2" },
    { bufferView: 2, componentType: 5123, count: quads * 6, type: "SCALAR" },
  ];

  const attributes: Record<string, number> = { POSITION: 0 };
  if (withUvs) {
    attributes.TEXCOORD_0 = 1;
  }
  const primitive: Record<string, unknown> = { attributes };
  if (!options.nonIndexed) {
    primitive.indices = options.indicesAccessor ?? 2;
  }
  if (!options.noMaterials) {
    primitive.material = options.materialIndex ?? 0;
  }
  const gltf: Record<string, unknown> = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [primitive] }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: binary.length }],
  };
  if (!options.noMaterials) {
    gltf.materials = [
      textured
        ? { pbrMetallicRoughness: { baseColorTexture: { index: options.baseColorIndex ?? 0 } } }
        : { pbrMetallicRoughness: {} },
    ];
  }
  gltf.textures = [{ source: options.textureSource ?? 0 }];
  if (options.externalTexture) {
    gltf.images = [{ uri: "tex.png" }];
  } else if (!options.imageEmpty) {
    gltf.images = [{ bufferView: 3, mimeType: "image/png" }];
  } else {
    gltf.images = [{}];
  }
  if (options.skins) {
    gltf.skins = [{ joints: [] }];
  }
  if (options.animations) {
    gltf.animations = [{ name: "x", channels: [], samplers: [] }];
  }

  const jsonBytes = Buffer.from(JSON.stringify(gltf), "utf8");
  const jsonPadded = Buffer.concat([jsonBytes, Buffer.alloc(padded(jsonBytes.length) - jsonBytes.length, 0x20)]);
  const totalLength = 12 + 8 + jsonPadded.length + 8 + binary.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonPadded.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binary.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  const path = join(dir, name);
  writeFileSync(path, Buffer.concat([header, jsonHeader, jsonPadded, binHeader, binary]));
  return path;
}
