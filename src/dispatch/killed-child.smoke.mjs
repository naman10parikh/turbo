#!/usr/bin/env node
/**
 * killed-child verify (cold-runnable). A child process that dies by a signal has no exit code. Both
 * the build loop and the eval harness must report it as a failure.
 *
 * Exit 0 on pass, non-zero on any failure.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)); // src/dispatch
const dist = join(here, "..", "..", "dist");
const { runBuildLoop } = await import(join(dist, "dispatch", "build-loop.js"));
const { run } = await import(join(dist, "eval", "harness.js"));

function fail(msg) {
  process.stderr.write(`✗ killed-child verify: ${msg}\n`);
  process.exit(1);
}

// 1) The build loop: plant a `tsc` that kills itself, after scaffold has written the tree.
const out = mkdtempSync(join(tmpdir(), "turbo-loop-killed-"));
const res = runBuildLoop({
  out,
  skipInstall: true,
  onPhaseStart: (phase) => {
    if (phase !== "validate") return;
    const bin = join(out, "node_modules", ".bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "tsc"), "#!/bin/sh\nkill -9 $$\n", { mode: 0o755 });
  },
});
if (res.failedAt !== "validate") fail(`a killed tsc must halt at validate, got failedAt=${res.failedAt}`);

// 2) The eval harness helper.
const killed = run(process.execPath, ["-e", "process.kill(process.pid, 'SIGKILL')"]);
if (killed.ok) fail("eval harness run() reported a killed child as ok");
if (!run(process.execPath, ["-e", ""]).ok) fail("a clean exit must stay ok");

process.stdout.write("✓ killed-child verify PASS\n");
process.exit(0);
