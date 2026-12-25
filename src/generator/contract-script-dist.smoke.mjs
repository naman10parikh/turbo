#!/usr/bin/env node
/**
 * templates smoke: the generated test scripts skip dist/, where `npm start` leaves a compiled test.
 * Run: node src/generator/contract-script-dist.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { packageJsonSource } from "../../dist/generator/templates.js";

const { scripts } = JSON.parse(packageJsonSource("demo"));
for (const name of ["test", "contract"]) {
  assert.match(scripts[name], /^vitest run\b/, `${name} must run vitest once`);
  assert.ok(scripts[name].includes('--exclude "**/dist/**"'), `${name} must skip dist/: ${scripts[name]}`);
}
process.stdout.write("✓ generated test scripts skip the compiled tests in dist/\n");
