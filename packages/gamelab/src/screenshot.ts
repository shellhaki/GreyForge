import { mkdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { inflateSync } from "node:zlib";

import type { Page } from "playwright";

export const DEFAULT_LAB_DIR = ".greyforge/lab";

function sanitizeName(name: string): string {
  return name.replace(/[^a-zA-Z0-9-_]/g, "_");
}

export async function screenshot(
  page: Page,
  name: string,
  outDir: string = DEFAULT_LAB_DIR,
): Promise<string> {
  await mkdir(outDir, { recursive: true });
  const fullPath = resolve(join(outDir, `${sanitizeName(name)}.png`));
  await page.screenshot({ path: fullPath });
  return fullPath;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

interface PngImage {
  width: number;
  height: number;
  bytesPerPixel: number;
  pixels: Buffer;
}

function readU32(data: Buffer, offset: number): number {
  return data.readUInt32BE(offset);
}

function parsePng(data: Buffer): PngImage {
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (data[i] !== PNG_SIGNATURE[i]) {
      throw new Error("Not a PNG file: bad signature.");
    }
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bytesPerPixel = 0;
  const idatParts: Buffer[] = [];
  while (offset + 8 <= data.length) {
    const length = readU32(data, offset);
    const type = data.subarray(offset + 4, offset + 8).toString("ascii");
    const body = data.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = readU32(body, 0);
      height = readU32(body, 4);
      const bitDepth = body[8];
      const colorType = body[9];
      const interlace = body[12];
      if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
        throw new Error(
          `Unsupported PNG: expected 8-bit RGB/RGBA, got bit depth ${String(bitDepth)} color type ${String(colorType)}.`,
        );
      }
      if (interlace !== 0) {
        throw new Error("Unsupported PNG: interlaced images are not supported.");
      }
      bytesPerPixel = colorType === 6 ? 4 : 3;
    } else if (type === "IDAT") {
      idatParts.push(Buffer.from(body));
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  if (width === 0 || height === 0 || bytesPerPixel === 0) {
    throw new Error("Not a PNG file: missing IHDR.");
  }
  return { width, height, bytesPerPixel, pixels: inflateSync(Buffer.concat(idatParts)) };
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) {
    return a;
  }
  if (pb <= pc) {
    return b;
  }
  return c;
}

function unfilterRow(
  filter: number,
  row: Buffer,
  previous: Buffer,
  bytesPerPixel: number,
): Buffer {
  const out = Buffer.alloc(row.length);
  for (let i = 0; i < row.length; i += 1) {
    const left = i >= bytesPerPixel ? (out[i - bytesPerPixel] as number) : 0;
    const up = previous[i] as number;
    const upperLeft = i >= bytesPerPixel ? (previous[i - bytesPerPixel] as number) : 0;
    let value: number;
    switch (filter) {
      case 0:
        value = row[i] as number;
        break;
      case 1:
        value = ((row[i] as number) + left) % 256;
        break;
      case 2:
        value = ((row[i] as number) + up) % 256;
        break;
      case 3:
        value = ((row[i] as number) + Math.floor((left + up) / 2)) % 256;
        break;
      case 4:
        value = ((row[i] as number) + paethPredictor(left, up, upperLeft)) % 256;
        break;
      default:
        throw new Error(`Unsupported PNG row filter: ${String(filter)}.`);
    }
    out[i] = value;
  }
  return out;
}

export async function isBlank(pngPath: string): Promise<boolean> {
  const { width, height, bytesPerPixel, pixels } = parsePng(await readFile(pngPath));
  const stride = width * bytesPerPixel;
  let offset = 0;
  let previous: Buffer = Buffer.alloc(stride);
  let first: Buffer | null = null;
  for (let y = 0; y < height; y += 1) {
    const filter = pixels[offset] as number;
    const row = unfilterRow(
      filter,
      pixels.subarray(offset + 1, offset + 1 + stride),
      previous,
      bytesPerPixel,
    );
    offset += 1 + stride;
    if (first === null) {
      first = row.subarray(0, bytesPerPixel);
    }
    for (let x = 0; x < width; x += 1) {
      const pixel = row.subarray(x * bytesPerPixel, (x + 1) * bytesPerPixel);
      if (!pixel.equals(first)) {
        return false;
      }
    }
    previous = row;
  }
  return true;
}
