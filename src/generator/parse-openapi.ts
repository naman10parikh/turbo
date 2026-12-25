/**
 * parse-openapi — dereference an OpenAPI document and normalize it into the ServiceIR.
 *
 * Uses `@apidevtools/swagger-parser` to validate + resolve `$ref`s (the one boundary where an
 * external library can throw → wrapped into a Result). Then walks paths/operations into the IR.
 */
import SwaggerParser from "@apidevtools/swagger-parser";
import { err, ok, type Result } from "../core/result.js";
import type {
  IREnumValue,
  IRNamedSchema,
  IROperation,
  IRPathParam,
  IRProperty,
  IRSchema,
  ServiceIR,
} from "./ir.js";

/** Minimal structural view of the OpenAPI subset turbo generates from. */
interface OASchema {
  type?: string | string[];
  nullable?: boolean;
  enum?: IREnumValue[];
  items?: OASchema;
  properties?: Record<string, OASchema>;
  required?: string[];
  default?: unknown;
  minLength?: number;
  allOf?: OASchema[];
  oneOf?: OASchema[];
  anyOf?: OASchema[];
  title?: string;
}
interface OAMediaType {
  schema?: OASchema;
}
interface OABody {
  required?: boolean;
  content?: Record<string, OAMediaType>;
}
interface OAParam {
  name: string;
  in: string;
  required?: boolean;
}
interface OAResponse {
  content?: Record<string, OAMediaType>;
}
interface OAOperation {
  operationId?: string;
  summary?: string;
  parameters?: OAParam[];
  requestBody?: OABody;
  responses?: Record<string, OAResponse>;
}
interface OADoc {
  info?: { title?: string; version?: string };
  paths?: Record<string, Record<string, OAOperation>>;
  components?: { schemas?: Record<string, OASchema> };
}

const METHODS = ["get", "post", "patch", "put", "delete"] as const;
type Method = (typeof METHODS)[number];

function jsonMedia(content: Record<string, OAMediaType> | undefined): OASchema | undefined {
  if (!content) return undefined;
  return content["application/json"]?.schema ?? Object.values(content)[0]?.schema;
}

/** Flatten `allOf` into one schema, so its fields and `required` lists reach the validator. */
function mergeAllOf(s: OASchema): OASchema {
  if (!s.allOf) return s;
  const { allOf, ...own } = s;
  const parts = [...allOf.map(mergeAllOf), own];
  // A union cannot be flattened. Leave it unchecked rather than strip the fields of its branches.
  if (parts.some((p) => p.oneOf ?? p.anyOf)) return { oneOf: [], default: own.default };
  const merged: OASchema = {};
  for (const part of parts) {
    const properties = { ...merged.properties };
    for (const [name, prop] of Object.entries(part.properties ?? {})) {
      const prev = Object.hasOwn(properties, name) ? properties[name] : undefined;
      if (!prev || prev === prop) {
        properties[name] = prop;
      } else if ([prev, prop].some((p) => p.properties ?? p.items ?? p.allOf)) {
        // Two nested schemas for one field may refer back to themselves: leave the field unchecked.
        properties[name] = { default: prop.default };
      } else {
        // Simple schemas merge, so a part that narrows a string to an enum keeps the enum.
        properties[name] = mergeAllOf({ allOf: [prev, prop] });
      }
    }
    const required = [...(merged.required ?? []), ...(part.required ?? [])];
    Object.assign(merged, part);
    if (Object.keys(properties).length > 0) merged.properties = properties;
    if (required.length > 0) merged.required = required;
  }
  return merged;
}

function normalizeSchema(raw: OASchema | undefined, parents: readonly OASchema[] = []): IRSchema {
  // A schema inside itself has no finite inline form; the inner copy stays unchecked.
  if (!raw || parents.includes(raw)) return { kind: "unknown" };
  const s = mergeAllOf(raw);
  const path = [...parents, raw];
  if (s.enum && s.enum.length > 0) {
    // Only a string-typed enum is stringified (unquoted YAML like `enum: [1, 2]`); others keep their type.
    const enumValues = s.type === "string" ? s.enum.map((v) => (v === null ? v : String(v))) : s.enum;
    return { kind: "enum", enumValues };
  }
  // 3.0 says `nullable: true`, 3.1 says `type: [T, "null"]`. An enum lists null among its members instead.
  const types = [s.type ?? []].flat();
  const named = types.filter((t) => t !== "null");
  const orNull = s.nullable || named.length < types.length ? { nullable: true } : {};
  switch (named.length === 1 ? named[0] : undefined) {
    case "string":
      return s.minLength !== undefined
        ? { kind: "string", minLength: s.minLength, ...orNull }
        : { kind: "string", ...orNull };
    case "number":
      return { kind: "number", ...orNull };
    case "integer":
      return { kind: "integer", ...orNull };
    case "boolean":
      return { kind: "boolean", ...orNull };
    case "array":
      return { kind: "array", ...orNull, items: normalizeSchema(s.items, path) };
    case "object":
    default: {
      if (s.properties) {
        const requiredSet = new Set(s.required ?? []);
        const properties: IRProperty[] = Object.entries(s.properties).map(([name, propSchema]) => {
          const defaultValue = mergeAllOf(propSchema).default;
          return {
            name,
            schema: normalizeSchema(propSchema, path),
            required: requiredSet.has(name),
            hasDefault: defaultValue !== undefined,
            ...(defaultValue !== undefined ? { defaultValue } : {}),
          };
        });
        return { kind: "object", properties, ...orNull };
      }
      return { kind: "unknown" };
    }
  }
}

function honoPathOf(rawPath: string): string {
  // OpenAPI `/pets/{petId}` → Hono `/pets/:petId` (Web-standard routing, no path-to-regexp — S-03).
  return rawPath.replace(/\{([^}]+)\}/g, ":$1");
}

function isPartial(method: Method, operationId: string): boolean {
  return method === "patch" || /(^|[_-])(patch|update)/i.test(operationId);
}

/**
 * Parse + dereference an OpenAPI doc (file path or object) into the ServiceIR.
 * The dereference call is the one place an external library may throw — wrapped at this boundary.
 */
export async function parseOpenApi(specPathOrObject: string | object): Promise<Result<ServiceIR, string>> {
  let doc: OADoc;
  try {
    // SwaggerParser.dereference validates AND resolves $refs, returning a fully-inlined doc.
    doc = (await SwaggerParser.dereference(specPathOrObject as never)) as unknown as OADoc;
  } catch (e) {
    return err(`OpenAPI parse/validate failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  const title = doc.info?.title ?? "service";
  const version = doc.info?.version ?? "1.0.0";

  const namedSchemas: IRNamedSchema[] = Object.entries(doc.components?.schemas ?? {}).map(
    ([name, schema]) => ({ name, schema: { ...normalizeSchema(schema), refName: name } }),
  );

  const operations: IROperation[] = [];
  for (const [rawPath, pathItem] of Object.entries(doc.paths ?? {})) {
    for (const method of METHODS) {
      const op = pathItem[method];
      if (!op) continue;
      const operationId = op.operationId ?? `${method}_${rawPath.replace(/[^a-zA-Z0-9]+/g, "_")}`;
      const pathParams: IRPathParam[] = (op.parameters ?? [])
        .filter((p) => p.in === "path")
        .map((p) => ({ name: p.name }));
      const requestSchemaRaw = jsonMedia(op.requestBody?.content);
      const successEntry = Object.entries(op.responses ?? {}).find(
        ([code]) => code.startsWith("2"),
      );
      // `2XX` is a legal range key, but not a status a server can send.
      const responseStatus = successEntry && /^\d{3}$/.test(successEntry[0]) ? Number(successEntry[0]) : 200;
      const responseSchemaRaw = jsonMedia(successEntry?.[1]?.content);

      operations.push({
        operationId,
        method,
        honoPath: honoPathOf(rawPath),
        rawPath,
        summary: op.summary ?? operationId,
        pathParams,
        ...(requestSchemaRaw ? { requestSchema: normalizeSchema(requestSchemaRaw) } : {}),
        isPartialUpdate: isPartial(method, operationId),
        ...(responseSchemaRaw ? { responseSchema: normalizeSchema(responseSchemaRaw) } : {}),
        responseStatus,
      });
    }
  }

  if (operations.length === 0) {
    return err("OpenAPI doc has no operations under .paths");
  }

  return ok({ title, version, namedSchemas, operations });
}
