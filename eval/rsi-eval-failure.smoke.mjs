#!/usr/bin/env node
/**
 * RSI smoke: a failed eval with a stderr line must fail the RSI run, never count as "pending".
 * Runs a copy of the real engine in a temp repo with a stub CLI and a stub oracle (no network, no build).
 * Run: node eval/rsi-eval-failure.smoke.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = mkdtempSync(join(tmpdir(), "turbo-rsi-smoke-"));

/** Run the engine with a stub CLI whose `eval` command runs `evalBody`. */
function runEngine(evalBody) {
  writeFileSync(
    join(root, "dist", "cli", "index.js"),
    `const cmd = process.argv[2];
if (cmd === "eval") {
  ${evalBody}
} else {
  process.stdout.write(JSON.stringify({ ok: true, findings: [] }));
}
`,
  );
  return spawnSync(process.execPath, [join(root, "workflows", "rsi.workflow.js"), "--deterministic"], {
    encoding: "utf8",
  });
}

try {
  for (const d of ["workflows", "brain", "dist/cli", "dist/audit"]) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  writeFileSync(join(root, "brain", "TOOL-MATRIX.md"), "| **Hono** | **4.12.25** |\n");
  copyFileSync(join(REPO, "workflows", "rsi.workflow.js"), join(root, "workflows", "rsi.workflow.js"));
  writeFileSync(
    join(root, "dist", "audit", "version-oracle.js"),
    `export async function runVersionCheck() {
  return { online: false, eolRuntimes: [], findings: [{ pkg: "hono", status: "vulnerable" }] };
}
`,
  );

  const green = runEngine(`process.stdout.write(JSON.stringify({ ok: true }));`);
  assert.equal(green.status, 0, `a green eval must pass:\n${green.stdout}${green.stderr}`);

  const red = runEngine(
    `process.stdout.write(JSON.stringify({ ok: false, failed: 1 }) + "\\n");
  process.stderr.write("[run-logger] could not append run record\\n");
  process.exitCode = 1;`,
  );
  assert.notEqual(red.status, 0, `a failed eval must fail the RSI run:\n${red.stdout}`);
  assert.match(red.stdout, /run-eval-pyramid \(turbo eval\) — error/);
  process.stdout.write("✓ a failed eval fails the RSI run\n");
} finally {
  rmSync(root, { recursive: true, force: true });
}
