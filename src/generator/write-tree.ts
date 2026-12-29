/**
 * write-tree — write a generated file map to disk, atomically enough to survive a mid-run kill.
 *
 * Strategy: write the whole tree into a sibling `<out>.tmp-<pid>` dir, then `rename` it into place.
 * A SIGKILL before the rename leaves only the temp dir (never a half-written `<out>` reported as
 * success — the chaos-test invariant). On any error we remove the temp dir (clean up our own mess).
 *
 * Containment (T-council BLOCKER): the rename only succeeds onto an empty path, so the destination
 * has to be cleared first. We MUST NOT clear an arbitrary existing directory — that would let
 * `turbo api --out ~/important` delete the user's files with no confirmation. So before clearing,
 * we require the destination to be SAFE to overwrite: it must be absent, empty, or a tree turbo
 * itself generated (its package.json carries `_generatedBy: "turbo"`) and nobody has worked in since:
 * a generated service is a start, and filling in its handlers is the point. Anything else is
 * refused with a typed error unless the caller passes `force`.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { err, ok, type Result } from "../core/result.js";

/** What an install, a build or turbo's run log puts into a service: never the user's work. */
const REBUILT = new Set(["node_modules", "dist", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", "logs/runs.jsonl"]);

/** The hash of one file. package.json holds the hashes, so its own leaves them out. */
function hashOf(rel: string, contents: string): string {
  const text = rel === "package.json" ? JSON.stringify({ ...JSON.parse(contents), _generatedFiles: undefined }) : contents;
  return createHash("sha256").update(text).digest("hex");
}

/** Record in package.json what each file held, so a later run can tell the user's work from its own. */
export function stampFiles(files: Map<string, string>): void {
  const pkg = JSON.parse(files.get("package.json") ?? "{}") as Record<string, unknown>;
  const hashes = Object.fromEntries([...files].map(([rel, contents]) => [rel, hashOf(rel, contents)]));
  files.set("package.json", JSON.stringify({ ...pkg, _generatedFiles: hashes }, null, 2) + "\n");
}

/** Every path under `dir` that is not exactly as turbo wrote it. A tree without a record vouches for package.json only. */
function changedPaths(dir: string, recorded: Record<string, unknown> | undefined, under = ""): string[] {
  return readdirSync(join(dir, under), { withFileTypes: true }).flatMap((entry) => {
    const rel = under + entry.name;
    if (REBUILT.has(rel) || entry.name === ".DS_Store") return []; // Finder leaves one in each folder it opens
    if (entry.isDirectory()) return rel === ".git" ? [rel] : changedPaths(dir, recorded, `${rel}/`);
    if (!entry.isFile()) return [rel];
    const same = recorded ? recorded[rel] === hashOf(rel, readFileSync(join(dir, rel), "utf8")) : rel === "package.json";
    return same ? [] : [rel];
  });
}

/**
 * Is `dir` safe to overwrite without `force`? Safe = absent, empty, or a previously turbo-generated
 * tree that is still as turbo wrote it. A directory with foreign files is NOT safe. The only signal is the self-identifying
 * `_generatedBy:"turbo"` field in the top-level package.json (set by packageJsonSource). A marker
 * comment in one `.ts` file proves nothing: a user may have copied that file into their own folder.
 */
function overwriteSafety(dir: string): { safe: true } | { safe: false; reason: string } {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { safe: true }; // absent → nothing to lose
    // A file, or a directory we cannot list: the rmSync below would still delete it, so refuse.
    return {
      safe: false,
      reason: `refusing to overwrite a path that is not a readable directory: ${dir} (pass --force to overwrite)`,
    };
  }
  if (entries.length === 0) return { safe: true }; // empty dir is fine to claim

  // Primary: a turbo-generated tree's package.json carries `_generatedBy: "turbo"`.
  try {
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Record<string, unknown>;
    if (pkg._generatedBy === "turbo") {
      const changed = changedPaths(dir, pkg._generatedFiles as Record<string, unknown> | undefined);
      if (changed.length === 0) return { safe: true };
      // --force deletes all of them, so name them all, or say how many more there are.
      const list = changed.slice(0, 10).join(", ") + (changed.length > 10 ? `, and ${changed.length - 10} more` : "");
      return {
        safe: false,
        reason: `refusing to overwrite ${dir}: added or changed after turbo wrote the folder, and would be deleted: ${list}. Use another --out, or pass --force to delete all of that`,
      };
    }
  } catch {
    // no/unparseable package.json, or a file that cannot be read — not provably turbo's, so refuse below
  }

  return {
    safe: false,
    reason: `refusing to overwrite non-empty directory not generated by turbo: ${dir} (pass --force to overwrite)`,
  };
}

export function writeTree(
  outDir: string,
  files: Map<string, string>,
  opts: { force?: boolean } = {},
): Result<string, string> {
  const finalDir = resolve(outDir);

  // Containment gate: never delete a directory turbo didn't create unless explicitly forced.
  if (!opts.force) {
    const safety = overwriteSafety(finalDir);
    if (!safety.safe) return err(safety.reason);
  }

  const tmpDir = `${finalDir}.tmp-${process.pid}`;
  try {
    // Clean any stale temp from a prior aborted run.
    rmSync(tmpDir, { recursive: true, force: true });
    mkdirSync(tmpDir, { recursive: true });

    for (const [rel, contents] of files) {
      const dest = join(tmpDir, rel);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, contents, "utf8");
    }

    // `finalDir` is only replaced AFTER the safety gate above has cleared it (or `force` was passed)
    // AND the new tree is fully written. It is moved aside, not deleted: a delete can fail half-way
    // (a root-owned `dist/`), and that would lose the previous tree.
    const oldDir = `${finalDir}.old-${process.pid}`;
    let movedOld = false;
    try {
      renameSync(finalDir, oldDir);
      movedOld = true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; // absent → nothing to move
    }
    try {
      // Atomic flip: the tree only "exists" at finalDir once fully written.
      renameSync(tmpDir, finalDir);
    } catch (e) {
      if (movedOld) renameSync(oldDir, finalDir); // put the previous tree back
      throw e;
    }
    if (movedOld) {
      try {
        rmSync(oldDir, { recursive: true, force: true });
      } catch (oldErr) {
        console.warn(
          `[write-tree] the new tree is in place, but the previous one could not be fully removed: ${oldDir}:`,
          oldErr instanceof Error ? oldErr.message : String(oldErr),
        );
      }
    }
    return ok(finalDir);
  } catch (e) {
    // Clean up the partial temp dir — never leave a half-tree masquerading as output.
    try {
      rmSync(tmpDir, { recursive: true, force: true });
    } catch (cleanupErr) {
      console.warn(
        "[write-tree] temp cleanup failed:",
        cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr),
      );
    }
    return err(`write failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}
