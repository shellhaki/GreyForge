import {
  CAPABILITY_TAGS,
  ToolDescriptorSchema,
  type ToolAdapter,
  type ToolDescriptor,
} from "./tool.js";

const KNOWN_TAGS = new Set<string>(CAPABILITY_TAGS);

function unknownTags(capabilities: unknown): string[] {
  if (!Array.isArray(capabilities)) {
    return [];
  }
  return capabilities.filter(
    (tag): tag is string => typeof tag === "string" && !KNOWN_TAGS.has(tag),
  );
}

export class Registry {
  #adapters = new Map<string, ToolAdapter>();

  register(adapter: ToolAdapter): void {
    const rawId =
      typeof adapter?.descriptor?.id === "string" ? adapter.descriptor.id : "(missing id)";
    const unknown = unknownTags(adapter?.descriptor?.capabilities);
    if (unknown.length > 0) {
      throw new Error(
        `Tool "${rawId}" uses unknown capability tag(s): ${unknown.join(", ")}. ` +
          `Valid tags: ${CAPABILITY_TAGS.join(", ")}. ` +
          `Fix: use a listed tag, or add a new one via ADR (see docs/interfaces.md).`,
      );
    }
    const parsed = ToolDescriptorSchema.safeParse(adapter?.descriptor);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const where = first === undefined ? "" : ` at "${first.path.join(".")}"`;
      const what = first === undefined ? "invalid descriptor" : first.message;
      throw new Error(
        `Tool "${rawId}" has an invalid descriptor${where}: ${what}. ` +
          `Fix: correct the descriptor to match ToolDescriptorSchema.`,
      );
    }
    if (this.#adapters.has(parsed.data.id)) {
      throw new Error(
        `Tool "${parsed.data.id}" is already registered. ` +
          `Fix: use a different id, or register only once.`,
      );
    }
    this.#adapters.set(parsed.data.id, { ...adapter, descriptor: parsed.data });
  }

  list(): ToolDescriptor[] {
    return [...this.#adapters.values()].map((adapter) => adapter.descriptor);
  }

  adapters(): ToolAdapter[] {
    return [...this.#adapters.values()];
  }
}
