#!/usr/bin/env node
/**
 * check smoke — `turbo check` must fail when the matrix yields no pins (nothing was checked).
 * Offline-safe: the npm timeout is 1ms, so it uses the local table.
 * Run: node src/cli/commands/check.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCheck } from "../../../dist/cli/commands/check.js";

const dir = mkdtempSync(join(tmpdir(), "turbo-check-"));
process.chdir(dir); // the run log is written under the CWD

await runCheck({ json: true, timeoutMs: 1, matrix: join(dir, "missing.md") });
const missingCode = process.exitCode;
process.exitCode = undefined;
assert.equal(missingCode, 1, "a missing matrix must exit non-zero");

// Control: a matrix with a readable pin still passes.
const matrix = join(dir, "TOOL-MATRIX.md");
writeFileSync(matrix, "| **Hono** | **99.0.0** | default |\n", "utf8");
await runCheck({ json: true, timeoutMs: 1, matrix });
assert.ok(!process.exitCode, "a readable matrix must not fail");

process.stdout.write("✓ check smoke PASS\n");
