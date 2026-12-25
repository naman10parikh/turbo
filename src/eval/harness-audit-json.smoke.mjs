#!/usr/bin/env node
/**
 * harness smoke: a long audit report that exits 1 must reach the eval gates whole, and an audit that
 * could not run must be an error, never a clean report.
 * Run: node src/eval/harness-audit-json.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { turboJson } from "../../dist/eval/harness.js";

const dir = mkdtempSync(join(tmpdir(), "turbo-harness-"));
writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { typecheck: "tsc --noEmit" } }), "utf8");
writeFileSync(join(dir, "cache.ts"), "let a = new Map();\nlet b = new Map();\nlet c = new Map();\n", "utf8");

const r = turboJson(["audit", dir], dir);
assert.equal(r.ok, true, `the audit report must be readable: ${r.ok ? "" : r.error}`);
assert.deepEqual(r.value.findings.map((f) => f.pitfall), ["P-02", "P-02", "P-02"]);

// The CLI answers a missing folder with { ok:false, error, findings: [] }: not a clean audit.
const missing = turboJson(["audit", join(dir, "missing")], dir);
assert.equal(missing.ok, false, "an audit that could not run must be an error");
assert.match(missing.error, /directory not found/);

process.stdout.write("✓ harness audit-json smoke PASS\n");
