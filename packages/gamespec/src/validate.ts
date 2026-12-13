import { GameSpecSchema, type GameSpec } from "./game-spec.js";

export interface SpecIssue {
  path: string;
  message: string;
  fix: string;
}

export type ValidateGameSpecResult =
  | { ok: true; spec: GameSpec }
  | { ok: false; errors: SpecIssue[] };

interface ZodIssueLike {
  code: string;
  path: PropertyKey[];
  message: string;
  discriminator?: unknown;
  expected?: unknown;
  keys?: unknown;
  minimum?: unknown;
  options?: unknown;
  origin?: unknown;
  received?: unknown;
  values?: unknown;
}

function formatPath(path: PropertyKey[]): string {
  return path.map((segment) => String(segment)).join(".");
}

function stringList(value: unknown): string {
  if (!Array.isArray(value)) {
    return "";
  }
  return value.map((item) => JSON.stringify(item)).join(", ");
}

function fixForSchemaIssue(issue: ZodIssueLike): string {
  const path = formatPath(issue.path);
  const at = path === "" ? "the top level" : `"${path}"`;
  switch (issue.code) {
    case "invalid_type": {
      if (issue.received === undefined || issue.received === "undefined") {
        return `Add the missing field ${at} (expected ${String(issue.expected)}).`;
      }
      return `Change ${at} to ${String(issue.expected)} (received ${String(issue.received)}).`;
    }
    case "invalid_value": {
      return `Set ${at} to one of: ${stringList(issue.values)}.`;
    }
    case "invalid_format": {
      if (path === "id") {
        return `Change "id" to kebab-case (lowercase letters, numbers, dashes), e.g. "my-game".`;
      }
      return `Change ${at} to the required format.`;
    }
    case "unrecognized_keys": {
      return `Remove the unexpected key(s) ${stringList(issue.keys)} at ${at} (check for typos).`;
    }
    case "invalid_union": {
      if (typeof issue.discriminator === "string" && Array.isArray(issue.options)) {
        return `Set "${issue.discriminator}" at ${at} to one of: ${stringList(issue.options)}.`;
      }
      return `Update ${at} (${issue.message}).`;
    }
    case "too_small": {
      if (issue.origin === "array") {
        return `Add more items to ${at} (needs at least ${String(issue.minimum)}).`;
      }
      if (issue.origin === "string") {
        return `${at} must not be empty.`;
      }
      return `Increase ${at} (${issue.message}).`;
    }
    case "too_big": {
      return `Reduce ${at} (${issue.message}).`;
    }
    default: {
      return `Update ${at} (${issue.message}).`;
    }
  }
}

function schemaIssueToSpecIssue(issue: ZodIssueLike): SpecIssue {
  return {
    path: formatPath(issue.path),
    message: issue.message,
    fix: fixForSchemaIssue(issue),
  };
}

interface IdEntry {
  id: string;
  index: number;
}

function findDuplicates(entries: IdEntry[]): { first: number; second: number; id: string }[] {
  const seen = new Map<string, number>();
  const duplicates: { first: number; second: number; id: string }[] = [];
  for (const entry of entries) {
    const first = seen.get(entry.id);
    if (first === undefined) {
      seen.set(entry.id, entry.index);
    } else {
      duplicates.push({ first, second: entry.index, id: entry.id });
    }
  }
  return duplicates;
}

function checkIdUniqueness(
  collection: string,
  label: string,
  entries: IdEntry[],
): SpecIssue[] {
  return findDuplicates(entries).map(({ first, second, id }) => ({
    path: `${collection}.${second}.id`,
    message: `Duplicate ${label} id "${id}" (first used at ${collection}.${first}.id).`,
    fix: `Rename one of them so every ${label} id is unique.`,
  }));
}

function checkCrossReferences(spec: GameSpec): SpecIssue[] {
  const errors: SpecIssue[] = [];
  const entityIds = new Set(spec.entities.map((entity) => entity.id));
  const assetIds = new Set(spec.assetRequirements.map((asset) => asset.id));
  const assetChoices = [...assetIds].map((id) => `"${id}"`).join(", ");

  spec.entities.forEach((entity, index) => {
    if (entity.assetRef !== undefined && !assetIds.has(entity.assetRef)) {
      errors.push({
        path: `entities.${index}.assetRef`,
        message: `Entity "${entity.id}" references unknown asset "${entity.assetRef}".`,
        fix:
          assetIds.size > 0
            ? `Add an asset requirement with id "${entity.assetRef}" to assetRequirements, or change assetRef to one of: ${assetChoices}.`
            : `Add an asset requirement with id "${entity.assetRef}" to assetRequirements (none are defined yet).`,
      });
    }
  });

  spec.scenes.forEach((scene, sceneIndex) => {
    scene.entities.forEach((entityId, entityIndex) => {
      if (!entityIds.has(entityId)) {
        errors.push({
          path: `scenes.${sceneIndex}.entities.${entityIndex}`,
          message: `Scene "${scene.id}" lists unknown entity "${entityId}".`,
          fix: `Add an entity with id "${entityId}" to entities, or remove it from the scene.`,
        });
      }
    });
  });

  spec.systems.forEach((system, index) => {
    if (system.reads.length === 0) {
      errors.push({
        path: `systems.${index}.reads`,
        message: `System "${system.id}" has an empty "reads" array.`,
        fix: `List at least one state key the "${system.id}" system reads in systems.${index}.reads.`,
      });
    }
    if (system.writes.length === 0) {
      errors.push({
        path: `systems.${index}.writes`,
        message: `System "${system.id}" has an empty "writes" array.`,
        fix: `List at least one state key the "${system.id}" system writes in systems.${index}.writes.`,
      });
    }
  });

  errors.push(
    ...checkIdUniqueness(
      "entities",
      "entity",
      spec.entities.map((entity, index) => ({ id: entity.id, index })),
    ),
    ...checkIdUniqueness(
      "mechanics",
      "mechanic",
      spec.mechanics.map((mechanic, index) => ({ id: mechanic.id, index })),
    ),
    ...checkIdUniqueness(
      "systems",
      "system",
      spec.systems.map((system, index) => ({ id: system.id, index })),
    ),
    ...checkIdUniqueness(
      "scenes",
      "scene",
      spec.scenes.map((scene, index) => ({ id: scene.id, index })),
    ),
    ...checkIdUniqueness(
      "assetRequirements",
      "asset-requirement",
      spec.assetRequirements.map((asset, index) => ({ id: asset.id, index })),
    ),
    ...checkIdUniqueness(
      "tests",
      "test",
      spec.tests.map((item, index) => ({ id: item.id, index })),
    ),
  );

  return errors;
}

export function validateGameSpec(input: unknown): ValidateGameSpecResult {
  const parsed = GameSpecSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((issue) => schemaIssueToSpecIssue(issue)),
    };
  }
  const errors = checkCrossReferences(parsed.data);
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, spec: parsed.data };
}
