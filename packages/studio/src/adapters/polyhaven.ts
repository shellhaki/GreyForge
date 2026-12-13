import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { z } from "zod";

import type { AssetRequest, AssetResult, ToolAdapter, ToolDescriptor, ToolHealth } from "../tool.js";
import { validateImage } from "../validate/image.js";
import {
  POLYHAVEN_API_BASE,
  POLYHAVEN_ASSET_URL_BASE,
  POLYHAVEN_LICENCE_URL,
  POLYHAVEN_USER_AGENT,
  RequestError,
  pingApi,
  type PolyHavenClient,
} from "./polyhaven-api.js";
import { downloadOne, type DownloadedFile } from "./polyhaven-fetch.js";
import {
  CAPABILITY_TYPES,
  loadFiles,
  planHdri,
  planModel,
  planTexture,
  readMaxBytes,
  resolveSlug,
  type Capability,
  type DownloadPlan,
} from "./polyhaven-plan.js";

const DESCRIPTOR: ToolDescriptor = {
  id: "polyhaven",
  name: "Poly Haven",
  description:
    "Free CC0 library of 3D models, textures and HDRIs, fetched through the public Poly Haven REST API.",
  capabilities: ["model3d.fetch", "texture.fetch", "hdri.fetch"],
  inputFormats: [],
  outputFormats: ["gltf", "bin", "png", "jpg", "hdr", "exr"],
  interface: "rest",
  install: {
    instructions:
      "No installation needed — the adapter calls the public Poly Haven API over HTTPS, sending a GreyForge User-Agent header as the API terms require.",
  },
  requirements: { gpu: false, network: true, apiKey: false },
  pricing: "free",
  licence: { name: "CC0-1.0", commercialUse: "yes" },
  platforms: ["linux", "macos", "windows"],
  verification: "verified",
};

export interface PolyHavenAdapterOptions {
  apiBase?: string;
  fetchImpl?: typeof fetch;
  cacheDir?: string;
  userAgent?: string;
  timeoutMs?: number;
}

function fail(code: string, message: string, fix?: string): AssetResult {
  return { ok: false, errors: [{ code, message, fix }] };
}

const GltfBundleSchema = z.object({
  asset: z.object({ version: z.string() }).optional(),
  buffers: z.array(z.object({ uri: z.string().optional() })).optional(),
  images: z.array(z.object({ uri: z.string().optional() })).optional(),
});

/** The .gltf parses, is 2.x, and every external ref resolves to a downloaded file. */
function validateModelBundle(outputDir: string, gltfRelPath: string): Record<string, unknown> {
  const gltfPath = resolve(outputDir, gltfRelPath);
  let parsed: z.infer<typeof GltfBundleSchema>;
  try {
    parsed = GltfBundleSchema.parse(JSON.parse(readFileSync(gltfPath, "utf8")) as unknown);
  } catch (error) {
    throw new RequestError(
      "validation-failed",
      `Downloaded "${gltfRelPath}" is not a valid glTF 2.0 document.`,
      "Try another asset — this one's model file is malformed.",
      { cause: error },
    );
  }
  if (!parsed.asset || !parsed.asset.version.startsWith("2")) {
    throw new RequestError(
      "validation-failed",
      `Downloaded "${gltfRelPath}" is not glTF 2.x (version: ${parsed.asset?.version ?? "missing"}).`,
      "Try another asset — this one is not glTF 2.0.",
    );
  }
  const refs = [
    ...(parsed.buffers ?? []).map((buffer) => buffer.uri),
    ...(parsed.images ?? []).map((image) => image.uri),
  ].filter((uri): uri is string => typeof uri === "string" && !uri.startsWith("data:"));
  const missing = refs.filter((uri) => {
    const target = resolve(dirname(gltfPath), uri);
    return !existsSync(target) || statSync(target).size === 0;
  });
  if (missing.length > 0) {
    throw new RequestError(
      "validation-failed",
      `Model bundle is incomplete; missing: ${missing.join(", ")}.`,
      "Re-run the fetch — a texture or buffer download may have been skipped.",
    );
  }
  return { kind: "model-bundle", gltf: gltfRelPath, refsResolved: refs.length };
}

/** Textures must pass the repo's image validator (PNG/WebP, budgets, alpha rules). */
async function validateTextureFile(filePath: string): Promise<Record<string, unknown>> {
  const report = await validateImage(filePath);
  if (report.passed) {
    return { kind: "image", stats: report.stats };
  }
  const errors = report.issues.filter((issue) => issue.severity === "error");
  const summary = errors.map((issue) => `[${issue.code}] ${issue.message}`).join(" | ");
  throw new RequestError(
    "validation-failed",
    `Downloaded texture failed image validation: ${summary}`,
    errors[0]?.fix ?? "Fetch the texture as PNG instead.",
  );
}

/** HDRIs carry no pixels sharp can read, so verify format magic bytes instead. */
function validateHdriFile(filePath: string, format: string): Record<string, unknown> {
  const head = readFileSync(filePath).subarray(0, 12);
  const magicOk =
    format === "hdr"
      ? head.subarray(0, 10).toString("ascii") === "#?RADIANCE"
      : head[0] === 0x76 && head[1] === 0x2f && head[2] === 0x31 && head[3] === 0x01;
  if (!magicOk) {
    throw new RequestError(
      "validation-failed",
      `Downloaded "${basename(filePath)}" is not a valid .${format} file (bad magic bytes).`,
      "Re-run the fetch; if it persists, try another HDRI asset.",
    );
  }
  return { kind: "hdri-magic", format, bytes: statSync(filePath).size };
}

async function validatePlan(plan: DownloadPlan, outputDir: string, primary: DownloadedFile) {
  if (plan.kind === "model") {
    return validateModelBundle(outputDir, plan.items[0]?.relPath ?? "");
  }
  if (plan.kind === "texture") {
    return validateTextureFile(primary.path);
  }
  return validateHdriFile(primary.path, plan.format);
}

async function runExecute(client: PolyHavenClient, cacheDir: string, req: AssetRequest): Promise<AssetResult> {
  const started = Date.now();
  if (!(req.capability in CAPABILITY_TYPES)) {
    return fail(
      "unsupported-capability",
      `Poly Haven supports ${Object.keys(CAPABILITY_TYPES).join(", ")} — not "${req.capability}".`,
      "Request one of the supported capabilities.",
    );
  }
  const capability = req.capability as Capability;
  const slug = await resolveSlug(client, capability, req);
  const files = await loadFiles(client, slug);
  const plan =
    capability === "model3d.fetch"
      ? planModel(files, slug, req)
      : capability === "texture.fetch"
        ? planTexture(files, slug, req)
        : planHdri(files, slug, req);
  mkdirSync(resolve(req.outputDir), { recursive: true });
  const maxBytes = readMaxBytes(req.params ?? {});
  const downloaded: DownloadedFile[] = [];
  for (const item of plan.items) {
    downloaded.push(await downloadOne(client, cacheDir, req.outputDir, item, maxBytes));
  }
  const primary = downloaded[0];
  if (!primary) {
    throw new RequestError("download-failed", "The asset offered no files to download.", "Try another asset.");
  }
  const validation = await validatePlan(plan, req.outputDir, primary);
  return {
    ok: true,
    files: downloaded.map((file) => ({ path: file.path, format: file.format })),
    metadata: {
      slug,
      sourceUrl: `${POLYHAVEN_ASSET_URL_BASE}/${slug}`,
      licence: {
        name: "CC0-1.0",
        url: POLYHAVEN_LICENCE_URL,
        attributionRequired: false,
        commercialUse: "yes",
      },
      cached: downloaded.every((file) => file.cached),
      validation,
    },
    durationMs: Date.now() - started,
  };
}

export function createPolyHavenAdapter(options: PolyHavenAdapterOptions = {}): ToolAdapter {
  const client: PolyHavenClient = {
    apiBase: options.apiBase ?? POLYHAVEN_API_BASE,
    fetchImpl: options.fetchImpl ?? globalThis.fetch,
    userAgent: options.userAgent ?? POLYHAVEN_USER_AGENT,
    timeoutMs: options.timeoutMs ?? 60000,
  };
  const cacheDir = options.cacheDir ?? join(homedir(), ".cache", "greyforge", "polyhaven");
  return {
    descriptor: DESCRIPTOR,
    healthCheck: async (): Promise<ToolHealth> => {
      try {
        await pingApi({ ...client, timeoutMs: 8000 });
        return { status: "ok", detail: `Poly Haven API reachable at ${client.apiBase}.` };
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return {
          status: "unavailable",
          detail: `Poly Haven API unreachable: ${detail}`,
          fix: `Check your network connection and that ${client.apiBase} is reachable, then retry.`,
        };
      }
    },
    execute: async (req: AssetRequest): Promise<AssetResult> => {
      try {
        return await runExecute(client, cacheDir, req);
      } catch (error) {
        if (error instanceof RequestError) {
          return fail(error.code, error.message, error.fix);
        }
        const detail = error instanceof Error ? error.message : String(error);
        return fail(
          "internal-error",
          `Poly Haven adapter failed unexpectedly: ${detail}`,
          "Retry the fetch; if it persists, report the request.",
        );
      }
    },
  };
}
