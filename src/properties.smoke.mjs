#!/usr/bin/env node
/**
 * properties smoke: four rules that hold for any input, each tried on 1,000 or more generated ones. The seed is
 * fixed, so every run is the same. A broken rule prints its input. Run: node src/properties.smoke.mjs (after a build)
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { DETECTORS } from "../dist/audit/detectors/index.js";
import { emitService } from "../dist/generator/emit-service.js";
import { parseOpenApi } from "../dist/generator/parse-openapi.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const sdk = createRequire(realpathSync(join(root, "node_modules/@modelcontextprotocol/sdk/package.json")));
const [{ Hono }, { z }] = [sdk("hono"), sdk("zod")]; // the versions the MCP SDK brings
let seed = 20261227;
const below = (n) => Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32) * n);
const pick = (list) => list[below(list.length)];
const words = (list, glue = "") => Array.from({ length: below(6) }, () => pick(list)).join(glue);
async function generate(spec) {
  const parsed = await parseOpenApi({ openapi: "3.1.0", info: { title: "T", version: "1" }, ...spec });
  assert.ok(parsed.ok, parsed.error);
  return emitService(parsed.value, "service");
}

// 1) Text in a spec stays text, wherever it stands: it adds no code to any file, and every component keeps its own export.
const TEXT = ["", " ", "\n", "\r\n", "\u{2028}", "\\", '"', "'", "`", "${a}", "*/", "//", "});", "\0", "-1", "é", "用户", "اسم", "🙂", "A", "a", "_", ".", "x".repeat(99), ".get('/x', (c) => c.body(null))"];
/** The code of every generated file: its syntax tree without the texts, or its syntax error. `raw` may be unquoted YAML. */
async function codeOf(inputs) {
  const [paths, schemas] = [{}, {}];
  inputs.forEach(({ text, raw, minLength, path, names }, i) => {
    const choice = { enum: [text, 1], default: { [text]: [text] } };
    const properties = { [text]: { type: "string", minLength, default: raw }, [`e${text}`]: { type: "string", enum: [raw, "k"] }, [`u${text}`]: choice };
    const media = { content: { "application/json": { schema: { type: "object", properties } } } };
    const [op, responses] = [{ operationId: raw, summary: raw, description: text }, { 200: { description: text, ...media } }];
    Object.assign(paths, { [`/${i}${path}`]: { get: { ...op, responses } }, [`/${i}/{p${path}}`]: { post: { ...op, requestBody: media } } });
    for (const name of names) schemas[name] = { type: "object", properties: { [text]: choice } };
  });
  const [title, version] = [inputs[0].raw, inputs.map(({ text }) => text).join(" ")];
  const files = await generate({ info: { title, version }, servers: [{ url: version, description: version }], paths, components: { schemas } });
  const info = `"title": ${JSON.stringify(String(title))},\n    "version": ${JSON.stringify(version)}\n`;
  assert.ok(files.get("src/openapi.ts").includes(info), `/openapi.json lost the title or the version: ${info}`);
  let out = `${new Set(files.get("src/schemas.ts").match(/(?<=^export const )\S+/gm)).size} exports ${files.get(".gitignore")}`;
  for (const name of [...files.keys()].filter((f) => f !== ".gitignore")) {
    const file = ts.createSourceFile(name, files.get(name), ts.ScriptTarget.ES2023);
    if (file.parseDiagnostics.length > 0) return `${name}: ${JSON.stringify(file.parseDiagnostics[0].messageText)}`;
    const walk = (node) => void ((out += `(${node.kind}`), ts.forEachChild(node, walk), (out += ")"));
    walk(file);
  }
  return out;
}
const words20 = Array.from({ length: 20 }, (_, i) => ({ text: "plain", raw: "plain", minLength: "long", path: "b", names: [`Pet${i}`, `Owner${i}`] }));
const [plain1, plain20] = [await codeOf(words20.slice(0, 1)), await codeOf(words20)];
for (let group = 0; group < 50; group++) {
  const inputs = Array.from({ length: 20 }, (_, i) => {
    const [name, text] = [`n${i}${words(TEXT)}`, words(TEXT)];
    const names = [name, pick([name.toUpperCase(), `${name}.`, `n${i}${words(TEXT)}-`])];
    return { text, raw: pick([text, text, 404, 1.5, true]), minLength: `1${text}x`, path: words(TEXT).replace(/[/{}]/g, ""), names };
  });
  if ((await codeOf(inputs)) === plain20) continue;
  for (const input of inputs) assert.ok((await codeOf([input])) === plain1, `the code changed with ${JSON.stringify(input)}`);
  assert.fail(`the code changed with all of ${JSON.stringify(inputs)}`);
}

// 2) A request to any path in the spec reaches its operation, and the check gives back the values that were sent.
const LITERAL = ["v", "a", "1", "-", ".", "_", "~", ":", "(", ")", "+", "$", "=", ",", "é", "名", "*"];
const VALUE = ["a", "1", ".", "-", " ", "%", "/", "?", "#", "+", ":", "é", "用户", "🙂", "v".repeat(300)];
const paths = {};
const calls = Array.from({ length: 1000 }, (_, i) => ({ path: `/r${i}`, url: `/r${i}`, sent: {} }));
for (const call of calls) {
  for (let n = 1 + below(3); n > 0; n--) {
    const [before, after, value] = [pick(["", words(LITERAL)]), pick(["", words(LITERAL)]), `1${words(VALUE)}`];
    const name = `p${n}${pick(["", "-id", ".id", "名"])}`;
    call.path += `/${before}{${name}}${after}`;
    call.url += `/${encodeURI(before)}${encodeURIComponent(value)}${encodeURI(after)}`;
    call.sent[name] = value;
    const fixed = pick(["", words(LITERAL).replace(/^\.+$/, "f")]); // a segment of fixed text only
    if (fixed) (call.path += `/${fixed}`), (call.url += `/${encodeURI(fixed)}`);
  }
  const parameters = Object.keys(call.sent).map((name) => ({ name, in: "path", required: true, schema: { type: "string" } }));
  const get = { responses: { 200: { description: "ok" } } };
  paths[call.path] = below(2) ? { parameters, get } : { get: { ...get, parameters } }; // both places are legal
}
const routes = [...(await generate({ paths })).get("src/app.ts").matchAll(/^ {2}\.get\((".*"), zValidator\("param", (z\..*)\), \(c\) => \{$/gm)];
for (const [i, { path, url, sent }] of calls.entries()) {
  const [, route, check] = routes[i] ?? [];
  assert.ok(route, `no parameter check for ${path}`);
  const app = new Hono().get(JSON.parse(route), (c) => c.json(new Function("z", `return ${check}`)(z).safeParse(c.req.param())));
  const res = await app.request(url);
  const { data } = res.ok ? await res.json() : {};
  for (const key of Object.keys(data ?? {})) if (/^fixed\d+$/.test(key)) delete data[key]; // fixed text, not a value
  assert.deepEqual(data, sent, `${path} answered ${res.status} to ${url} with other values`);
}

// 3) A credential slot never holds a literal: the check names each one, whatever it starts with, and passes a ref.
const NAMES = ["API_KEY", "GITHUB_TOKEN", "AWS_SECRET_ACCESS_KEY", "CLIENT_SECRET", "DB_PASSWORD", "PGPASSWORD", "MYSQL_PASS", "X-API-Key", "Authorization"];
const ALPHABETS = ["0123456789abcdef", "ABCDEFabcdef0123456789+/", "/~.-_", "!@#$%^&*()[]|;:'<>,? ", "éß用户🙂"].map((a) => [...a]);
const mcpServers = {};
for (let i = 0; i < 2000; i++) {
  const [alphabet, start] = [pick(ALPHABETS), pick(["", "/", "~", "./"])];
  const literal = start + Array.from({ length: 1 + below(40) }, () => pick(alphabet)).join("");
  const literals = [literal, `Bearer ${literal}`, `\${X:-${literal}}`, `Bearer \${X:-${literal}}`];
  const slot = { [pick(NAMES)]: pick(i < 1000 ? literals : ["", "${X}", " ${X} ", "Bearer ${X}", "${X:-}"]) };
  mcpServers[`${i < 1000 ? "literal" : "ref"}${i}`] = { [pick(["env", "headers"])]: slot };
}
const dir = mkdtempSync(join(tmpdir(), "turbo-properties-"));
cpSync(join(root, "scripts/check-mcp-env-refs.mjs"), join(dir, "scripts/check.mjs"));
writeFileSync(join(dir, ".mcp.json"), JSON.stringify({ mcpServers: { turbo: {}, ...mcpServers } }));
spawnSync(process.execPath, [join(dir, "scripts/check.mjs")], { stdio: ["ignore", "ignore", openSync(join(dir, "out.txt"), "w")] });
const refused = new Set(readFileSync(join(dir, "out.txt"), "utf8").match(/(?<=^ {2}- )\w+/gm));
rmSync(dir, { recursive: true, force: true });
for (const [name, server] of Object.entries(mcpServers)) assert.equal(refused.has(name), name.startsWith("literal"), JSON.stringify(server));

// 4) The audit names a critical fault whatever code stands around it, and never one inside a comment or a string.
const AROUND = ["const a = 'it\\'s';", 'const b = "say \\"hi\\"";', "const c = `x ${n} y`;", "const d = /[\"'`]/g;", "// it's `odd", "/* don't `stop */", "const f = (s) => /`/.test(s);", "function g(s) { return /`/.test(s); }", "const h = ok && /[`'\"]/.test(s);", "const i = total / count / 2;", "const u = 'https://x.dev//y';", "const j = 'src/**/*.ts';", "if (!/`/.test(s)) stop();", "const k = s ? /`/ : /'/;", "const l = [/`/, /\"/];"];
const FAULTS = [["P-02", "let cache = new Map();"], ["P-04", 'const p = z.object({ a: z.string().default("x") }).partial();'], ["S-11", 'app.use(cors({ origin: "*", credentials: true }));']];
for (let i = 0; i < 1000; i++) {
  const [before, [id, fault], quote] = [words(AROUND, "\n"), pick(FAULTS), pick([null, ["/*\n", "\n*/"], ["const doc = `\n", "\n`;"]])];
  const text = [before, quote ? quote.join(fault) : fault, words(AROUND, "\n")].join("\n");
  const lines = DETECTORS.find((d) => d.id === id).detect([{ path: "src/x.ts", text }], undefined).map((f) => f.line);
  assert.deepEqual(lines, quote ? [] : [before.split("\n").length + 1], `${id} in ${JSON.stringify(text)}`);
}
process.stdout.write("✓ properties smoke PASS (4 rules)\n");
