#!/usr/bin/env node
/**
 * empty --out smoke: `--out ""` (an unset shell variable) must be refused, never read as the CWD.
 * Run: node src/cli/empty-out.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CLI = join(REPO, "dist", "cli", "index.js");
const SPEC = join(REPO, "eval", "fixtures", "petstore.openapi.json");

for (const command of [["scaffold"], ["api", "--spec", SPEC]]) {
  const dir = mkdtempSync(join(tmpdir(), "turbo-empty-out-"));
  const keep = join(dir, "keep.txt");
  writeFileSync(keep, "my only copy", "utf8");
  const r = spawnSync(process.execPath, [CLI, ...command, "--out", "", "--force", "--json"], { cwd: dir, encoding: "utf8" });
  assert.ok(existsSync(keep), `turbo ${command[0]} --out "" deleted the current directory`);
  assert.notEqual(r.status, 0, `turbo ${command[0]} --out "" must exit non-zero`);
}

process.stdout.write("✓ empty --out smoke PASS\n");
