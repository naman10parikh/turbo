#!/usr/bin/env node
/**
 * mcp-env-refs smoke — a short secret or a secret fallback in .mcp.json must fail the check.
 * Runs a copy of the script against a throwaway .mcp.json. All values here are made up.
 * Run: node src/audit/mcp-env-refs.smoke.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = mkdtempSync(join(tmpdir(), "turbo-mcp-env-"));
mkdirSync(join(root, "scripts"));
const script = join(root, "scripts", "check-mcp-env-refs.mjs");
copyFileSync(join(here, "..", "..", "scripts", "check-mcp-env-refs.mjs"), script);

function exitFor(env) {
  writeFileSync(join(root, ".mcp.json"), JSON.stringify({ mcpServers: { turbo: { command: "node", env } } }));
  return spawnSync(process.execPath, [script], { encoding: "utf8" }).status;
}

try {
  assert.equal(exitFor({ API_KEY: "a1b2c3d4e5f6a7b8" }), 1, "a short literal key passed");
  assert.equal(exitFor({ API_TOKEN: "${API_TOKEN:-" + "9f8e7d6c".repeat(5) + "}" }), 1, "a secret fallback passed");
  const clean = { API_KEY: "${API_KEY}", VAULT_PATH: "./brain", MAX_TOKENS: "4096", PORT: "${PORT:-3000}" };
  assert.equal(exitFor(clean), 0, "clean config failed");
} finally {
  rmSync(root, { recursive: true, force: true });
}

process.stdout.write("✓ mcp-env-refs smoke PASS\n");
