import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "bun:test";

const testDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = dirname(testDir);
const scriptPath = join(repoRoot, "scripts", "check-deps.mjs");

function writePackage(root: string, dir: string, name: string, deps: Record<string, string>): void {
  const pkgDir = join(root, "packages", dir);
  mkdirSync(pkgDir, { recursive: true });
  writeFileSync(
    join(pkgDir, "package.json"),
    `${JSON.stringify({ name, version: "0.0.0", dependencies: deps }, null, 2)}\n`,
  );
}

function runCheck(root: string): { ok: boolean; output: string } {
  try {
    const stdout = execFileSync(process.execPath, [scriptPath, root], { encoding: "utf8" });
    return { ok: true, output: stdout };
  } catch (err) {
    const output = `${(err as { stdout?: unknown }).stdout ?? ""}${(err as { stderr?: unknown }).stderr ?? ""}`;
    return { ok: false, output };
  }
}

function withTempRepo(body: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "greyforge-deps-"));
  try {
    body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("check-deps", () => {
  test("passes on the real repo", () => {
    const result = runCheck(repoRoot);
    expect(result.ok).toBe(true);
    expect(result.output).toContain("no violations");
  });

  test("rejects a fixture with a forbidden dependency, naming package and import", () => {
    withTempRepo((root) => {
      writePackage(root, "studio", "@greyforge/studio", { "@greyforge/cli": "workspace:*" });
      const result = runCheck(root);
      expect(result.ok).toBe(false);
      expect(result.output).toContain("@greyforge/studio");
      expect(result.output).toContain("@greyforge/cli");
      expect(result.output).toContain("Fix:");
    });
  });

  test("passes on a compliant fixture", () => {
    withTempRepo((root) => {
      writePackage(root, "gamespec", "@greyforge/gamespec", {});
      writePackage(root, "studio", "@greyforge/studio", { "@greyforge/gamespec": "workspace:*" });
      const result = runCheck(root);
      expect(result.ok).toBe(true);
      expect(result.output).toContain("no violations");
    });
  });

  test("rejects an unknown package with internal dependencies", () => {
    withTempRepo((root) => {
      writePackage(root, "mystery", "@greyforge/mystery", { "@greyforge/gamespec": "workspace:*" });
      const result = runCheck(root);
      expect(result.ok).toBe(false);
      expect(result.output).toContain("@greyforge/mystery");
      expect(result.output).toContain("allow-list");
    });
  });

  test("rejects invalid JSON with an actionable message", () => {
    withTempRepo((root) => {
      const pkgDir = join(root, "packages", "broken");
      mkdirSync(pkgDir, { recursive: true });
      writeFileSync(join(pkgDir, "package.json"), "{ not json\n");
      const result = runCheck(root);
      expect(result.ok).toBe(false);
      expect(result.output).toContain("not valid JSON");
      expect(result.output).toContain("Fix:");
    });
  });
});
