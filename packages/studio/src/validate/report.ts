export interface ValidationIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
  location?: string;
  fix: string;
}

export interface ValidationReport {
  assetPath: string;
  kind: "image" | "glb" | "audio";
  passed: boolean;
  issues: ValidationIssue[];
  stats: Record<string, unknown>;
}
