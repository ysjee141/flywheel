#!/usr/bin/env node
// fw lint for Phase 0 (DS-05 7): node tools/checks/src/cli.ts <loc|mermaid|docs|sql|all> [--changed-from <sha>] [--json] [--write-baseline] [--root <dir>] [--baseline <file>]
// CI passes --baseline from the base commit, so a PR cannot quiet its own finding by baselining it. Waivers are read
// from the checked tree: they are the reviewed way to allow one (R2, reason, expiry; DS-05 5.1).
// Exit codes: 0 pass, 1 new findings, 2 input error, 70 internal error; with several checkers, the largest.
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { InputError, readBaseline, readWaivers, type Waiver } from "./baseline.ts";
import { runChecks } from "./run.ts";
import type { Checker } from "./types.ts";
import { locChecker } from "../loc/check.ts";
import { mermaidChecker } from "../mermaid/check.ts";
import { docsChecker } from "../docs/check.ts";
import { sqlChecker } from "../sql/check.ts";

const CHECKERS: Checker[] = [locChecker, mermaidChecker, docsChecker, sqlChecker];
const USAGE = "usage: cli.ts <loc|mermaid|docs|sql|all> [--changed-from <sha>] [--json] [--write-baseline] [--root <dir>] [--baseline <file>]";
type Opts = { "changed-from"?: string; json?: boolean; "write-baseline"?: boolean; root?: string; baseline?: string };
const git = (root: string, args: string[]) =>
  execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 });

/** Tracked files (or those changed since <sha>, deletions left out) that the checker looks at. */
export function listFiles(root: string, supports: (f: string) => boolean, changedFrom?: string): string[] {
  const out = changedFrom ? git(root, ["diff", "--name-only", "-z", "--no-renames", "--diff-filter=d", `${changedFrom}...HEAD`]) : git(root, ["ls-files", "-z"]);
  return out.split("\0").filter((f) => f && supports(f));
}

function pick(positionals: string[], o: Opts): Checker[] {
  const name = positionals.length === 1 ? positionals[0] : "";
  const chosen = name === "all" ? CHECKERS : CHECKERS.filter((c) => c.id === name);
  if (!chosen.length) throw new InputError(USAGE);
  // one --baseline file or one written baseline cannot serve several checkers
  if (chosen.length > 1 && (o.baseline || o["write-baseline"])) throw new InputError("--baseline and --write-baseline need a single checker, not all");
  // a baseline built from changed files only would drop every other file's entries
  if (o["write-baseline"] && o["changed-from"]) throw new InputError("--write-baseline checks the whole tree; drop --changed-from");
  return chosen;
}

function repoRoot(o: Opts): string {
  const root = git(o.root ?? process.cwd(), ["rev-parse", "--show-toplevel"]).trim();
  // git diff names paths from the top level; a subfolder root would make every changed file look deleted
  if (o.root && realpathSync(o.root) !== realpathSync(root)) throw new InputError(`--root must be the repository's top level (${root}), not a subfolder`);
  return root;
}

function readOwnedWaivers(root: string): Waiver[] {
  const waivers = readWaivers(path.join(root, "tools/checks/waivers.yaml"));
  // a waiver no checker owns could never be used or reported; a typo must not linger
  const stray = waivers.find((w) => !CHECKERS.some((c) => c.rules.includes(w.rule)));
  if (stray) throw new InputError(`tools/checks/waivers.yaml: no checker owns rule ${stray.rule}`);
  return waivers;
}

async function runOne(c: Checker, root: string, o: Opts, waivers: Waiver[]): Promise<number> {
  const listed = listFiles(root, c.supports, o["changed-from"]);
  // a file deleted from the working tree but still in the index is skipped, not a crash; a baseline written without
  // it would silently drop its entries, so --write-baseline refuses
  const missing = listed.filter((f) => !existsSync(path.join(root, f)));
  if (o["write-baseline"] && missing.length) throw new InputError(`files in the index but not in the working tree: ${missing.join(", ")}`);
  const files = listed.filter((f) => !missing.includes(f));
  // the full set for waiver checks leaves out deleted files too, so both modes judge a waiver the same way
  const known = o["changed-from"] ? listFiles(root, c.supports).filter((f) => existsSync(path.join(root, f))) : files;
  const baseFile = o.baseline ? path.resolve(o.baseline) : path.join(root, `tools/checks/baseline/${c.id}.json`);
  const { report, unwaived } = await runChecks(c, files, known, root, o["write-baseline"] ? new Set() : readBaseline(baseFile, c.id), waivers);
  // a waived finding stays out of the baseline, so the waiver's expiry still ends it
  if (o["write-baseline"]) {
    // waiver problems and unparsable files must be fixed, never baselined
    const stop = report.findings.filter((f) => f.rule === "PARSE-ERROR" || f.rule.startsWith("WAIVER-"));
    for (const f of stop) console.log(`${f.rule} ${f.file}:${f.line} ${f.message}`);
    return stop.length ? 1 : writeBaseline(baseFile, c.id, unwaived.map((f) => f.fingerprint));
  }
  if (o.json) console.log(JSON.stringify(report, null, 1));
  else for (const f of report.findings) console.log(`${f.warn ? "warning " : ""}${f.rule} ${f.file}:${f.line} ${f.message}`);
  if (!o.json) console.error(`${c.id}: ${files.length} files, ${report.findings.length} new findings`);
  return report.ok ? 0 : 1;
}

async function main(argv: string[]): Promise<number> {
  const { values: o, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    "changed-from": { type: "string" }, json: { type: "boolean" }, "write-baseline": { type: "boolean" }, root: { type: "string" }, baseline: { type: "string" } } });
  const chosen = pick(positionals, o);
  const root = repoRoot(o);
  const waivers = readOwnedWaivers(root);
  let code = 0;
  for (const c of chosen) code = Math.max(code, await runOne(c, root, o, waivers));
  return code;
}

function writeBaseline(file: string, checker: string, fps: string[]): number {
  writeFileSync(file, JSON.stringify({ schema: 1, checker, fingerprints: [...new Set(fps)].sort() }, null, 1) + "\n");
  console.error(`wrote ${file} (${new Set(fps).size} fingerprints)`);
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (e) {
  console.error(e instanceof InputError ? e.message : e);
  process.exitCode = e instanceof InputError || (e as { code?: string }).code?.startsWith("ERR_PARSE_ARGS") ? 2 : 70;
}
