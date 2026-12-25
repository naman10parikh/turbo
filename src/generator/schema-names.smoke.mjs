#!/usr/bin/env node
/**
 * schema-names verify (cold-runnable). A component name that is legal in OpenAPI but is not a legal
 * TypeScript identifier must still produce a schemas file that parses.
 *
 * Exit 0 on pass, non-zero on any failure.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const here = dirname(fileURLToPath(import.meta.url)); // src/generator
const dist = join(here, "..", "..", "dist", "generator");
const { parseOpenApi } = await import(join(dist, "parse-openapi.js"));
const { emitService } = await import(join(dist, "emit-service.js"));

function fail(msg) {
  process.stderr.write(`✗ schema-names verify: ${msg}\n`);
  process.exit(1);
}

const item = { type: "object", required: ["name"], properties: { name: { type: "string" } } };
const parsed = await parseOpenApi({
  openapi: "3.1.0",
  info: { title: "Names", version: "1.0.0" },
  paths: { "/items": { get: { responses: { 200: { description: "ok" } } } } },
  components: { schemas: { "Item-Input": item, "shop.Item": item, "3DModel": item, Plain: item } },
});
if (!parsed.ok) fail(parsed.error);

const source = emitService(parsed.value, "names").get("src/schemas.ts");
const { diagnostics } = ts.transpileModule(source, { reportDiagnostics: true });
if (diagnostics.length > 0) {
  fail(`schemas.ts does not parse: ${ts.flattenDiagnosticMessageText(diagnostics[0].messageText, " ")}`);
}
if (!source.includes("export const PlainSchema = ")) fail("a plain name must keep its export name");

process.stdout.write("✓ schema-names verify PASS\n");
process.exit(0);
