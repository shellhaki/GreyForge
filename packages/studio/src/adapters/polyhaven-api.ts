import { z } from "zod";

export const POLYHAVEN_API_BASE = "https://api.polyhaven.com";
export const POLYHAVEN_USER_AGENT = "GreyForge/0.1 (+https://github.com/shellhaki/GreyForge)";
export const POLYHAVEN_ASSET_URL_BASE = "https://polyhaven.com/a";
export const POLYHAVEN_LICENCE_URL = "https://polyhaven.com/license";

/** HTTP-level failure talking to api.polyhaven.com. Never surfaces raw to callers. */
export class PolyHavenApiError extends Error {
  readonly status?: number;

  constructor(message: string, options?: { status?: number; cause?: unknown }) {
    super(message, { cause: options?.cause });
    this.name = "PolyHavenApiError";
    this.status = options?.status;
  }
}

/** Adapter-level failure with a machine-readable code and an agent-actionable fix. */
export class RequestError extends Error {
  readonly code: string;
  readonly fix?: string;

  constructor(code: string, message: string, fix?: string, options?: { cause?: unknown }) {
    super(message, { cause: options?.cause });
    this.name = "RequestError";
    this.code = code;
    this.fix = fix;
  }
}

const FileRefSchema: z.ZodType<{
  url: string;
  md5: string;
  size: number;
  include?: Record<string, { url: string; md5: string; size: number }>;
}> = z.object({
  url: z.string().min(1),
  md5: z.string().min(1),
  size: z.number().int().nonnegative(),
  include: z
    .record(
      z.string(),
      z.object({ url: z.string().min(1), md5: z.string().min(1), size: z.number().int().nonnegative() }),
    )
    .optional(),
});

export interface PolyHavenFileRef {
  url: string;
  md5: string;
  size: number;
  include?: Record<string, PolyHavenFileRef>;
}

const FilesResponseSchema = z.record(z.string(), z.unknown());

const SectionSchema = z.record(z.string(), z.record(z.string(), FileRefSchema));

export type PolyHavenFiles = Record<string, unknown>;

export type PolyHavenSection = Record<string, Record<string, PolyHavenFileRef>>;

/**
 * One nested section (resolution -> format -> ref). Sections are heterogeneous —
 * e.g. an HDRI listing mixes nested `hdri` with flat `tonemapped` refs — so
 * each section is validated when used, not when the response arrives.
 */
export function sectionFiles(files: PolyHavenFiles, name: string, label: string): PolyHavenSection {
  const parsed = SectionSchema.safeParse(files[name]);
  if (!parsed.success) {
    throw new RequestError(
      "unsupported-format",
      `The asset's "${name}" listing has an unexpected shape.`,
      `Try another asset — this one's ${label} listing is malformed.`,
    );
  }
  return parsed.data;
}

const SearchResponseSchema = z.object({
  results: z.array(z.object({ slug: z.string().min(1) })),
});

export interface PolyHavenClient {
  apiBase: string;
  fetchImpl: typeof fetch;
  userAgent: string;
  timeoutMs: number;
}

function apiMessage(error: unknown): string {
  if (error instanceof Error && error.name === "AbortError") {
    return "timed out";
  }
  return error instanceof Error ? error.message : String(error);
}

async function get(client: PolyHavenClient, path: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), client.timeoutMs);
  try {
    return await client.fetchImpl(`${client.apiBase}${path}`, {
      headers: { "User-Agent": client.userAgent },
      signal: controller.signal,
    });
  } catch (error) {
    throw new PolyHavenApiError(`GET ${path} failed (${apiMessage(error)}).`, { cause: error });
  } finally {
    clearTimeout(timer);
  }
}

async function readJson(response: Response, what: string): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch (error) {
    throw new PolyHavenApiError(`GET ${what} returned invalid JSON.`, { cause: error });
  }
}

/** Slugs matching a plain-language query, best match first. Empty when nothing matches. */
export async function searchSlugs(
  client: PolyHavenClient,
  query: string,
  type: "models" | "textures" | "hdris",
): Promise<string[]> {
  const path = `/search?q=${encodeURIComponent(query)}&t=${type}`;
  const response = await get(client, path);
  if (!response.ok) {
    throw new PolyHavenApiError(`GET ${path} failed with HTTP ${response.status}.`, {
      status: response.status,
    });
  }
  const parsed = SearchResponseSchema.safeParse(await readJson(response, path));
  if (!parsed.success) {
    throw new PolyHavenApiError(`GET ${path} returned an unexpected shape.`);
  }
  return parsed.data.results.map((entry) => entry.slug);
}

/** Every downloadable file for one asset, by section, resolution and format. */
export async function fetchFiles(client: PolyHavenClient, slug: string): Promise<PolyHavenFiles> {
  const path = `/files/${slug}`;
  const response = await get(client, path);
  if (response.status === 404) {
    throw new PolyHavenApiError(`No asset with id "${slug}".`, { status: 404 });
  }
  if (!response.ok) {
    throw new PolyHavenApiError(`GET ${path} failed with HTTP ${response.status}.`, {
      status: response.status,
    });
  }
  const parsed = FilesResponseSchema.safeParse(await readJson(response, path));
  if (!parsed.success) {
    throw new PolyHavenApiError(`GET ${path} returned an unexpected shape.`);
  }
  return parsed.data;
}

/** Raw bytes of a download URL (API metadata or dl.polyhaven.org file). */
export async function downloadBytes(client: PolyHavenClient, url: string): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), client.timeoutMs);
  let response: Response;
  try {
    response = await client.fetchImpl(url, {
      headers: { "User-Agent": client.userAgent },
      signal: controller.signal,
    });
  } catch (error) {
    throw new PolyHavenApiError(`Download failed (${apiMessage(error)}): ${url}`, { cause: error });
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    throw new PolyHavenApiError(`Download failed with HTTP ${response.status}: ${url}`, {
      status: response.status,
    });
  }
  return Buffer.from(await response.arrayBuffer());
}

/** Lightweight reachability probe used by healthCheck. */
export async function pingApi(client: PolyHavenClient): Promise<void> {
  const response = await get(client, "/");
  if (!response.ok) {
    throw new PolyHavenApiError(`API root returned HTTP ${response.status}.`, {
      status: response.status,
    });
  }
}

function resolutionRank(name: string): number {
  const match = /^(\d+)k$/i.exec(name);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

/** Wanted resolution, or the smallest available (preferring 1k when present). */
export function pickResolution(available: string[], wanted?: string): string {
  if (wanted) {
    const hit = available.find((name) => name.toLowerCase() === wanted.toLowerCase());
    if (!hit) {
      throw new RequestError(
        "unknown-resolution",
        `Resolution "${wanted}" is not available (have: ${available.join(", ") || "none"}).`,
        `Pass params.resolution as one of: ${available.join(", ") || "none"}.`,
      );
    }
    return hit;
  }
  const ranked = [...available].sort((a, b) => resolutionRank(a) - resolutionRank(b));
  const smallest = ranked[0];
  if (!smallest) {
    throw new RequestError("unknown-resolution", "The asset offers no resolutions.", "Pick another asset.");
  }
  return smallest;
}

const GEOMETRY_SECTIONS = new Set(["blend", "gltf", "fbx", "obj", "usd", "usdz", "dae", "stl", "mtlx"]);

/** Texture map: explicit `wanted` wins, else the diffuse/albedo map. Never a geometry section. */
export function pickTextureMap(sections: string[], wanted?: string): string {
  if (wanted) {
    const hit = sections.find((name) => name.toLowerCase() === wanted.toLowerCase());
    if (!hit) {
      throw new RequestError(
        "map-not-found",
        `Map "${wanted}" is not available (have: ${sections.join(", ") || "none"}).`,
        `Pass params.map as one of: ${sections.join(", ") || "none"}.`,
      );
    }
    return hit;
  }
  const maps = sections.filter((name) => !GEOMETRY_SECTIONS.has(name.toLowerCase()));
  const diffuse = maps.find((name) => /diffuse|albedo|base.?color/i.test(name));
  if (diffuse) {
    return diffuse;
  }
  throw new RequestError(
    "map-not-found",
    `No diffuse map found (maps: ${maps.join(", ") || "none"}).`,
    `Pass params.map explicitly, one of: ${maps.join(", ") || "none"}.`,
  );
}

/** Format entry within one resolution record, with an evidence-led error when missing. */
export function pickFormat(
  formats: Record<string, PolyHavenFileRef>,
  wanted: string,
  kind: string,
): PolyHavenFileRef {
  const hit = formats[wanted] ?? formats[wanted.toLowerCase()];
  if (hit) {
    return hit;
  }
  const available = Object.keys(formats).join(", ") || "none";
  throw new RequestError(
    "unsupported-format",
    `${kind} is not served as "${wanted}" by this asset (have: ${available}).`,
    `Request outputFormat as one of: ${available}.`,
  );
}
