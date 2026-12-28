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

function exitFor(env, headers, rest) {
  writeFileSync(join(root, ".mcp.json"), JSON.stringify({ mcpServers: { turbo: { command: "node", env, headers, ...rest } } }));
  return spawnSync(process.execPath, [script], { encoding: "utf8" }).status;
}

try {
  assert.equal(exitFor({ API_KEY: "a1b2c3d4e5f6a7b8" }), 1, "a short literal key passed");
  assert.equal(exitFor({ API_TOKEN: "${API_TOKEN:-" + "9f8e7d6c".repeat(5) + "}" }), 1, "a secret fallback passed");
  assert.equal(exitFor({ AWS_SECRET_ACCESS_KEY: "/2aD6DAD0a7bfE+eDebDEcc1" }), 1, "a key that starts like a path passed");
  assert.equal(exitFor({ PGPASSWORD: "hunter2hunter2" }), 1, "a database password passed");
  assert.equal(exitFor({}, { Authorization: "Bearer 9f8e7d6c5b4a" }), 1, "a literal token in a header passed");
  assert.equal(exitFor({}, { Authorization: "Bearer ${X:-9f8e7d6c5b4a}" }), 1, "a token as a header's fallback passed");
  assert.equal(exitFor({}, { Authorization: "Bearer ${API_TOKEN}" }), 0, "a header that holds a ref failed");
  for (const args of [["--api-key", "a1b2c3d4"], ["--apiKey=a1b2c3d4"], ["-e", "DB_PASSWORD=hunter2"], ["--header", "Authorization: Bearer a1b2c3d4"], ["postgresql://me:hunter2@db.example.com/app"]]) {
    assert.equal(exitFor({}, {}, { args }), 1, `a literal credential in args passed: ${args}`);
  }
  for (const url of ["https://mcp.example.com/x?api_key=a1b2c3d4", "https://a1b2c3d4@mcp.example.com/x", "https://me:${P:-hunter2}@mcp.example.com"]) {
    assert.equal(exitFor({}, {}, { url }), 1, `a literal credential in a url passed: ${url}`);
  }
  const args = ["-y", "-p", "github:naman10parikh/turbo", "@scope/pkg@1.2.3", "--api-key", "${API_KEY}", "--token=${T}", "--header", "Authorization: Bearer ${T}", "--key", "--port=3000", "git+ssh://git@github.com/a/b", "postgresql://${U}:${P}@db/app"];
  assert.equal(exitFor({}, {}, { args, url: "https://${U}:${P}@mcp.example.com/x?api_key=${API_KEY}&limit=5" }), 0, "clean args and url failed");
  const clean = { API_KEY: "${API_KEY}", VAULT_PATH: "./brain", MAX_TOKENS: "4096", PORT: "${PORT:-3000}" };
  assert.equal(exitFor(clean), 0, "clean config failed");
} finally {
  rmSync(root, { recursive: true, force: true });
}

process.stdout.write("✓ mcp-env-refs smoke PASS\n");
