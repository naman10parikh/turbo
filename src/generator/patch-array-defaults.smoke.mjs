#!/usr/bin/env node
/**
 * patch-array-defaults verify (cold-runnable). A PATCH schema holds no `.default()` at any depth, array
 * items included (P-04). The create schema keeps its defaults.
 *
 * Exit 0 on pass, non-zero on any failure.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)); // src/generator
const dist = join(here, "..", "..", "dist", "generator");
const { parseOpenApi } = await import(join(dist, "parse-openapi.js"));
const { emitService } = await import(join(dist, "emit-service.js"));

function fail(msg) {
  process.stderr.write(`✗ patch-array-defaults verify: ${msg}\n`);
  process.exit(1);
}

async function appFor(method) {
  const item = {
    type: "object",
    required: ["sku"],
    properties: { sku: { type: "string" }, qty: { type: "integer", default: 1 } },
  };
  const schema = { type: "object", properties: { items: { type: "array", items: item } } };
  const parsed = await parseOpenApi({
    openapi: "3.1.0",
    info: { title: "Orders", version: "1.0.0" },
    paths: {
      "/orders": {
        [method]: {
          requestBody: { content: { "application/json": { schema } } },
          responses: { 200: { description: "ok" } },
        },
      },
    },
  });
  if (!parsed.ok) fail(parsed.error);
  return emitService(parsed.value, "orders").get("src/app.ts");
}

if ((await appFor("patch")).includes(".default(")) fail("a PATCH array item still carries a default");
if (!(await appFor("post")).includes('"qty": z.number().int().default(1)')) fail("a create schema must keep its default");

process.stdout.write("✓ patch-array-defaults verify PASS\n");
process.exit(0);
