#!/usr/bin/env node
// fw lint loc for Phase 0 (DS-05 7): node tools/checks/src/cli.ts loc [--changed-from <sha>] [--json] [--write-baseline] [--root <dir>] [--baseline <file>]
// CI passes --baseline from the base commit, so a PR cannot quiet its own finding by baselining it. Waivers are read
// from the checked tree: they are the reviewed way to allow one (R2, reason, expiry; DS-05 5.1).
// Exit codes: 0 pass, 1 new findings, 2 input error, 70 internal error.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { InputError, readBaseline, readWaivers } from "./baseline.ts";
import { runChecks } from "./run.ts";
import { locChecker, supported } from "../loc/check.ts";

const HERE = path.resolve(import.meta.dirname, "..");
const git = (root: string, args: string[]) =>
  execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 });

/** Tracked files (or those changed since <sha>, deletions left out), minus exclude.txt patterns. */
export function listFiles(root: string, changedFrom?: string): string[] {
  const out = changedFrom ? git(root, ["diff", "--name-only", "-z", "--no-renames", "--diff-filter=d", `${changedFrom}...HEAD`]) : git(root, ["ls-files", "-z"]);
  const ex = readFileSync(path.join(HERE, "loc/exclude.txt"), "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  return out.split("\0").filter((f) => f && supported(f) && !ex.some((p) => path.matchesGlob(f, p)));
}

async function main(argv: string[]): Promise<number> {
  const { values: o, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    "changed-from": { type: "string" }, json: { type: "boolean" }, "write-baseline": { type: "boolean" }, root: { type: "string" }, baseline: { type: "string" } } });
  if (positionals[0] !== "loc" || positionals.length !== 1) throw new InputError("usage: cli.ts loc [--changed-from <sha>] [--json] [--write-baseline] [--root <dir>] [--baseline <file>]");
  const root = git(o.root ?? process.cwd(), ["rev-parse", "--show-toplevel"]).trim();
  // git diff names paths from the top level; a subfolder root would make every changed file look deleted
  if (o.root && realpathSync(o.root) !== realpathSync(root)) throw new InputError(`--root must be the repository's top level (${root}), not a subfolder`);
  // a baseline built from changed files only would drop every other file's entries
  if (o["write-baseline"] && o["changed-from"]) throw new InputError("--write-baseline checks the whole tree; drop --changed-from");
  const listed = listFiles(root, o["changed-from"]);
  // a file deleted from the working tree but still in the index is skipped, not a crash; a baseline written without
  // it would silently drop its entries, so --write-baseline refuses
  const missing = listed.filter((f) => !existsSync(path.join(root, f)));
  if (o["write-baseline"] && missing.length) throw new InputError(`files in the index but not in the working tree: ${missing.join(", ")}`);
  const files = listed.filter((f) => !missing.includes(f));
  // the full set for waiver checks leaves out deleted files too, so both modes judge a waiver the same way
  const known = o["changed-from"] ? listFiles(root).filter((f) => existsSync(path.join(root, f))) : files;
  const baseFile = o.baseline ? path.resolve(o.baseline) : path.join(root, "tools/checks/baseline/loc.json");
  const waivers = readWaivers(path.join(root, "tools/checks/waivers.yaml"));
  const { report, unwaived } = await runChecks(locChecker, files, known, root, o["write-baseline"] ? new Set() : readBaseline(baseFile, "loc"), waivers);
  // a waived finding stays out of the baseline, so the waiver's expiry still ends it
  if (o["write-baseline"]) {
    // waiver problems and unparsable files must be fixed, never baselined
    const stop = report.findings.filter((f) => f.rule === "PARSE-ERROR" || f.rule.startsWith("WAIVER-"));
    for (const f of stop) console.log(`${f.rule} ${f.file}:${f.line} ${f.message}`);
    return stop.length ? 1 : writeBaseline(baseFile, unwaived.map((f) => f.fingerprint));
  }
  if (o.json) console.log(JSON.stringify(report, null, 1));
  else for (const f of report.findings) console.log(`${f.rule} ${f.file}:${f.line} ${f.message}`);
  if (!o.json) console.error(`loc: ${files.length} files, ${report.findings.length} new findings`);
  return report.ok ? 0 : 1;
}

function writeBaseline(file: string, fps: string[]): number {
  writeFileSync(file, JSON.stringify({ schema: 1, checker: "loc", fingerprints: [...new Set(fps)].sort() }, null, 1) + "\n");
  console.error(`wrote ${file} (${new Set(fps).size} fingerprints)`);
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (e) {
  console.error(e instanceof InputError ? e.message : e);
  process.exitCode = e instanceof InputError || (e as { code?: string }).code?.startsWith("ERR_PARSE_ARGS") ? 2 : 70;
}
