/**
 * detectors — the pitfall scanners (B8), each keyed to a `brain/KNOWN-PITFALLS.md` P-ID.
 *
 * Detection is the load-bearing part (it makes a pitfall *checkable*, not just memorable). Each
 * detector is conservative: it flags the documented symptom, with the file + line for the fix.
 * The generator's own output (B6/B7) MUST pass with zero P-02/P-04 (PLAN Risk #1).
 */
import { posix } from "node:path";
import type { Detector, Finding, ScanFile } from "../types.js";

/** Helper: iterate lines with 1-based numbers. */
function eachLine(file: ScanFile, fn: (line: string, num: number) => void): void {
  const lines = file.text.split("\n");
  for (let i = 0; i < lines.length; i++) fn(lines[i] ?? "", i + 1);
}

/** Only scan TS/JS source (not the generated openapi JSON-as-const or configs) for code smells. */
function isCode(path: string): boolean {
  return /\.([cm]?[jt]s|[jt]sx)$/.test(path) && !/\.d\.[cm]?ts$/.test(path);
}

/**
 * Blank out comments, strings and regex literals, keeping length + newlines (offsets stay valid).
 * A `/` starts a regex after one of these marks or `return`; a missed regex that holds a quote or a backtick
 * would open a "string" there and hide the code after it from every detector.
 */
function maskText(text: string): string {
  return text.replace(
    /(\/\*[\s\S]*?\*\/|\/\/[^\n]*)|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`|(?<=(?:[(,=:[{;!&|?>]|\breturn)\s*)\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*/g,
    (m: string, comment?: string) => m.replace(/[^\n]/g, comment ? " " : "_"),
  );
}

/** Count the arguments of the call whose `(` is at `open` (in masked text; a trailing comma is not one). */
function countArgs(masked: string, open: number): number {
  let depth = 0;
  let args = 0;
  let fresh = true;
  for (let i = open; i < masked.length; i++) {
    const ch = masked.charAt(i);
    if (")]}".includes(ch)) {
      depth--;
      if (depth === 0) return args;
      continue;
    }
    if (depth === 1 && ch === ",") {
      fresh = true;
      continue;
    }
    if (depth === 1 && fresh && /\S/.test(ch)) {
      args++;
      fresh = false;
    }
    if ("([{".includes(ch)) depth++;
  }
  return args;
}

/** End offset of the statement holding the `(` at `open`; a next line starting with `.` continues it. */
function statementEnd(masked: string, open: number): number {
  let depth = 0;
  for (let i = open; i < masked.length; i++) {
    const ch = masked.charAt(i);
    if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth--;
    else if (depth === 0 && (ch === ";" || (ch === "\n" && !/^\s*\./.test(masked.slice(i))))) return i;
  }
  return masked.length;
}

/** Heuristic: a line that is at module scope (no leading indentation → top level). */
function isModuleScope(line: string): boolean {
  return /^[A-Za-z]/.test(line) || /^(export|const|let|var)\b/.test(line.trimStart()) === false
    ? /^(export\s+)?(const|let|var)\b/.test(line)
    : false;
}

// P-02 🔴 — module-scope mutable cross-request state (new Map()/Set()/object-as-cache, lazy-init).
const p02: Detector = {
  id: "P-02",
  title: "module-scope mutable cross-request state (Fluid-racy + cold-empty)",
  detect(files) {
    const findings: Finding[] = [];
    for (const file of files) {
      if (!isCode(file.path)) continue;
      // Restrict the strongest signal to api-route-shaped files, but a module-scope mutable Map/Set
      // anywhere is the documented smell.
      eachLine({ path: file.path, text: maskText(file.text) }, (line, num) => {
        const trimmed = line.trimStart();
        const indented = line.length - trimmed.length > 0;
        const isTopLevel = !indented && /^(export\s+)?(let|var|const)\b/.test(trimmed);
        // new Map()/Set() assigned to a top-level let/var (mutable cross-request cache).
        // Allow an optional generic type-arg list — `new Map<string, string>()` is the same smell.
        if (isTopLevel && /^(export\s+)?(let|var)\b.*\b(new\s+(Map|Set)\s*(<.*>)?\s*\()/.test(trimmed)) {
          findings.push({
            pitfall: "P-02",
            file: file.path,
            line: num,
            severity: "critical",
            message:
              "module-scope mutable `new Map()/Set()` — racy under Vercel Fluid + empty on cold start. Externalize (Upstash/Supabase) or pass the ID from the client.",
          });
        }
        // lazy-init singleton: `let X = null` then `if (!X) X = ...` (the classic).
        if (isTopLevel && /^(export\s+)?let\b.*=\s*(null|undefined)\s*;?$/.test(trimmed)) {
          findings.push({
            pitfall: "P-02",
            file: file.path,
            line: num,
            severity: "high",
            message:
              "module-scope mutable `let` (lazy-init cross-request state smell) — move into function scope or externalize.",
          });
        }
      });
    }
    return findings;
  },
};

/** The fields with a default of their own in the object given to the call whose `(` is at `open`, and where the call ends. */
function ownDefaults(masked: string, open: number): { fields: string[]; end: number } {
  const fields: string[] = [];
  let [depth, field, i] = [0, open, open];
  for (; i < masked.length; i++) {
    const ch = masked.charAt(i);
    if ("([{".includes(ch)) {
      if (++depth === 2) field = i;
    } else if (")]}".includes(ch)) {
      if (--depth === 0) break;
    } else if (depth === 2 && ch === ",") field = i;
    // Depth 2 is the object's own fields; a default inside a nested array item is not reset by PATCH.
    else if (depth === 2 && masked.startsWith(".default(", i)) fields.push(/^.\s*(\w+)/.exec(masked.slice(field, i))?.[1] ?? "");
  }
  return { fields, end: i + 1 };
}

/**
 * Follow the calls chained onto a schema from `at`. `fields` are the ones that still have their default at the end.
 * `partial` is where `.partial(` stands, when any of them has it there.
 */
function followChain(masked: string, at: number, fields: readonly string[]): { fields: string[]; partial?: number } {
  let left = [...fields];
  const call = /\s*\.\s*(\w+)\s*\(/y;
  while (left.length > 0) {
    call.lastIndex = at;
    const m = call.exec(masked);
    if (!m) return { fields: /\s*\./y.test(masked.slice(at)) ? [] : left }; // `.shape` and the like is no longer the schema
    if (m[1] === "partial") return { fields: left, partial: at + m[0].indexOf(".") };
    const open = call.lastIndex - 1;
    const added = ownDefaults(masked, open);
    const args = masked.slice(open, added.end);
    const named = (field: string): boolean => new RegExp(`\\b${field}\\b`).test(args);
    if (m[1] === "pick") left = left.filter(named);
    if (m[1] === "omit") left = left.filter((field) => !named(field));
    if (/^(?:safeE|e)xtend$/.test(m[1] ?? "")) left = [...left.filter((field) => !named(field)), ...added.fields];
    at = added.end;
  }
  return { fields: left };
}

/** The name in `const name = `, when that stands right before `at`. */
function declaredName(masked: string, at: number): string | undefined {
  return /\b(?:const|let|var)\s+(\w+)\s*(?::[^=;]*)?=\s*$/.exec(masked.slice(Math.max(0, at - 200), at))?.[1];
}

const IMPORT =
  /\b(?:import\s+(?:\w+\s*,\s*)?(?:\*\s*as\s+(\w+)|\{([^}]*)\})\s*from|(?:const|let|var)\s+(?:(\w+)|\{([^}]*)\})\s*=\s*require\s*\()\s*(_+)/g;
type Code = ReadonlyMap<string, { text: string; masked: string }>;

/** What `file` calls the schema `name` that `home` declares: that name, an import's alias, or a member of the whole import. */
function localNames(name: string, home: string, file: string, code: Code): string[] {
  if (file === home) return [name];
  const { text, masked } = code.get(file) ?? { text: "", masked: "" };
  const bare = (path: string): string => path.replace(/\.[cm]?[jt]sx?$/, "").replace(/\/index$/, "");
  return [...masked.matchAll(IMPORT)].flatMap((m) => {
    const end = m.index + m[0].length;
    const path = text.slice(end - (m[5]?.length ?? 0) + 1, end - 1);
    // Another file that declares the same name: this import is about that one.
    const target = path.startsWith(".") ? bare(posix.join(posix.dirname(file), path)) : undefined;
    const other = [...code].find(([p]) => p !== home && bare(p) === target)?.[1].masked;
    if (other !== undefined && new RegExp(`\\bconst\\s+${name}\\b`).test(other)) return [];
    const whole = m[1] ?? m[3];
    if (whole) return [`${whole}.${name}`];
    return (m[2] ?? m[4] ?? "").split(",").flatMap((part) => {
      const [, from, as] = /^\s*(\w+)(?:\s*(?:as\s|:)\s*(\w+))?\s*$/.exec(part) ?? [];
      return from === name ? [as ?? name] : [];
    });
  });
}

/** Every place where the schema `name`, which `home` declares, is made partial while one of `fields` still has its default. */
function partialReuse(name: string, fields: readonly string[], home: string, code: Code, seen = new Set<string>()): Finding[] {
  if (fields.length === 0 || seen.has(`${home} ${name}`)) return [];
  seen.add(`${home} ${name}`);
  return [...code].flatMap(([file, { masked }]) =>
    localNames(name, home, file, code).flatMap((local) =>
      [...masked.matchAll(new RegExp(`(?<![\\w.])${local.replace(".", "\\s*\\.\\s*")}(?=\\s*\\.)`, "g"))].flatMap((m) => {
        const chain = followChain(masked, m.index + m[0].length, fields);
        if (chain.partial === undefined) {
          // `const Create = Task.extend({ ... })` keeps the defaults under a new name.
          const next = declaredName(masked, m.index);
          return next ? partialReuse(next, chain.fields, file, code, seen) : [];
        }
        return [{
          pitfall: "P-04",
          file,
          line: masked.slice(0, m.index).split("\n").length,
          severity: "critical" as const,
          message: `schema \`${local}\` (has .default()) is .partial()'d for PATCH — defaults still fire. Build a dedicated no-default PATCH schema.`,
        }];
      }),
    ),
  );
}

// P-04 🔴 — a create-schema with .default() reused/partial'd for PATCH (data loss).
const p04: Detector = {
  id: "P-04",
  title: "defaulted create-schema reused for PATCH (Zod .default() data loss)",
  detect(files) {
    const findings: Finding[] = [];
    const code: Code = new Map(files.filter((f) => isCode(f.path)).map((f) => [f.path, { text: f.text, masked: maskText(f.text) }]));
    for (const file of files) {
      const masked = code.get(file.path)?.masked;
      if (masked === undefined) continue;
      // Flag a schema that carries .default() AND is .partial()'d in the same expression chain
      // (the exact symptom: a defaulted schema being partial'd to validate PATCH).
      eachLine({ path: file.path, text: masked }, (line, num) => {
        if (/\.default\(/.test(line) && /\.partial\(\)/.test(line)) {
          findings.push({
            pitfall: "P-04",
            file: file.path,
            line: num,
            severity: "critical",
            message:
              "`.default()` survives under `.partial()` (Zod 4) — a PATCH omitting this field resets it. Use a dedicated no-default PATCH schema.",
          });
        }
      });
      // Same chain over several lines: `z.object({ …own field with .default()… }).partial()`, also with calls between.
      for (const m of masked.matchAll(/\bz\.(?:strictO|looseO|o)bject\(/g)) {
        const own = ownDefaults(masked, m.index + m[0].length - 1);
        const chain = followChain(masked, own.end, own.fields);
        if (chain.partial === undefined) {
          // The same schema made partial under a name, whatever the name is, here or in a file that imports it.
          const name = declaredName(masked, m.index);
          if (name) findings.push(...partialReuse(name, chain.fields, file.path, code));
          continue;
        }
        const line = masked.slice(0, chain.partial).split("\n").length;
        if (findings.some((f) => f.file === file.path && f.line === line)) continue; // the line check has it
        findings.push({
          pitfall: "P-04",
          file: file.path,
          line,
          severity: "critical",
          message:
            "`.default()` survives under a chained `.partial()` (Zod 4) — a PATCH omitting this field resets it. Use a dedicated no-default PATCH schema.",
        });
      }
      // Cross-line: a const that both has .default() and is referenced by a *.partial() PATCH schema.
      // Check EVERY create-schema in the file, each against its own statement only.
      for (const m of masked.matchAll(/const\s+(\w*[Cc]reate\w*)\s*=\s*z\.object\(/g)) {
        const start = m.index ?? 0;
        const body = masked.slice(start, statementEnd(masked, start + m[0].length - 1));
        if (!/\.default\(/.test(body)) continue;
        const createName = m[1];
        const reuse = new RegExp(`\\b${createName}\\.partial\\(\\)`);
        if (reuse.test(masked)) {
          const idx = masked.slice(0, masked.search(reuse)).split("\n").length;
          if (findings.some((f) => f.file === file.path && f.line === idx)) continue; // named above
          findings.push({
            pitfall: "P-04",
            file: file.path,
            line: idx,
            severity: "critical",
            message: `create-schema \`${createName}\` (has .default()) is .partial()'d for PATCH — defaults still fire. Build a dedicated no-default PATCH schema.`,
          });
        }
      }
    }
    return findings;
  },
};

// P-09 🟠 — no `tsc --noEmit` CI/script gate (native strip-types ships silent `any`).
const p09: Detector = {
  id: "P-09",
  title: "missing tsc --noEmit type-check gate",
  detect(files, pkg) {
    const findings: Finding[] = [];
    const scripts = (pkg?.scripts ?? {}) as Record<string, string>;
    const hasGate = Object.values(scripts).some((s) => /tsc[^\n]*--noEmit/.test(s));
    // Also accept a CI workflow with the gate (a commented-out step is not a gate).
    const ciHasGate = files.some(
      (f) => /\.ya?ml$/.test(f.path) && /tsc[^\n]*--noEmit/.test(f.text.replace(/(^|\s)#[^\n]*/g, "$1")),
    );
    if (!hasGate && !ciHasGate) {
      findings.push({
        pitfall: "P-09",
        file: "package.json",
        line: 0,
        severity: "high",
        message:
          "no `tsc --noEmit` gate (script or CI) — native `.ts` execution strips types without checking them; the no-any law is unenforced.",
      });
    }
    return findings;
  },
};

// P-10/P-11 🟠 — SSE traps: streaming route missing X-Accel-Buffering:no or the 3rd-arg handler.
const p10p11: Detector = {
  id: "P-10/P-11",
  title: "SSE streaming traps (nginx buffering + onError-after-headers)",
  detect(files) {
    const findings: Finding[] = [];
    for (const file of files) {
      if (!isCode(file.path)) continue;
      const text = file.text;
      const usesStream = /streamSSE\s*\(|\bstreamText\s*\(/.test(text);
      if (!usesStream) continue;
      // Look for the header being *set* (c.header('X-Accel-Buffering', ...) or an object literal
      // entry), NOT a bare mention — a comment or string that merely names the header must not mask
      // the P-10 finding (T-council false-negative). The header value `no` is the fix; we accept any
      // set form to avoid over-fitting.
      // In masked text a comment is blank and a string is `_`, so the match start tells which it is.
      const masked = maskText(text);
      const setsAccelBuffering =
        [...text.matchAll(/\bheader\s*\(\s*["'`]X-Accel-Buffering["'`]/gi)].some(
          (m) => masked.charAt(m.index ?? 0) === text.charAt(m.index ?? 0),
        ) ||
        [...text.matchAll(/["'`]X-Accel-Buffering["'`]\s*:/gi)].some((m) => masked.charAt(m.index ?? 0) === "_");
      if (!setsAccelBuffering) {
        findings.push({
          pitfall: "P-10",
          file: file.path,
          line: text.slice(0, text.search(/streamSSE|streamText/)).split("\n").length,
          severity: "high",
          message:
            "streaming route without `X-Accel-Buffering: no` — tokens batch behind nginx and arrive as one dump.",
        });
      }
      // 3rd-arg error handler: streamSSE(c, cb, onError) — flag EVERY 2-arg call (a guarded route in
      // the same file must not mask an unguarded one).
      for (const call of masked.matchAll(/\bstreamSSE\s*\(/g)) {
        const at = call.index ?? 0;
        if (countArgs(masked, at + call[0].length - 1) !== 2) continue;
        findings.push({
          pitfall: "P-11",
          file: file.path,
          line: masked.slice(0, at).split("\n").length,
          severity: "high",
          message:
            "`streamSSE` without the 3rd-arg error handler — an in-stream throw is NOT caught by app.onError (headers already sent); write an `event: error` frame and close.",
        });
      }
    }
    return findings;
  },
};

// P-03 🟠 — raw `hc<AppType>` instead of the precompiled hcWithType (RPC type loss as routes grow).
const p03: Detector = {
  id: "P-03",
  title: "raw hc() RPC client (type loss / 'excessively deep')",
  detect(files) {
    const findings: Finding[] = [];
    for (const file of files) {
      if (!isCode(file.path)) continue;
      eachLine(file, (line, num) => {
        // raw `hc<...>(` used to build the client, where no hcWithType wrapper exists in the file.
        if (/\bhc<\w+>\s*\(/.test(line) && !/hcWithType/.test(file.text)) {
          findings.push({
            pitfall: "P-03",
            file: file.path,
            line: num,
            severity: "medium",
            message:
              "raw `hc<AppType>()` client — ship `hcWithType` (precompiled client type) and chain routes into one AppType to avoid 'excessively deep' as routes grow.",
          });
        }
      });
    }
    return findings;
  },
};

// S-11 🔴 — CORS wildcard + credentials; JWT accepting non-Bearer.
const s11: Detector = {
  id: "S-11",
  title: "Hono middleware CVE surface (CORS wildcard+credentials, JWT non-Bearer)",
  detect(files) {
    const findings: Finding[] = [];
    for (const file of files) {
      if (!isCode(file.path)) continue;
      const text = file.text;
      // cors({ origin: "*", credentials: true }) in any order — both inside the SAME call.
      const masked = maskText(text);
      for (const call of masked.matchAll(/cors\s*\(/g)) {
        const at = call.index ?? 0;
        let end = at + call[0].length;
        for (let depth = 1; end < masked.length && depth > 0; end++) {
          if ("([{".includes(masked.charAt(end))) depth++;
          else if (")]}".includes(masked.charAt(end))) depth--;
        }
        // Read the `*` in the text, but only where the masked text shows code: a commented-out origin is no leak.
        const wildcard = [...text.slice(at, end).matchAll(/origin\s*:\s*["'`]\*["'`]/g)].some(
          (m) => masked.startsWith("origin", at + (m.index ?? 0)),
        );
        // No origin at all is the same leak: Hono's default origin is "*". A spread may hold one, so it is not judged.
        const code = masked.slice(at, end);
        const quotedOrigin = [...text.slice(at, end).matchAll(/["'`]origin["'`]\s*:/g)].some(
          (m) => masked.charAt(at + (m.index ?? 0)) === "_",
        );
        const byDefault = /^cors\s*\(\s*\{/.test(code) && !/\borigin\b|\.\.\./.test(code) && !quotedOrigin;
        if (!(wildcard || byDefault) || !/credentials\s*:\s*true/.test(code)) continue;
        findings.push({
          pitfall: "S-11",
          file: file.path,
          line: text.slice(0, at).split("\n").length,
          severity: "critical",
          message: "CORS `origin: '*'` (also the default when no origin is given) WITH `credentials: true` — a credentialed wildcard leak. Pin explicit origins.",
        });
      }
    }
    return findings;
  },
};

export const DETECTORS: readonly Detector[] = [p02, p04, p09, p10p11, p03, s11];

/** Re-export the module-scope helper for the standalone version-pin detector (B9 reuse). */
export { isCode, isModuleScope };
