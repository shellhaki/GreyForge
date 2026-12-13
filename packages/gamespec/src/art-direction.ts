import { z } from "zod";

export const HexColorSchema = z
  .string()
  .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);

export const ArtDirectionSchema = z.strictObject({
  schemaVersion: z.literal(1),
  style: z.string().min(1),
  palette: z.array(HexColorSchema).min(4).max(12),
  lighting: z.string().min(1),
  geometryStyle: z.string().min(1).optional(),
  materialNotes: z.string().min(1).optional(),
  proportions: z.string().min(1).optional(),
  referenceImages: z.array(z.string()),
  approvedAssets: z.array(z.string()),
  constraints: z.array(z.string()),
});

export type ArtDirection = z.infer<typeof ArtDirectionSchema>;
