#!/usr/bin/env node
/**
 * MCP dash query smoke: a search_brain query that starts with a dash is text, never a CLI option.
 * No network, no secrets.
 *   Run: node src/mcp/dash-query.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const serverEntry = fileURLToPath(new URL("../../dist/mcp/server.js", import.meta.url));
const client = new Client({ name: "turbo-dash-query-smoke", version: "0.0.0" }, { capabilities: {} });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverEntry] }));

try {
  const res = await client.callTool({ name: "search_brain", arguments: { query: "--noEmit type check", limit: 2 } });
  assert.notEqual(res.isError, true, `search failed: ${JSON.stringify(res.content)}`);
  const body = JSON.parse(res.content[0].text);
  assert.equal(body.query, "--noEmit type check");
  assert.equal(body.hits.length, 2);

  const dashV = await client.callTool({ name: "search_brain", arguments: { query: "-v" } });
  assert.equal(JSON.parse(dashV.content[0].text).query, "-v", "-v must be searched, not read as --version");

  const minus = await client.callTool({ name: "search_brain", arguments: { query: "hono", limit: -1 } });
  assert.equal(JSON.parse(minus.content[0].text).hits.length, 5, "a limit below 1 must mean the default of 5 hits");
} finally {
  await client.close();
}

process.stdout.write("✓ MCP dash query smoke PASS\n");
