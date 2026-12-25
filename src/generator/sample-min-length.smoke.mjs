#!/usr/bin/env node
/**
 * sample-min-length verify (cold-runnable). The generated buildSample returns a string that satisfies the
 * schema's own minimum length. It runs the emitted src/sample.ts against the Zod 4 the MCP SDK brings.
 *
 * Exit 0 on pass, non-zero on any failure.
 */
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const here = dirname(fileURLToPath(import.meta.url)); // src/generator
const root = join(here, "..", "..");
const { emitService } = await import(join(root, "dist", "generator", "emit-service.js"));
const sdk = realpathSync(join(root, "node_modules", "@modelcontextprotocol", "sdk", "package.json"));
const require = createRequire(sdk);

function fail(msg) {
  process.stderr.write(`✗ sample-min-length verify: ${msg}\n`);
  process.exit(1);
}

const ir = { title: "Sample", version: "1.0.0", namedSchemas: [], operations: [] };
const source = emitService(ir, "sample").get("src/sample.ts");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const mod = { exports: {} };
new Function("module", "exports", "require", outputText)(mod, mod.exports, require);

const { z } = require("zod");
const long = z.object({ id: z.string().min(36) });
if (!long.safeParse(mod.exports.buildSample(long)).success) fail("the sample is shorter than minLength");
if (mod.exports.buildSample(z.string()) !== "sample") fail("a plain string must stay \"sample\"");

process.stdout.write("✓ sample-min-length verify PASS\n");
process.exit(0);
