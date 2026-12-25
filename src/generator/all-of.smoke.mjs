#!/usr/bin/env node
/**
 * all-of verify (cold-runnable). Fields and `required` lists that come through `allOf` reach the generated
 * validator, and a schema that contains itself does not crash the generator.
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
  process.stderr.write(`✗ all-of verify: ${msg}\n`);
  process.exit(1);
}

async function appFor(schema, schemas) {
  const parsed = await parseOpenApi({
    openapi: "3.1.0",
    info: { title: "AllOf", version: "1.0.0" },
    paths: {
      "/dogs": {
        post: {
          requestBody: { content: { "application/json": { schema } } },
          responses: { 200: { description: "ok" } },
        },
      },
    },
    components: { schemas },
  });
  if (!parsed.ok) fail(parsed.error);
  return emitService(parsed.value, "all-of").get("src/app.ts");
}

const Animal = { type: "object", required: ["id"], properties: { id: { type: "string" } } };
const named = { type: "object", required: ["name"], properties: { name: { type: "string" } } };

const dog = await appFor({ allOf: [{ $ref: "#/components/schemas/Animal" }, named] }, { Animal });
if (!dog.includes('"id": z.string(),')) fail("a required field from the referenced part is not checked");
if (!dog.includes('"name": z.string(),')) fail("a required field from the inline part is not checked");

const base = { type: "object", required: ["kind"], properties: { kind: { type: "string" } } };
const narrowed = await appFor({ allOf: [base], properties: { kind: { type: "string", enum: ["dog"] } } }, {});
if (!narrowed.includes('"kind": z.enum(["dog"]),')) fail("a field narrowed to an enum must keep the enum");

const union = await appFor({ allOf: [Animal, { oneOf: [named, { type: "object" }] }] }, {});
if (!union.includes('zValidator("json", z.unknown())')) fail("a union inside allOf must not lose its fields");

const ref = { $ref: "#/components/schemas/Dog" };
const Dog = { allOf: [Animal, { type: "object", properties: { parent: ref, puppies: { type: "array", items: ref } } }] };
const tree = await appFor(ref, { Dog });
if (!tree.includes('"parent": z.unknown().optional()')) fail("the inner copy of a recursive schema must stay unchecked");

const Category = { type: "object", properties: { children: { type: "array", items: { $ref: "#/components/schemas/Category" } } } };
const category = await appFor({ $ref: "#/components/schemas/Category" }, { Category });
if (!category.includes('"children": z.array(z.unknown()).optional()')) fail("a plain recursive schema must generate");

process.stdout.write("✓ all-of verify PASS\n");
process.exit(0);
