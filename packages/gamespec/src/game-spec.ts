import { z } from "zod";

import { AssetRequirementSchema } from "./asset-requirement.js";
import { LabExpectationSchema, LabStepSchema } from "./lab.js";

const KebabCaseSchema = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

const ViewportSchema = z.strictObject({
  width: z.number().positive(),
  height: z.number().positive(),
  scaleMode: z.enum(["fit", "resize"]),
});

const ControlsEntrySchema = z.strictObject({
  action: z.string().min(1),
  inputs: z.array(z.string()),
});

const EntitySchema = z.strictObject({
  id: z.string().min(1),
  kind: z.enum(["player", "npc", "resource", "hazard", "prop", "tile"]),
  components: z.array(z.string()),
  assetRef: z.string().min(1).optional(),
});

const MechanicSchema = z.strictObject({
  id: z.string().min(1),
  description: z.string().min(1),
  parameters: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])),
});

const SystemSchema = z.strictObject({
  id: z.string().min(1),
  description: z.string().min(1),
  reads: z.array(z.string()),
  writes: z.array(z.string()),
});

const SceneSchema = z.strictObject({
  id: z.string().min(1),
  purpose: z.string().min(1),
  entities: z.array(z.string()),
});

const PerformanceSchema = z.strictObject({
  targetFps: z.number().positive(),
  maxBundleKb: z.number().positive(),
});

export const SpecTestSchema = z.strictObject({
  id: z.string().min(1),
  description: z.string().min(1),
  steps: z.array(LabStepSchema),
  expect: z.array(LabExpectationSchema),
});

export const GameSpecSchema = z.strictObject({
  schemaVersion: z.literal(1),
  id: KebabCaseSchema,
  title: z.string().min(1),
  concept: z.string().min(1),
  engine: z.literal("phaser"),
  viewport: ViewportSchema,
  coreLoop: z.array(z.string()),
  controls: z.array(ControlsEntrySchema),
  entities: z.array(EntitySchema),
  mechanics: z.array(MechanicSchema),
  systems: z.array(SystemSchema),
  scenes: z.array(SceneSchema),
  assetRequirements: z.array(AssetRequirementSchema),
  artDirectionRef: z.string().min(1),
  performance: PerformanceSchema,
  tests: z.array(SpecTestSchema),
});

export type SpecTest = z.infer<typeof SpecTestSchema>;
export type GameSpec = z.infer<typeof GameSpecSchema>;
