#!/usr/bin/env node
// Smoke: the cockpit explains a brain section that has a heading slug as its id, not only P-/S-/O- codes.
// Run: node eval/cockpit-explain-section.smoke.mjs   (after `pnpm build`)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

const SERVER = fileURLToPath(new URL("../web/server.mjs", import.meta.url));

const probe = createServer().listen(0, "127.0.0.1");
await once(probe, "listening");
const { port } = probe.address();
probe.close();
await once(probe, "close");

const child = spawn(process.execPath, [SERVER], {
  env: { ...process.env, TURBO_WEB_PORT: String(port) },
  stdio: ["ignore", "pipe", "ignore"],
});
try {
  await once(child.stdout, "data"); // the "turbo cockpit on ..." line
  const explain = (id) => fetch(`http://127.0.0.1:${port}/api/explain?id=${encodeURIComponent(id)}`);

  const section = await (await explain("dispute-a-which-framework-should-a-new-n")).json();
  assert.equal(section.ok, true, `a section id must be explained, got: ${section.error}`);
  assert.equal(section.file, "GAPS-AND-DISPUTES.md");

  const code = await (await explain("P-04")).json();
  assert.equal(code.ok, true, "a P- code must still work");

  for (const id of ["--help", "../package.json", "preamble", ""]) {
    assert.equal((await explain(id)).status, 400, `"${id}" must still be refused`);
  }
  process.stdout.write("ok: the cockpit explains sections by their search id\n");
} finally {
  child.kill();
}
