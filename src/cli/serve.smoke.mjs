#!/usr/bin/env node
/**
 * serve smoke — scripts/serve.sh must rebuild an EMPTY eval cache (left by a warm-up that died).
 * Runs a copy of the script in a temp tree with a stub CLI and a stub server.
 * Run: node src/cli/serve.smoke.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = mkdtempSync(join(tmpdir(), "turbo-serve-"));
for (const d of ["scripts", "dist/cli", "eval", "web"]) mkdirSync(join(dir, d), { recursive: true });
copyFileSync(join(REPO, "scripts", "serve.sh"), join(dir, "scripts", "serve.sh"));
writeFileSync(join(dir, "dist", "cli", "index.js"), "process.stdout.write('{\"ok\":true}');\n", "utf8");
// The stub server waits up to 5s for the background warm-up, then exits.
writeFileSync(
  join(dir, "web", "server.mjs"),
  'import { statSync } from "node:fs";\n' +
    "for (let i = 0; i < 50 && statSync('eval/eval-result.json').size === 0; i++) await new Promise((r) => setTimeout(r, 100));\n",
  "utf8",
);
const cache = join(dir, "eval", "eval-result.json");
writeFileSync(cache, "", "utf8");

const r = spawnSync("bash", [join(dir, "scripts", "serve.sh")], { encoding: "utf8", timeout: 20_000 });
assert.equal(r.status, 0, `serve.sh failed: ${r.stderr}`);
assert.equal(readFileSync(cache, "utf8"), '{"ok":true}', "an empty eval cache was not rebuilt");

process.stdout.write("✓ serve smoke PASS\n");
