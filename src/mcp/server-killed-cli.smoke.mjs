#!/usr/bin/env node
/**
 * turbo MCP smoke: a CLI child killed by a signal comes back as isError:true, never as a success.
 * Run: node src/mcp/server-killed-cli.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const here = dirname(fileURLToPath(import.meta.url)); // src/mcp
const serverEntry = join(here, "..", "..", "dist", "mcp", "server.js");
const dir = mkdtempSync(join(tmpdir(), "turbo-mcp-killed-"));

// Loaded into the server and its CLI child; it kills only the CLI child.
const preload = join(dir, "kill-cli.cjs");
writeFileSync(
  preload,
  `if (/cli[\\\\/]index\\.js$/.test(process.argv[1] ?? "")) process.kill(process.pid, "SIGKILL");\n`,
  "utf8",
);

const client = new Client({ name: "turbo-mcp-killed-smoke", version: "0.0.0" }, { capabilities: {} });
try {
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverEntry],
      env: { NODE_OPTIONS: `--require ${JSON.stringify(preload)}` },
    }),
  );
  const res = await client.callTool({ name: "explain_pitfall", arguments: { id: "P-04" } });
  assert.equal(res.isError, true, `a killed CLI must be an error, got: ${JSON.stringify(res)}`);
  process.stdout.write("✓ MCP server reports a killed CLI as isError:true\n");
} finally {
  await client.close();
  rmSync(dir, { recursive: true, force: true });
}
