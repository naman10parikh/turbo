#!/usr/bin/env node
/**
 * sibling brain smoke: another harness's brain/ has the same file names as turbo's, and must not
 * replace turbo's packaged corpus.
 * Run: node src/cli/sibling-brain.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brainFile } from "../../dist/cli/paths.js";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "dist", "cli", "index.js");
const dir = mkdtempSync(join(tmpdir(), "turbo-sibling-brain-"));
const brain = join(dir, "brain");
mkdirSync(brain);
writeFileSync(join(brain, "MOC - sibling.md"), "# MOC — sibling\n", "utf8");
writeFileSync(join(brain, "TOOL-MATRIX.md"), "# sibling TOOL-MATRIX\n", "utf8");
writeFileSync(join(brain, "KNOWN-PITFALLS.md"), "## P-04 — a sibling's pitfall\nSIBLING TEXT\n", "utf8");

/** The body `turbo explain P-04` prints when run from the sibling's folder. */
function explainBody() {
  const r = spawnSync(process.execPath, [CLI, "explain", "P-04", "--json"], { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 0, `explain must find P-04: ${r.stderr}`);
  return JSON.parse(r.stdout).body;
}

assert.doesNotMatch(explainBody(), /SIBLING TEXT/, "explain read a sibling harness's brain/");
// `turbo check` finds its matrix through the same lookup.
assert.notEqual(brainFile("TOOL-MATRIX.md", dir), join(brain, "TOOL-MATRIX.md"));

// Control: a copy of turbo's own brain (it carries turbo's index) is still preferred.
writeFileSync(join(brain, "MOC - turbo.md"), "# MOC — turbo\n", "utf8");
assert.match(explainBody(), /SIBLING TEXT/, "a vendored turbo brain/ must still win");

process.stdout.write("✓ sibling-brain smoke PASS\n");
