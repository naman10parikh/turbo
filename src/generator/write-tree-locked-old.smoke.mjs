#!/usr/bin/env node
/**
 * write-tree smoke: a previous tree that cannot be fully deleted never costs the user the new tree.
 * Run: node src/generator/write-tree-locked-old.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeTree } from "../../dist/generator/write-tree.js";

const dir = mkdtempSync(join(tmpdir(), "turbo-write-locked-"));
try {
  const out = join(dir, "service");
  const pkg = (version) => JSON.stringify({ _generatedBy: "turbo", version });
  assert.equal(writeTree(out, new Map([["package.json", pkg("old")]])).ok, true);

  // A read-only folder with a file in it cannot be emptied, like a root-owned dist/ from a container.
  const locked = join(out, "dist");
  mkdirSync(locked);
  writeFileSync(join(locked, "main.js"), "x", "utf8");
  chmodSync(locked, 0o555);

  const second = writeTree(out, new Map([["package.json", pkg("new")]]));
  assert.equal(second.ok, true, `the second write must succeed: ${second.ok ? "" : second.error}`);
  assert.equal(readFileSync(join(out, "package.json"), "utf8"), pkg("new"));
  assert.deepEqual(readdirSync(out), ["package.json"], "only the new tree may be at the output path");
  process.stdout.write("✓ write-tree puts the new tree in place when the old one cannot be fully deleted\n");
} finally {
  for (const name of readdirSync(dir)) {
    const locked = join(dir, name, "dist");
    if (existsSync(locked)) chmodSync(locked, 0o755);
  }
  rmSync(dir, { recursive: true, force: true });
}
