import { z } from "zod";

export const LabStepSchema = z.discriminatedUnion("do", [
  z.strictObject({ do: z.literal("wait"), ms: z.number() }),
  z.strictObject({ do: z.literal("press"), key: z.string(), holdMs: z.number().optional() }),
  z.strictObject({ do: z.literal("click"), x: z.number(), y: z.number() }),
  z.strictObject({ do: z.literal("screenshot"), name: z.string() }),
  z.strictObject({ do: z.literal("evalState"), name: z.string() }),
]);

export const LabExpectationSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("noConsoleErrors") }),
  z.strictObject({ kind: z.literal("stateEquals"), path: z.string(), value: z.unknown() }),
  z.strictObject({ kind: z.literal("stateChanged"), path: z.string() }),
  z.strictObject({ kind: z.literal("minFps"), value: z.number() }),
]);

export type LabStep = z.infer<typeof LabStepSchema>;
export type LabExpectation = z.infer<typeof LabExpectationSchema>;
