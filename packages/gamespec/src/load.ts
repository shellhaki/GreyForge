import { readFile } from "node:fs/promises";

import { validateGameSpec, type ValidateGameSpecResult } from "./validate.js";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function loadGameSpec(path: string): Promise<ValidateGameSpecResult> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    return {
      ok: false,
      errors: [
        {
          path,
          message: `Cannot read spec file "${path}": ${messageOf(error)}.`,
          fix: `Check that "${path}" exists and is readable, then retry.`,
        },
      ],
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return {
      ok: false,
      errors: [
        {
          path,
          message: `Spec file "${path}" is not valid JSON: ${messageOf(error)}.`,
          fix: `Repair the JSON syntax in "${path}", then retry.`,
        },
      ],
    };
  }
  return validateGameSpec(parsed);
}
