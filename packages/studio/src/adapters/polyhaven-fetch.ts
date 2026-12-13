import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve, sep } from "node:path";

import {
  RequestError,
  downloadBytes,
  type PolyHavenClient,
  type PolyHavenFileRef,
} from "./polyhaven-api.js";
import { fileNameFromUrl } from "./polyhaven-plan.js";

export interface DownloadedFile {
  path: string;
  format: string;
  bytes: number;
  cached: boolean;
}

export interface DownloadItem {
  ref: PolyHavenFileRef;
  relPath: string;
}

function checkMaxBytes(ref: PolyHavenFileRef, relPath: string, maxBytes?: number): void {
  if (maxBytes !== undefined && ref.size > maxBytes) {
    throw new RequestError(
      "file-too-large",
      `"${relPath}" is ${ref.size} bytes; the limit is ${maxBytes}.`,
      "Lower params.resolution, or raise params.maxBytes.",
    );
  }
}

function safeDestPath(outputDir: string, relPath: string): string {
  const root = resolve(outputDir);
  if (!relPath || relPath.startsWith("/") || relPath.split("/").includes("..")) {
    throw new RequestError(
      "unsafe-path",
      `Refusing to write outside the output dir: "${relPath}".`,
      "Report the asset slug — its file listing contains an unsafe path.",
    );
  }
  const dest = resolve(root, relPath);
  if (dest !== root && !dest.startsWith(root + sep)) {
    throw new RequestError(
      "unsafe-path",
      `Refusing to write outside the output dir: "${relPath}".`,
      "Report the asset slug — its file listing contains an unsafe path.",
    );
  }
  return dest;
}

function formatOf(filePath: string): string {
  return extname(filePath).replace(/^\./, "").toLowerCase() || "bin";
}

function readCache(cachePath: string, ref: PolyHavenFileRef): Buffer | undefined {
  if (existsSync(cachePath) && statSync(cachePath).size === ref.size) {
    return readFileSync(cachePath);
  }
  return undefined;
}

async function storeFresh(
  client: PolyHavenClient,
  cachePath: string,
  cacheDir: string,
  ref: PolyHavenFileRef,
  relPath: string,
): Promise<Buffer> {
  let bytes: Buffer;
  try {
    bytes = await downloadBytes(client, ref.url);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new RequestError(
      "download-failed",
      `Download of "${relPath}" failed: ${detail}`,
      "Retry the fetch; if it persists, the CDN file moved — try another asset.",
    );
  }
  if (bytes.length !== ref.size) {
    throw new RequestError(
      "size-mismatch",
      `"${relPath}" downloaded ${bytes.length} bytes, expected ${ref.size}.`,
      "Retry the fetch; the connection may have been cut short.",
    );
  }
  if (createHash("md5").update(bytes).digest("hex") !== ref.md5) {
    throw new RequestError(
      "checksum-mismatch",
      `"${relPath}" failed its md5 checksum.`,
      "Retry the fetch; if it persists, the CDN file changed — try another asset.",
    );
  }
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(cachePath, bytes);
  return bytes;
}

/** One file from cache-or-network into the output dir. Never writes outside it. */
export async function downloadOne(
  client: PolyHavenClient,
  cacheDir: string,
  outputDir: string,
  item: DownloadItem,
  maxBytes?: number,
): Promise<DownloadedFile> {
  checkMaxBytes(item.ref, item.relPath, maxBytes);
  const dest = safeDestPath(outputDir, item.relPath);
  const cacheName = `${item.ref.md5}${extname(fileNameFromUrl(item.ref.url, "")).toLowerCase()}`;
  const cachePath = join(cacheDir, cacheName);
  const hit = readCache(cachePath, item.ref);
  const bytes = hit ?? (await storeFresh(client, cachePath, cacheDir, item.ref, item.relPath));
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, bytes);
  return { path: dest, format: formatOf(dest), bytes: bytes.length, cached: hit !== undefined };
}
