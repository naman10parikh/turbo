#!/usr/bin/env node
/**
 * api smoke: regenerating a service must never delete the spec it is generated from.
 * Run: node src/cli/commands/api-spec-in-out.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const CLI = join(REPO, "dist", "cli", "index.js");
const FIXTURE = join(REPO, "eval", "fixtures", "petstore.openapi.json");

const dir = mkdtempSync(join(tmpdir(), "turbo-api-spec-"));
const out = join(dir, "svc");
const api = (spec) =>
  spawnSync(process.execPath, [CLI, "api", "--spec", spec, "--out", out, "--json"], { cwd: dir, encoding: "utf8" });

assert.equal(api(FIXTURE).status, 0, "the first generate must pass");

const inside = join(out, "openapi.json");
copyFileSync(FIXTURE, inside);
const r = api(inside);
assert.ok(existsSync(inside), "the spec inside --out must survive");
assert.equal(r.status, 1, "a spec inside --out must be refused");
assert.equal(JSON.parse(r.stdout).ok, false);

// Another spec does not make it right to delete the one inside.
assert.equal(api(FIXTURE).status, 1, "a file that a person put inside --out must be kept");
assert.ok(existsSync(inside));

// Control: regenerating from a spec outside the tree still works.
rmSync(inside);
assert.equal(api(FIXTURE).status, 0, "regenerating from an outside spec must pass");

process.stdout.write("✓ api spec-in-out smoke PASS\n");
