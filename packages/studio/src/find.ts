import type { Registry } from "./registry.js";
import type { ToolAdapter, ToolDescriptor, ToolHealth } from "./tool.js";

export interface FindQuery {
  capability: string;
  outputFormat?: string;
  freeOnly?: boolean;
  noGpu?: boolean;
}

export interface StudioConfig {
  allowPaid?: boolean;
  hasGpu?: boolean;
}

export interface FoundTool {
  tool: ToolDescriptor;
  health: ToolHealth;
  usable: boolean;
  reasons: string[];
}

function isPaid(tool: ToolDescriptor): boolean {
  return tool.pricing === "credits" || tool.pricing === "paid";
}

function tierOf(tool: ToolDescriptor): number {
  if (isPaid(tool)) {
    return 3;
  }
  if (tool.requirements.gpu) {
    return 2;
  }
  if (tool.pricing === "free") {
    return 1;
  }
  return 0;
}

function tierReason(tier: number): string {
  switch (tier) {
    case 0:
      return "healthy local tool";
    case 1:
      return "free asset library";
    case 2:
      return "local generation workflow (gpu available)";
    default:
      return "enabled external provider";
  }
}

async function safeHealthCheck(adapter: ToolAdapter): Promise<ToolHealth> {
  try {
    return await adapter.healthCheck();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { status: "unavailable", detail: `healthCheck threw: ${detail}` };
  }
}

function matches(tool: ToolDescriptor, query: FindQuery): boolean {
  if (!(tool.capabilities as string[]).includes(query.capability)) {
    return false;
  }
  if (query.outputFormat !== undefined) {
    const wanted = query.outputFormat.toLowerCase();
    if (!tool.outputFormats.some((format) => format.toLowerCase() === wanted)) {
      return false;
    }
  }
  if (query.freeOnly === true && isPaid(tool)) {
    return false;
  }
  if (query.noGpu === true && tool.requirements.gpu) {
    return false;
  }
  return true;
}

export async function findTools(
  registry: Registry,
  query: FindQuery,
  config: StudioConfig = {},
): Promise<FoundTool[]> {
  const allowPaid = config.allowPaid ?? false;
  const hasGpu = config.hasGpu ?? false;
  const matched = registry.adapters().filter((adapter) => matches(adapter.descriptor, query));
  const healths = await Promise.all(matched.map((adapter) => safeHealthCheck(adapter)));
  const results = matched.map((adapter, index): FoundTool => {
    const tool = adapter.descriptor;
    const health = healths[index] as ToolHealth;
    const reasons: string[] = [];
    let usable = true;
    if (health.status !== "ok") {
      usable = false;
      reasons.push(
        `unhealthy (${health.status}): ${health.detail}${health.fix === undefined ? "" : ` Fix: ${health.fix}`}`,
      );
    }
    if (isPaid(tool) && !allowPaid) {
      usable = false;
      reasons.push("paid provider not enabled in greyforge.json");
    }
    if (tool.requirements.gpu && !hasGpu) {
      usable = false;
      reasons.push("requires a GPU, but none is available (hasGpu is false)");
    }
    if (usable) {
      reasons.push(tierReason(tierOf(tool)));
    }
    return { tool, health, usable, reasons };
  });
  results.sort(
    (a, b) =>
      tierOf(a.tool) - tierOf(b.tool) ||
      Number(b.usable) - Number(a.usable) ||
      a.tool.id.localeCompare(b.tool.id),
  );
  return results;
}
