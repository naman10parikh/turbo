#!/usr/bin/env node
/**
 * detectors smoke — P-04 and P-11 must judge every schema / stream call in a file, not just one.
 * Run: node src/audit/detectors.smoke.mjs   (after `pnpm build`)
 */
import assert from "node:assert/strict";
import { DETECTORS } from "../../dist/audit/detectors/index.js";

/** Run one detector over a single in-memory file; return the findings for one pitfall as line numbers. */
function lines(detectorId, pitfall, text) {
  const detector = DETECTORS.find((d) => d.id === detectorId);
  return detector
    .detect([{ path: "src/x.ts", text }], undefined)
    .filter((f) => f.pitfall === pitfall)
    .map((f) => f.line);
}

// P-04: the SECOND create-schema is the one reused for PATCH.
const twoSchemas = [
  'const createUser = z.object({ role: z.string().default("user") });',
  'const createTask = z.object({ status: z.string().default("open") });',
  "const patchTask = createTask.partial();",
].join("\n");
assert.deepEqual(lines("P-04", "P-04", twoSchemas), [3], "P-04 missed the second create-schema");

// P-04 control: a default in a different schema is not createTag's default.
const cleanSchemas = [
  "const createTag = z.object({ name: z.string() });",
  'const query = z.object({ sort: z.string().default("asc") });',
  "const patchTag = createTag.partial();",
].join("\n");
assert.deepEqual(lines("P-04", "P-04", cleanSchemas), [], "P-04 flagged a schema with no default");

// P-11: a guarded route must not hide an unguarded one.
const twoRoutes = [
  'app.get("/a", (c) => streamSSE(c, body, onStreamError));',
  'app.get("/b", (c) => streamSSE(c, async (stream) => { await stream.writeSSE({ data: "x", id: "1" }); }));',
].join("\n");
assert.deepEqual(lines("P-10/P-11", "P-11", twoRoutes), [2], "P-11 missed the unguarded route");

// P-11 control: an inline 3rd-arg handler is a guarded route.
const inlineHandler =
  'app.get("/c", (c) => streamSSE(c, async (stream) => { await go(stream); }, async (e, stream) => { await end(stream); }));';
assert.deepEqual(lines("P-10/P-11", "P-11", inlineHandler), [], "P-11 flagged a guarded inline route");

// A regex that holds a backtick is not the start of a string: the leak after it must still be named.
const leak = 'app.use(cors({ origin: "*", credentials: true }));';
for (const before of ["const f = (s) => /`/.test(s);", "function g(s) { return /`/.test(s); }", "const h = ok && /`/.test(s);"]) {
  assert.deepEqual(lines("S-11", "S-11", [before, leak, "const t = `x`;"].join("\n")), [2], `S-11 was hidden by: ${before}`);
}

process.stdout.write("✓ detectors smoke PASS\n");
