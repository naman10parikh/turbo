#!/usr/bin/env node
/**
 * serve-refresh smoke — serve.sh rebuilds an out-of-date eval cache and never keeps a failed setup.
 * Runs a copy of serve.sh in a throwaway tree with a stub CLI and a stub server that exits at once.
 * spawnSync returns only when the background warm-up has closed the pipes too, so there is no race.
 * Run: node eval/serve-refresh.smoke.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = mkdtempSync(join(tmpdir(), "turbo-serve-"));
for (const dir of ["scripts", "dist/cli", "brain", "eval/fixtures", "web"]) mkdirSync(join(root, dir), { recursive: true });
copyFileSync(join(here, "..", "scripts", "serve.sh"), join(root, "scripts", "serve.sh"));
writeFileSync(join(root, "web", "server.mjs"), "");
writeFileSync(
  join(root, "dist", "cli", "index.js"),
  'process.stdout.write(require("node:fs").readFileSync("answer.json", "utf8"));\n',
);
const cache = join(root, "eval", "eval-result.json");

function serve(answer) {
  writeFileSync(join(root, "answer.json"), JSON.stringify(answer, null, 2) + "\n");
  const r = spawnSync("bash", [join(root, "scripts", "serve.sh")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
}
const cachedPassed = () => JSON.parse(readFileSync(cache, "utf8")).passed;

try {
  // 1) The setup failed and no task ran: nothing may be cached.
  serve({ ok: false, total: 0, passed: 0, failed: 0, tasks: [], error: "npm install failed" });
  assert.equal(existsSync(cache), false, "a failed setup was cached as a result");

  // 2) A cache older than the built CLI is rebuilt.
  writeFileSync(cache, JSON.stringify({ ok: true, passed: 13 }));
  utimesSync(cache, 1_000_000_000, 1_000_000_000);
  serve({ ok: false, passed: 12 });
  assert.equal(cachedPassed(), 12, "an out-of-date cache was kept");

  // 3) Control: a cache newer than everything is left alone.
  const later = Date.now() / 1000 + 3600;
  utimesSync(cache, later, later);
  serve({ ok: true, passed: 1 });
  assert.equal(cachedPassed(), 12, "a fresh cache was rebuilt");
} finally {
  rmSync(root, { recursive: true, force: true });
}

process.stdout.write("✓ serve-refresh smoke PASS\n");
