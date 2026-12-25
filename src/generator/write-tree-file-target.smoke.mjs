#!/usr/bin/env node
/**
 * write-tree smoke: an existing FILE at the --out path is never deleted without `force`.
 * Run: node src/generator/write-tree-file-target.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeTree } from "../../dist/generator/write-tree.js";

const dir = mkdtempSync(join(tmpdir(), "turbo-write-file-"));
try {
  const target = join(dir, "openapi.yaml");
  writeFileSync(target, "my only copy", "utf8");

  const result = writeTree(target, new Map([["package.json", "{}"]]));
  assert.equal(result.ok, false, "writeTree must refuse an existing file");
  assert.ok(statSync(target).isFile(), "the user's file must still be a file");
  assert.equal(readFileSync(target, "utf8"), "my only copy");

  // An absent path still works.
  const fresh = writeTree(join(dir, "service"), new Map([["package.json", "{}"]]));
  assert.equal(fresh.ok, true, "an absent path must still be written");
  process.stdout.write("✓ write-tree refuses to replace an existing file\n");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
