#!/usr/bin/env bun
// scripts/check-deps.mjs — enforce the docs/architecture.md dependency rules
// at the package.json level.
//
// Usage: bun scripts/check-deps.mjs [repoRoot]
// Exit 0 when every packages/*/package.json only depends on allowed workspace
// packages; exit 1 with one actionable message per violation otherwise.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Allow-list: workspace package -> workspace packages it may depend on.
// Mirrors docs/architecture.md. Note: mcp may depend on cli ONLY to reuse
// cli's operations as MCP tools (see M7-T2); nothing else may depend on cli,
// and nothing may depend on mcp or gamekit.
const ALLOWED = {
  "@greyforge/gamespec": [],
  "@greyforge/studio": ["@greyforge/gamespec"],
  "@greyforge/gamekit": ["@greyforge/gamespec"],
  "@greyforge/gamelab": ["@greyforge/gamespec"],
  "@greyforge/cli": ["@greyforge/gamespec", "@greyforge/studio", "@greyforge/gamelab"],
  "@greyforge/mcp": [
    "@greyforge/cli",
    "@greyforge/gamespec",
    "@greyforge/studio",
    "@greyforge/gamelab",
  ],
};

const DEP_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
];

function internalDeps(manifest) {
  const found = new Set();
  for (const field of DEP_FIELDS) {
    const deps = manifest[field] ?? {};
    for (const name of Object.keys(deps)) {
      if (name === "@greyforge" || name.startsWith("@greyforge/")) {
        found.add(name);
      }
    }
  }
  return [...found].sort();
}

function violationMessage(pkgName, badDep, manifestRelPath, known) {
  const allowed = known ? ALLOWED[pkgName] : [];
  const lines = [
    `${pkgName} depends on ${badDep}, which violates docs/architecture.md.`,
    `Allowed internal dependencies for ${pkgName}: ${allowed.length > 0 ? allowed.join(", ") : "(none)"}.`,
    `Fix: remove "${badDep}" from ${manifestRelPath}. If the architecture intentionally changed, update the allow-list in scripts/check-deps.mjs and docs/architecture.md together.`,
  ];
  if (!known) {
    lines.push(
      `Note: ${pkgName} is not in the allow-list. If it is a new package, add it to ALLOWED in scripts/check-deps.mjs.`,
    );
  }
  return lines.join("\n");
}

function checkManifest(manifestPath, manifestRelPath) {
  const violations = [];
  let raw;
  try {
    raw = readFileSync(manifestPath, "utf8");
  } catch (err) {
    return [`Cannot read ${manifestRelPath}: ${err.message}. Fix: restore the file, then re-run.`];
  }
  let manifest;
  try {
    manifest = JSON.parse(raw);
  } catch (err) {
    return [
      `${manifestRelPath} is not valid JSON: ${err.message}. Fix: repair the JSON syntax, then re-run bun run check:deps.`,
    ];
  }
  const pkgName = manifest.name ?? `<unnamed package at ${manifestRelPath}>`;
  const known = pkgName in ALLOWED;
  const allowed = known ? ALLOWED[pkgName] : [];
  for (const dep of internalDeps(manifest)) {
    if (!allowed.includes(dep)) {
      violations.push(violationMessage(pkgName, dep, manifestRelPath, known));
    }
  }
  return violations;
}

function main() {
  const selfDir = dirname(fileURLToPath(import.meta.url));
  const root = process.argv[2] ?? dirname(selfDir);
  const packagesDir = join(root, "packages");
  if (!existsSync(packagesDir)) {
    console.log(`check-deps: no packages/ directory at ${packagesDir}, nothing to check.`);
    return 0;
  }
  const entries = readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const violations = [];
  let checked = 0;
  for (const entry of entries) {
    const manifestPath = join(packagesDir, entry, "package.json");
    if (!existsSync(manifestPath)) {
      continue;
    }
    checked += 1;
    violations.push(...checkManifest(manifestPath, `packages/${entry}/package.json`));
  }
  if (violations.length > 0) {
    for (const message of violations) {
      console.error(`${message}\n`);
    }
    console.error(`check-deps: ${violations.length} violation(s) in ${checked} package(s).`);
    return 1;
  }
  console.log(`check-deps: ${checked} package(s) checked, no violations.`);
  return 0;
}

process.exit(main());
