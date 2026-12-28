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
  const?: IREnumValue;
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
interface OAResponse {
  content?: Record<string, OAMediaType>;
}
interface OAOperation {
  operationId?: string;
  summary?: string;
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
  const members = s.const !== undefined && Object(s.const) !== s.const ? [s.const] : s.enum; // `const: v` is an enum of one
  if (members && members.length > 0) {
    // Only a string-typed enum is stringified (unquoted YAML like `enum: [1, 2]`); others keep their type.
    const enumValues = s.type === "string" ? members.map((v) => (v === null ? v : String(v))) : members;
    return { kind: "enum", enumValues };
  }
  // 3.0 says `nullable: true`, 3.1 says `type: [T, "null"]`. An enum lists null among its members instead.
  const types = [s.type ?? []].flat();
  const named = types.filter((t) => t !== "null");
  const orNull = s.nullable || named.length < types.length ? { nullable: true } : {};
  if (named.length > 1) {
    const { nullable: _, ...rest } = s;
    return { kind: "union", options: named.map((type) => normalizeSchema({ ...rest, type }, path)), ...orNull };
  }
  switch (named[0]) {
    case "string": {
      // The spec is not validated, and text here would be written into the service as code.
      const minLength = Number(s.minLength);
      return Number.isInteger(minLength)
        ? { kind: "string", minLength, ...orNull }
        : { kind: "string", ...orNull };
    }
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
      if (s.properties && Object.keys(s.properties).length > 0) {
        const requiredSet = new Set(s.required ?? []);
        const properties: IRProperty[] = Object.entries(s.properties).map(([name, propSchema]) => {
          // `name:` with nothing after it is null in YAML: an unchecked field.
          const { type, default: raw } = mergeAllOf(propSchema ?? {});
          // Unquoted YAML such as `default: 1` on a string field: a string, like its enum members.
          const isText = type === "string" && (typeof raw === "number" || typeof raw === "boolean");
          const defaultValue = isText ? String(raw) : raw;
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
      return named[0] === "object" || s.properties ? { kind: "record", ...orNull } : { kind: "unknown" };
    }
  }
}

/** `v{version}` → ["v", "version", ""]; a segment without a parameter → itself alone. */
function splitSegment(segment: string): string[] {
  return segment.split(/\{([^}]+)\}/);
}

function honoPathOf(rawPath: string): string {
  // OpenAPI `/pets/{petId}` → Hono `/pets/:petId` (Web-standard routing, no path-to-regexp — S-03).
  // Hono names whole segments only, so `v{version}` becomes `:version{v[^\x2F]+}`. The slash is written
  // `\x2F` because Hono's client stops reading the pattern at a plain one.
  const literal = (text = ""): string => text.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
  return rawPath
    .split("/")
    .map((segment, i, all) => {
      const [before, name, after] = splitSegment(segment);
      if (name === undefined) {
        // Fixed text that Hono would read as more than text becomes a pattern of its own. In a path with a parameter,
        // `items:delete` would also match `items:archive`; `*` matches anything; and the text after a pattern goes
        // into a regex as it stands, so signs such as `(` or `+` would not match themselves.
        const [prefix, prev, suffix] = splitSegment(all[i - 1] ?? "");
        const afterPattern = prev !== undefined && (prefix || suffix);
        const special =
          segment.startsWith(":") ||
          segment.includes("*") ||
          (segment.includes(":") && rawPath.includes("{")) ||
          (afterPattern && literal(segment) !== segment);
        return special ? `:fixed${i}{${literal(segment).replaceAll(":", "\\x3A")}}` : segment;
      }
      return before || after ? `:${name}{${literal(before)}[^\\x2F]+${literal(after)}}` : `:${name}`;
    })
    .join("/");
}

function isPartial(method: Method, operationId: string): boolean {
  return method === "patch" || /(^|[_-])(patch|update)/i.test(operationId);
}

/**
 * Parse + dereference an OpenAPI doc (file path or object) into the ServiceIR.
 * dereference resolves the $refs but does not check the doc against the OpenAPI schema, so the walk can
 * meet null or a wrong type anywhere: both may throw, and both are wrapped at this boundary.
 */
export async function parseOpenApi(specPathOrObject: string | object): Promise<Result<ServiceIR, string>> {
  try {
    return toServiceIR((await SwaggerParser.dereference(specPathOrObject as never)) as unknown as OADoc);
  } catch (e) {
    return err(`OpenAPI parse/validate failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Walk a fully-inlined doc into the ServiceIR. */
function toServiceIR(doc: OADoc): Result<ServiceIR, string> {
  // Unquoted YAML such as `title: 2024` or `summary: 404` is a number, but the published document needs text.
  const title = String(doc.info?.title ?? "service");
  const version = doc.info?.version ?? "1.0.0";

  const namedSchemas: IRNamedSchema[] = Object.entries(doc.components?.schemas ?? {}).map(
    ([name, schema]) => ({ name, schema: { ...normalizeSchema(schema), refName: name } }),
  );

  const operations: IROperation[] = [];
  for (const [rawPath, pathItem] of Object.entries(doc.paths ?? {})) {
    const segments = rawPath.split("/").map(splitSegment);
    if (segments.some((parts) => parts.length > 3)) {
      return err(`path ${rawPath}: two parameters in one path segment are not supported (Hono names whole segments)`);
    }
    // The path itself names its parameters; a spec may declare them on the operation or on the whole path.
    const pathParams: IRPathParam[] = segments.flatMap(([, name]) => (name === undefined ? [] : [{ name }]));
    for (const method of METHODS) {
      const op = pathItem[method];
      if (!op) continue;
      const operationId = String(op.operationId ?? `${method}_${rawPath.replace(/[^a-zA-Z0-9]+/g, "_")}`);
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
        summary: String(op.summary ?? operationId),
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
