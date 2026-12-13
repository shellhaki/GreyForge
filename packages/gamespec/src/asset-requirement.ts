import { z } from "zod";

export const AssetTypeSchema = z.enum([
  "sprite",
  "spritesheet",
  "tileset",
  "model3d",
  "texture",
  "audio",
  "ui",
]);

export const AssetConstraintsSchema = z.strictObject({
  maxPolys: z.number().optional(),
  maxTextureSize: z.number().optional(),
  frameSize: z.tuple([z.number(), z.number()]).optional(),
  formats: z.array(z.string()).optional(),
});

export const AssetRequirementSchema = z.strictObject({
  id: z.string().min(1),
  type: AssetTypeSchema,
  description: z.string().min(1),
  constraints: AssetConstraintsSchema,
});

export type AssetType = z.infer<typeof AssetTypeSchema>;
export type AssetConstraints = z.infer<typeof AssetConstraintsSchema>;
export type AssetRequirement = z.infer<typeof AssetRequirementSchema>;
