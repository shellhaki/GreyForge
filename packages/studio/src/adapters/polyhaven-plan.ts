import { basename } from "node:path";

import type { AssetRequest } from "../tool.js";
import {
  PolyHavenApiError,
  RequestError,
  fetchFiles,
  pickFormat,
  pickResolution,
  pickTextureMap,
  searchSlugs,
  sectionFiles,
  type PolyHavenClient,
  type PolyHavenFileRef,
  type PolyHavenFiles,
} from "./polyhaven-api.js";

export const CAPABILITY_TYPES = {
  "model3d.fetch": "models",
  "texture.fetch": "textures",
  "hdri.fetch": "hdris",
} as const;

export type Capability = keyof typeof CAPABILITY_TYPES;

export interface DownloadPlan {
  slug: string;
  kind: "model" | "texture" | "hdri";
  format: string;
  items: { ref: PolyHavenFileRef; relPath: string }[];
}

export function readStringParam(params: Record<string, unknown>, name: string): string | undefined {
  const value = params[name];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string" || value.length === 0) {
    throw new RequestError(
      "invalid-params",
      `params.${name} must be a non-empty string.`,
      `Pass params.${name} as a non-empty string.`,
    );
  }
  return value;
}

export function readMaxBytes(params: Record<string, unknown>): number | undefined {
  const value = params["maxBytes"];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new RequestError(
      "invalid-params",
      "params.maxBytes must be a positive integer (bytes).",
      "Pass params.maxBytes as a positive integer, e.g. 8388608 for 8 MB.",
    );
  }
  return value;
}

function metadataError(error: unknown, slug: string): RequestError {
  if (error instanceof PolyHavenApiError && error.status === 404) {
    return new RequestError(
      "asset-not-found",
      `No Poly Haven asset with id "${slug}".`,
      "Check the slug spelling, or search by prompt instead of params.slug.",
    );
  }
  const detail = error instanceof Error ? error.message : String(error);
  return new RequestError(
    "network-error",
    `Poly Haven API request failed: ${detail}`,
    "Check your network connection and retry; the API may be briefly unavailable.",
  );
}

/** Pinned slug wins; otherwise the top search hit for the prompt. */
export async function resolveSlug(
  client: PolyHavenClient,
  capability: Capability,
  req: AssetRequest,
): Promise<string> {
  const params = req.params ?? {};
  const slug = readStringParam(params, "slug");
  if (slug) {
    return slug;
  }
  if (!req.prompt) {
    throw new RequestError(
      "missing-prompt",
      `Capability "${capability}" needs req.prompt or params.slug to find an asset.`,
      'Pass a plain-language prompt (e.g. "wooden shelf") or pin params.slug.',
    );
  }
  let slugs: string[];
  try {
    slugs = await searchSlugs(client, req.prompt, CAPABILITY_TYPES[capability]);
  } catch (error) {
    throw metadataError(error, req.prompt);
  }
  const top = slugs[0];
  if (!top) {
    throw new RequestError(
      "asset-not-found",
      `Poly Haven search for "${req.prompt}" returned no ${CAPABILITY_TYPES[capability]}.`,
      "Rephrase the prompt with simpler keywords, or pin params.slug.",
    );
  }
  return top;
}

export async function loadFiles(client: PolyHavenClient, slug: string): Promise<PolyHavenFiles> {
  try {
    return await fetchFiles(client, slug);
  } catch (error) {
    throw metadataError(error, slug);
  }
}

export function fileNameFromUrl(url: string, fallback: string): string {
  try {
    const name = basename(new URL(url).pathname);
    return name || fallback;
  } catch {
    return fallback;
  }
}

/** Model bundle: the .gltf descriptor plus every include (bin, textures). */
export function planModel(files: PolyHavenFiles, slug: string, req: AssetRequest): DownloadPlan {
  const wanted = req.outputFormat.toLowerCase();
  if (wanted !== "gltf") {
    throw new RequestError(
      "unsupported-format",
      `Poly Haven serves models as ".gltf" JSON, not "${req.outputFormat}".`,
      'Request outputFormat "gltf" (a .gltf file plus .bin and textures).',
    );
  }
  if (files["gltf"] === undefined) {
    throw new RequestError(
      "unsupported-format",
      `Asset "${slug}" offers no glTF download (sections: ${Object.keys(files).join(", ") || "none"}).`,
      "Search for another asset that ships a glTF section.",
    );
  }
  const section = sectionFiles(files, "gltf", "model");
  const resolution = pickResolution(Object.keys(section), readStringParam(req.params ?? {}, "resolution"));
  const entry = pickFormat(section[resolution] ?? {}, "gltf", "Model geometry");
  const items = [{ ref: entry, relPath: fileNameFromUrl(entry.url, `${slug}.gltf`) }];
  for (const [relPath, ref] of Object.entries(entry.include ?? {})) {
    items.push({ ref, relPath });
  }
  return { slug, kind: "model", format: "gltf", items };
}

/** Single texture map (diffuse by default) at the wanted resolution and format. */
export function planTexture(files: PolyHavenFiles, slug: string, req: AssetRequest): DownloadPlan {
  const params = req.params ?? {};
  const map = pickTextureMap(Object.keys(files), readStringParam(params, "map"));
  const section = sectionFiles(files, map, "texture");
  const resolution = pickResolution(Object.keys(section), readStringParam(params, "resolution"));
  const wanted = req.outputFormat.toLowerCase() === "jpeg" ? "jpg" : req.outputFormat.toLowerCase();
  const ref = pickFormat(section[resolution] ?? {}, wanted, "Texture");
  return {
    slug,
    kind: "texture",
    format: wanted,
    items: [{ ref, relPath: fileNameFromUrl(ref.url, `${slug}.${wanted}`) }],
  };
}

/** Single HDRI file at the wanted resolution and format. */
export function planHdri(files: PolyHavenFiles, slug: string, req: AssetRequest): DownloadPlan {
  if (files["hdri"] === undefined) {
    throw new RequestError(
      "unsupported-format",
      `Asset "${slug}" offers no HDRI download (sections: ${Object.keys(files).join(", ") || "none"}).`,
      "Search for another HDRI asset.",
    );
  }
  const section = sectionFiles(files, "hdri", "HDRI");
  const resolution = pickResolution(Object.keys(section), readStringParam(req.params ?? {}, "resolution"));
  const wanted = req.outputFormat.toLowerCase();
  if (wanted !== "hdr" && wanted !== "exr") {
    throw new RequestError(
      "unsupported-format",
      `HDRIs are served as ".hdr" or ".exr", not "${req.outputFormat}".`,
      'Request outputFormat "hdr" or "exr".',
    );
  }
  const ref = pickFormat(section[resolution] ?? {}, wanted, "HDRI");
  return {
    slug,
    kind: "hdri",
    format: wanted,
    items: [{ ref, relPath: fileNameFromUrl(ref.url, `${slug}.${wanted}`) }],
  };
}
