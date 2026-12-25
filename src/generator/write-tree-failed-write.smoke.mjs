#!/usr/bin/env node
/**
 * write-tree smoke: when writing the new tree fails, the previous tree is still there.
 * Run: node src/generator/write-tree-failed-write.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeTree } from "../../dist/generator/write-tree.js";

const dir = mkdtempSync(join(tmpdir(), "turbo-write-fail-"));
try {
  const out = join(dir, "service");
  const oldPkg = JSON.stringify({ _generatedBy: "turbo", version: "old" });
  assert.equal(writeTree(out, new Map([["package.json", oldPkg]])).ok, true);

  // "a" is a file, so writing "a/b" throws part-way through, as a full disk would.
  const failed = writeTree(out, new Map([["a", "x"], ["a/b", "y"]]));
  assert.equal(failed.ok, false, "the second write must fail");
  assert.ok(existsSync(join(out, "package.json")), "the previous tree must survive a failed write");
  assert.equal(readFileSync(join(out, "package.json"), "utf8"), oldPkg);
  assert.deepEqual(readdirSync(dir), ["service"], "no temp folder may be left behind");

  // A good write still replaces the whole tree.
  assert.equal(writeTree(out, new Map([["new.txt", "new"]])).ok, true);
  assert.deepEqual(readdirSync(out), ["new.txt"]);
  process.stdout.write("✓ write-tree keeps the previous tree when a write fails\n");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
