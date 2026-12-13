import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";

import type { PolyHavenFileRef, PolyHavenFiles } from "../src/adapters/polyhaven-api.js";
import filesDarkWoodJson from "./fixtures/polyhaven/files-dark_wood.json";
import filesShelfJson from "./fixtures/polyhaven/files-Shelf_01.json";
import filesStudioJson from "./fixtures/polyhaven/files-brown_photostudio_03.json";
import searchShelfJson from "./fixtures/polyhaven/search-models-shelf_01.json";

/** Recorded API responses. Binaries are mocked, so tests re-stamp size/md5 (see restamp). */
export const searchShelf = searchShelfJson as unknown;
export const filesShelf = filesShelfJson as unknown as PolyHavenFiles;
export const filesDarkWood = filesDarkWoodJson as unknown as PolyHavenFiles;
export const filesStudio = filesStudioJson as unknown as PolyHavenFiles;

export function fixtureText(name: string): string {
  return readFileSync(new URL(`./fixtures/polyhaven/${name}`, import.meta.url), "utf8");
}

export function md5(bytes: Buffer): string {
  return createHash("md5").update(bytes).digest("hex");
}

/** One nested section (resolution -> format -> ref) of a recorded listing. */
export function section(
  files: PolyHavenFiles,
  name: string,
): Record<string, Record<string, PolyHavenFileRef>> {
  return files[name] as Record<string, Record<string, PolyHavenFileRef>>;
}

function restampWalk(node: unknown, payloads: Map<string, Buffer>): void {
  if (Array.isArray(node)) {
    for (const item of node) {
      restampWalk(item, payloads);
    }
    return;
  }
  if (typeof node !== "object" || node === null) {
    return;
  }
  const record = node as Record<string, unknown>;
  if (typeof record["url"] === "string" && payloads.has(record["url"])) {
    const bytes = payloads.get(record["url"]) as Buffer;
    record["size"] = bytes.length;
    record["md5"] = md5(bytes);
  }
  for (const value of Object.values(record)) {
    restampWalk(value, payloads);
  }
}

/** Rewrite size/md5 refs to match mocked bytes. Shape stays exactly as recorded. */
export function restamp(files: PolyHavenFiles, payloads: Map<string, Buffer>): PolyHavenFiles {
  const clone = JSON.parse(JSON.stringify(files)) as unknown;
  restampWalk(clone, payloads);
  return clone as PolyHavenFiles;
}

export interface MockRoute {
  match: (url: string) => boolean;
  respond: (url: string) => Response;
}

export function jsonRoute(match: (url: string) => boolean, json: unknown, status = 200): MockRoute {
  return { match, respond: () => Response.json(json, { status }) };
}

export function bytesRoute(
  match: (url: string) => boolean,
  bytesFor: (url: string) => Buffer,
  status = 200,
): MockRoute {
  return {
    match,
    respond: (url: string) => new Response(new Uint8Array(bytesFor(url)), { status }),
  };
}

export function mockFetch(routes: MockRoute[], calls: string[], headers: unknown[]): typeof fetch {
  const impl = async (input: unknown, init?: { headers?: unknown }): Promise<Response> => {
    const url = String(input);
    calls.push(url);
    headers.push(init?.headers);
    const route = routes.find((candidate) => candidate.match(url));
    if (!route) {
      return new Response("no mock route", { status: 404 });
    }
    return route.respond(url);
  };
  return impl as unknown as typeof fetch;
}

export function withTempDir(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "greyforge-polyhaven-"));
  return body(dir).finally(() => {
    rmSync(dir, { recursive: true, force: true });
  });
}

export function pngBytes(): Promise<Buffer> {
  return sharp({
    create: { width: 64, height: 64, channels: 3, background: { r: 90, g: 140, b: 90 } },
  })
    .png()
    .toBuffer();
}

export function jpegBytes(): Promise<Buffer> {
  return sharp({
    create: { width: 64, height: 64, channels: 3, background: { r: 90, g: 140, b: 90 } },
  })
    .jpeg()
    .toBuffer();
}

export interface ShelfSetup {
  files: PolyHavenFiles;
  payloads: Map<string, Buffer>;
}

/** Recorded Shelf_01 metadata + recorded .gltf text + fake bin/texture bytes. */
export function shelfModelSetup(): ShelfSetup {
  const entry = section(filesShelf, "gltf")["1k"]["gltf"];
  const payloads = new Map<string, Buffer>([[entry.url, Buffer.from(fixtureText("Shelf_01_1k.gltf"), "utf8")]]);
  let textureIndex = 0;
  for (const include of Object.values(entry.include ?? {})) {
    if (include.url.endsWith(".bin")) {
      payloads.set(include.url, Buffer.alloc(128, 7));
    } else {
      // Distinct bytes per texture: identical content would share one cache entry.
      payloads.set(include.url, Buffer.alloc(64, 9 + textureIndex));
      textureIndex += 1;
    }
  }
  return { files: restamp(filesShelf, payloads), payloads };
}
