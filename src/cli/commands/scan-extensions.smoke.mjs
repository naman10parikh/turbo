#!/usr/bin/env node
/**
 * scan-extensions smoke: audit and stream-doctor must scan .mts/.cts/.jsx, and never call an unscanned file clean.
 * Run: node src/cli/commands/scan-extensions.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "dist", "cli", "index.js");
const dir = mkdtempSync(join(tmpdir(), "turbo-ext-"));
const turbo = (...args) => spawnSync(process.execPath, [CLI, ...args, "--json"], { cwd: dir, encoding: "utf8" });

writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { typecheck: "tsc --noEmit" } }), "utf8");
for (const ext of ["mts", "cts", "jsx"]) writeFileSync(join(dir, `cache.${ext}`), "let cache = new Map();\n", "utf8");
writeFileSync(join(dir, "types.d.mts"), "let cache = new Map();\n", "utf8");

const audit = turbo("audit", dir);
assert.equal(audit.status, 1, "a critical P-02 must fail the audit");
assert.deepEqual(
  JSON.parse(audit.stdout).findings.map((f) => f.file).sort(),
  ["cache.cts", "cache.jsx", "cache.mts"],
);

const route = join(dir, "stream.mts");
writeFileSync(route, "app.get('/s', (c) => streamSSE(c, async (s) => { await s.writeSSE({ data: 'x' }); }));\n", "utf8");
const doctor = turbo("stream-doctor", route);
assert.equal(doctor.status, 0);
assert.ok(JSON.parse(doctor.stdout).traps.some((t) => t.pitfall === "P-11"), "P-11 must be found in a .mts route");

const notes = join(dir, "notes.txt");
writeFileSync(notes, "streamSSE(c, cb)\n", "utf8");
const skipped = turbo("stream-doctor", notes);
assert.equal(skipped.status, 1, "a file no detector reads must not be called clean");
assert.equal(JSON.parse(skipped.stdout).ok, false);

process.stdout.write("✓ scan-extensions smoke PASS\n");
