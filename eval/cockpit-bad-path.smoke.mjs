#!/usr/bin/env node
/**
 * Cockpit smoke: a path that is not a valid URL gets a 400, a search with a NUL byte gets a 500,
 * and the server stays up.
 * Run: node eval/cockpit-bad-path.smoke.mjs   (no build, no network beyond 127.0.0.1)
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { get } from "node:http";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SERVER = join(dirname(fileURLToPath(import.meta.url)), "..", "web", "server.mjs");

/** Ask the OS for a free port. */
async function freePort() {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();
  await once(probe, "close");
  return port;
}

/** GET a raw path; resolve the status code, or the error code when the connection drops. */
function status(port, path) {
  return new Promise((resolve) => {
    get({ host: "127.0.0.1", port, path, agent: false }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on("error", (e) => resolve(e.code));
  });
}

const port = await freePort();
const child = spawn(process.execPath, [SERVER], {
  env: { ...process.env, TURBO_WEB_PORT: String(port) },
  stdio: ["ignore", "pipe", "ignore"],
});
try {
  await once(child.stdout, "data"); // the "turbo cockpit on …" line
  assert.equal(await status(port, "//"), 400, "a bad path must get a 400");
  assert.equal(await status(port, "/api/health"), 200, "the server must still be up");
  assert.equal(await status(port, "/api/brain?q=%00"), 500, "a search with a NUL byte must get a 500");
  assert.equal(await status(port, "/api/health"), 200, "the server must still be up after the NUL byte");
  process.stdout.write("✓ the cockpit survives a bad request path\n");
} finally {
  child.kill();
}
