#!/usr/bin/env node
/**
 * paths smoke: a project's own brain/ folder must not hide turbo's packaged corpus.
 * Run: node src/cli/foreign-brain.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brainDir } from "../../dist/cli/paths.js";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "dist", "cli", "index.js");
const dir = mkdtempSync(join(tmpdir(), "turbo-foreign-brain-"));
mkdirSync(join(dir, "brain"));
writeFileSync(join(dir, "brain", "notes.md"), "# my own notes\n", "utf8");

const r = spawnSync(process.execPath, [CLI, "explain", "P-04", "--json"], { cwd: dir, encoding: "utf8" });
assert.equal(r.status, 0, `explain must find P-04: ${r.stderr}`);
assert.equal(JSON.parse(r.stdout).id, "P-04");

// Control: a folder that holds turbo's own corpus files is still preferred.
writeFileSync(join(dir, "brain", "TOOL-MATRIX.md"), "| **Hono** | **4.12.25** | default |\n", "utf8");
writeFileSync(join(dir, "brain", "MOC - turbo.md"), "# MOC — turbo\n", "utf8");
assert.equal(brainDir(dir), join(dir, "brain"));

process.stdout.write("✓ foreign-brain smoke PASS\n");
