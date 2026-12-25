#!/usr/bin/env node
/**
 * partial-names verify (cold-runnable). `.partial()` exists only on a Zod object, so a component that is
 * named like an update but is an enum or an array must be emitted without it.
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
  process.stderr.write(`✗ partial-names verify: ${msg}\n`);
  process.exit(1);
}

const pet = { type: "object", properties: { name: { type: "string", default: "x" } } };
const parsed = await parseOpenApi({
  openapi: "3.1.0",
  info: { title: "Partial", version: "1.0.0" },
  paths: { "/pets": { get: { responses: { 200: { description: "ok" } } } } },
  components: {
    schemas: {
      UpdateStatus: { type: "string", enum: ["on", "off"] },
      BatchUpdates: { type: "array", items: pet },
      UpdatePet: pet,
    },
  },
});
if (!parsed.ok) fail(parsed.error);

const source = emitService(parsed.value, "partial").get("src/schemas.ts");
if (!source.includes('UpdateStatusSchema = z.enum(["on", "off"]);')) fail("an enum must not get .partial()");
if (source.includes(")).partial()")) fail("an array must not get .partial()");
if (!source.includes('"name": z.string().optional(),\n}).partial();')) fail("an object must keep .partial()");

process.stdout.write("✓ partial-names verify PASS\n");
process.exit(0);
