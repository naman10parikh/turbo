#!/usr/bin/env node
/**
 * cockpit runs-limit smoke: /api/runs never gives back more than 500 runs, whatever limit is asked for.
 * Runs a copy of web/server.mjs beside a made-up log. Run: node src/obs/cockpit-runs-limit.smoke.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "turbo-runs-limit-"));
cpSync(fileURLToPath(new URL("../../web/server.mjs", import.meta.url)), join(dir, "web/server.mjs"));
mkdirSync(join(dir, "logs"));
writeFileSync(join(dir, "logs/runs.jsonl"), Array.from({ length: 700 }, (_, n) => JSON.stringify({ n })).join("\n"));

const probe = createServer().listen(0, "127.0.0.1");
await once(probe, "listening");
const { port } = probe.address();
probe.close();
await once(probe, "close");
const env = { ...process.env, TURBO_WEB_PORT: String(port) };
const child = spawn(process.execPath, [join(dir, "web/server.mjs")], { env, stdio: ["ignore", "pipe", "ignore"] });
try {
  await once(child.stdout, "data");
  for (const [limit, count] of [["3", 3], ["500", 500], ["9999", 500], ["Infinity", 500], ["-1", 50], ["-600", 50], ["0", 50], ["0.5", 50], ["x", 50], ["", 50]]) {
    const { runs } = await (await fetch(`http://127.0.0.1:${port}/api/runs?limit=${limit}`)).json();
    assert.equal(runs.length, count, `limit=${limit} gave ${runs.length} runs`);
  }
  process.stdout.write("✓ cockpit runs-limit smoke PASS\n");
} finally {
  child.kill();
  rmSync(dir, { recursive: true, force: true });
}
