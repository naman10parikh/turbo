#!/usr/bin/env node
/**
 * check-mcp-env-refs (C14) — assert `.mcp.json` never hardcodes a secret.
 *
 * The threat: a literal credential pasted into an MCP server's `env` block (or anywhere in the file).
 * The contract (HARNESS-OVERRIDES §7 "no live keys — env refs only"):
 *   1. No real-key PREFIX anywhere in the file (sk-ant-, ghp_/gho_, sk_live_, xox[bap]-, AKIA…).
 *      Targeted prefixes only — NOT a brittle `[A-Za-z0-9_]{32,}` heuristic that false-fails on a
 *      legitimate long env-var name / packed module path / base64-ish config default.
 *   2. Every `env` and `headers` string value (the secret-bearing slots) is EITHER a `${...}` reference OR a
 *      manifestly-non-secret config literal (a relative/absolute path or a short flag) — a SECRET
 *      value must always be a `${...}` ref.
 *   3. `args` and `url` are mostly package names, flags and addresses, so only a value that a credential's
 *      name introduces is read there: `--token X`, `API_KEY=X`, `Authorization: X`, `?api_key=X`, `user:X@host`.
 *
 * Why not "every env value must literally be `^${...}$`"? The inherited config legitimately sets
 * non-secret config via env (`MEMORY_FILE_PATH: ./memory/MEMORY.md`, `VAULT_PATH: ./brain`) — those are
 * paths, not credentials. Forcing them through `${...}` would be cargo-cult. The real invariant is:
 * **nothing secret is ever a literal.** This script enforces that intent precisely and is cold-runnable.
 *
 * Exit 0 = clean; non-zero = a violation (printed). Run: node scripts/check-mcp-env-refs.mjs
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const mcpPath = join(here, "..", ".mcp.json");

/** Real-key prefixes (targeted — a literal secret of one of these shapes is a hard fail anywhere). */
const REAL_KEY_PREFIX = /(sk-ant-|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|sk_live_|xox[bap]-|AKIA[0-9A-Z]{16})/;

/** A `${VAR}` reference (optionally with surrounding whitespace). */
const ENV_REF = /^\s*\$\{[^}]+\}\s*$/;

/** A `${VAR:-fallback}` reference: the fallback is a literal in the file, so it is checked like one. */
const ENV_REF_FALLBACK = /^\s*\$\{[^}]*?:-([^}]*)\}\s*$/;

/** Env and header names that hold a credential: their value is never a literal, however short. */
const SECRET_NAME = /(^|[_-])(API_?KEY|KEY|TOKEN|SECRET|PASS|PAT|AUTHORIZATION)$|PASSW(OR)?D$|PASSPHRASE$|[_-]PWD$/i;

/**
 * A non-secret config literal: a path (starts with ./ ../ / or ~), or a short flag/identifier that
 * obviously isn't a credential. Anything else that is a long opaque literal is treated as suspect.
 */
function isSafeConfigLiteral(key, raw) {
  const v = raw.replace(/^(Bearer|Basic) (?=\$\{)/i, ""); // the scheme in front of a header's ref is no secret
  const fallback = ENV_REF_FALLBACK.exec(v);
  if (fallback) return isSafeConfigLiteral(key, fallback[1]);
  if (v === "" || ENV_REF.test(v)) return true; // empty, or a ref with no literal in it
  if (REAL_KEY_PREFIX.test(v)) return false; // a real-key shape is never safe
  // A credential slot must be a ${...} ref. Asked before the path test: one base64 key in 64 starts with "/".
  if (SECRET_NAME.test(key)) return false;
  if (/^(\.\/|\.\.\/|\/|~)/.test(v)) return true; // a path
  // Short, low-entropy values (flags, ports, booleans, simple identifiers) are config, not secrets.
  if (v.length <= 24 && /^[A-Za-z0-9_.:/-]*$/.test(v)) return true;
  return false; // long opaque literal in an env slot → must be a ${...} ref
}

/** The [name, value] pairs that a command line or an address gives to a credential. */
function* credentialsIn(texts) {
  for (const [i, text] of texts.entries()) {
    if (typeof text !== "string") continue;
    const [, name, sep, value] = /^-{0,2}([\w-]+)(?:(=|:\s*)([\s\S]*))?$/.exec(text) ?? [];
    const next = texts[i + 1];
    if (sep) yield [name, value];
    else if (name && text.startsWith("-") && typeof next === "string" && !/^--?[A-Za-z]/.test(next)) yield [name, next];
    if (!/^[a-z][\w+.-]*:\/\//i.test(text)) continue;
    const login = /:\/\/((?:\$\{[^}]*\}|[^/?#@\s])*)@/.exec(text)?.[1] ?? "";
    const [, user, password] = /^((?:\$\{[^}]*\}|[^:])*)(?::([\s\S]*))?$/.exec(login) ?? [];
    if (password !== undefined) yield ["password", password];
    else if (/^http/i.test(text)) yield ["password", user]; // https://TOKEN@host: the name is the credential
    for (const [, key, val] of text.matchAll(/[?&#]([\w.-]+)=((?:\$\{[^}]*\}|[^&#])*)/g)) yield [key, val];
  }
}

function fail(msg) {
  process.stderr.write(`✗ check-mcp-env-refs: ${msg}\n`);
  process.exit(1);
}

/** Check one MCP config file; the root .mcp.json must also carry the OWN turbo server. */
function checkFile(path, label, requireTurbo) {
  let raw;
  try {
    raw = readFileSync(path, "utf8");
  } catch (e) {
    fail(`cannot read ${label}: ${e instanceof Error ? e.message : String(e)}`);
  }

  // 1) No real-key prefix anywhere in the raw file.
  if (REAL_KEY_PREFIX.test(raw)) {
    fail(`a real-key prefix (sk-ant-/ghp_/gho_/sk_live_/xox*-/AKIA…) appears literally in ${label}`);
  }

  let cfg;
  try {
    cfg = JSON.parse(raw);
  } catch (e) {
    fail(`${label} is not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }

  const servers = cfg.mcpServers ?? {};
  if (requireTurbo && !servers.turbo) fail("`.mcp.json` is missing the OWN `turbo` server entry (C14)");

  // 2) Every env and header string value is a ref or a safe config literal.
  const violations = [];
  for (const [name, server] of Object.entries(servers)) {
    for (const slot of ["env", "headers"]) {
      for (const [key, value] of Object.entries(server?.[slot] ?? {})) {
        if (typeof value !== "string") continue;
        if (!isSafeConfigLiteral(key, value)) {
          violations.push(`${name}.${slot}.${key} is a literal that must be a \${...} ref (looks secret-bearing)`);
        }
      }
    }
  }

  for (const [name, server] of Object.entries(servers)) {
    for (const [slot, texts] of [["args", server?.args], ["url", [server?.url]]]) {
      for (const [key, value] of credentialsIn(Array.isArray(texts) ? texts : [])) {
        if (SECRET_NAME.test(key.replace(/([a-z])([A-Z])/g, "$1_$2")) && !isSafeConfigLiteral("SECRET", value)) {
          violations.push(`${name}.${slot} gives ${key} a literal that must be a \${...} ref`);
        }
      }
    }
  }

  if (violations.length > 0) {
    for (const v of violations) process.stderr.write(`  - ${v}\n`);
    fail(`${violations.length} value(s) in ${label} hardcode a potential secret — use \${...} refs`);
  }
  return Object.keys(servers).length;
}

const servers = { length: checkFile(mcpPath, ".mcp.json", true) };
// The developer config (secret-bearing servers live here since CP158) gets the same check when present.
const devPath = join(here, "..", ".mcp.dev.json");
if (existsSync(devPath)) servers.length += checkFile(devPath, ".mcp.dev.json", false);

process.stdout.write(
  `✓ check-mcp-env-refs: turbo server present; no real-key prefixes; all env values are \${...} refs or safe config literals (${servers.length} servers across .mcp.json and .mcp.dev.json)\n`,
);
