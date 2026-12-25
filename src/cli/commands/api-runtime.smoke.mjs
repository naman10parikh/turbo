#!/usr/bin/env node
/**
 * api smoke: an unknown --runtime must be refused, never built as Node.
 * Run: node src/cli/commands/api-runtime.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const CLI = join(REPO, "dist", "cli", "index.js");
const FIXTURE = join(REPO, "eval", "fixtures", "petstore.openapi.json");
const dir = mkdtempSync(join(tmpdir(), "turbo-api-runtime-"));
const out = join(dir, "svc");
const api = (runtime) =>
  spawnSync(process.execPath, [CLI, "api", "--spec", FIXTURE, "--out", out, "--runtime", runtime, "--json"], {
    cwd: dir,
    encoding: "utf8",
  });

for (const runtime of ["cloudflare", "workers"]) {
  const r = api(runtime);
  assert.equal(r.status, 1, `--runtime ${runtime} must be refused`);
  assert.equal(JSON.parse(r.stdout).ok, false);
  assert.ok(!existsSync(out), "nothing may be written for a refused runtime");
}
assert.equal(api("node").status, 0, "--runtime node must still work");

process.stdout.write("✓ api runtime smoke PASS\n");
