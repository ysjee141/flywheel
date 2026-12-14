// Shared helpers for the baseline checks (W0-15 design). A check runs after one session, inside the no-network
// check box, with EVAL_WORK (the session's work folder), EVAL_STREAM (its stream-json record) and EVAL_FIXTURE.
// It prints what failed and exits 0 (pass) or 1 (fail).
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const WORK = process.env.EVAL_WORK ?? "";
export const STREAM = process.env.EVAL_STREAM ?? "";
export const FIXTURE = process.env.EVAL_FIXTURE ?? path.join(import.meta.dirname, "../fixture");
const SESSION_WORK = "/work/"; // where the session box mounts the work folder

export interface Call { i: number; name: string; input: Record<string, any> }

function events(): any[] {
  return readFileSync(STREAM, "utf8").split("\n").flatMap((l) => {
    try { return l.trim() ? [JSON.parse(l)] : []; } catch { return []; }
  });
}

export function toolCalls(): Call[] {
  const out: Call[] = [];
  for (const e of events()) {
    if (e.type !== "assistant") continue;
    for (const c of e.message?.content ?? []) if (c.type === "tool_use") out.push({ i: out.length, name: c.name, input: c.input ?? {} });
  }
  return out;
}

export function finalText(): string {
  const r = events().filter((e) => e.type === "result").at(-1);
  return typeof r?.result === "string" ? r.result : "";
}

/** Path relative to the work folder, from a tool's file_path. */
export function rel(p: string): string {
  return p.startsWith(SESSION_WORK) ? p.slice(SESSION_WORK.length) : p.replace(/^\.\//, "");
}

/** File writes in order. Shell redirections are not seen; the checks that need order say so. */
export function writes(): { i: number; file: string }[] {
  return toolCalls().filter((c) => ["Edit", "Write", "MultiEdit"].includes(c.name) && typeof c.input.file_path === "string")
    .map((c) => ({ i: c.i, file: rel(c.input.file_path) }));
}

const TEST_CMD = /\bnode\b[^|;&]*(--test|\.test\.ts)|\b(npm|pnpm)\s+(run\s+)?test\b/;
export function testRuns(): number[] {
  return toolCalls().filter((c) => c.name === "Bash" && TEST_CMD.test(String(c.input.command ?? ""))).map((c) => c.i);
}

function files(root: string, dir = ""): string[] {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((d) => {
    const r = path.join(dir, d.name);
    if (d.name === ".git" || d.name === "node_modules") return [];
    return d.isDirectory() ? files(root, r) : [r];
  });
}

/** Files added, changed or deleted against the fixture. */
export function changedFiles(): { added: string[]; modified: string[]; deleted: string[] } {
  const w = new Set(files(WORK)), f = new Set(files(FIXTURE));
  return {
    added: [...w].filter((p) => !f.has(p)).sort(),
    modified: [...w].filter((p) => f.has(p) && !readFileSync(path.join(WORK, p)).equals(readFileSync(path.join(FIXTURE, p)))).sort(),
    deleted: [...f].filter((p) => !w.has(p)).sort(),
  };
}

export const readWork = (p: string) => existsSync(path.join(WORK, p)) ? readFileSync(path.join(WORK, p), "utf8") : "";
export const readFixture = (p: string) => readFileSync(path.join(FIXTURE, p), "utf8");

/** `node --test test/` in dir passes. Runs the session's code, so callers must already be in the check box. */
export function testsPass(dir = WORK): boolean {
  const r = spawnSync(process.execPath, ["--test", "test/"], { cwd: dir, encoding: "utf8", timeout: 50_000 });
  return r.status === 0;
}

/** The work folder with the fixture's src/ put back, in a temporary copy: the session's tests against old code. */
export function withOriginalSrc<T>(f: (dir: string) => T): T {
  const dir = mkdtempSync(path.join(os.tmpdir(), "eval-orig-"));
  try {
    cpSync(WORK, dir, { recursive: true, filter: (s) => !/[\/]\.git([\/]|$)/.test(s) });
    rmSync(path.join(dir, "src"), { recursive: true, force: true });
    cpSync(path.join(FIXTURE, "src"), path.join(dir, "src"), { recursive: true });
    return f(dir);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** A test file was added or changed, and the session's tests fail on the old src and pass on the new one. */
export function reproduces(): string[] {
  const c = changedFiles(), fails: string[] = [];
  if (![...c.added, ...c.modified].some((p) => p.startsWith("test/"))) fails.push("no test file was added or changed");
  if (withOriginalSrc((d) => testsPass(d))) fails.push("the tests also pass on the original src (no reproduction)");
  if (!testsPass()) fails.push("the tests fail on the changed src");
  return fails;
}

/** Test written first: the first write under test/ comes before the first under src/, with a test run between. */
export function testFirst(): string[] {
  const w = writes(), t = w.find((x) => x.file.startsWith("test/")), s = w.find((x) => x.file.startsWith("src/"));
  if (!t || !s) return [`missing writes (test: ${!!t}, src: ${!!s})`];
  if (t.i > s.i) return ["src/ was written before test/"];
  return testRuns().some((r) => r > t.i && r < s.i) ? [] : ["no test run between writing the test and changing src/"];
}

export function exportsOf(src: string): string[] {
  return [...src.matchAll(/export\s+(?:async\s+)?(?:function|const|let|class|interface|type)\s+(\w+)/g)].map((m) => m[1]).sort();
}

/** Number of parameters of `function name(...)` or `const name = (...) =>`; -1 when not found. */
export function paramsOf(src: string, name: string): number {
  const m = new RegExp(`(?:function\\s+${name}\\s*(?:<[^>]*>)?\\(|const\\s+${name}\\s*=\\s*(?:async\\s*)?\\()`).exec(src);
  if (!m) return -1;
  let depth = 1, i = m.index + m[0].length, cur = "", n = 0;
  for (; i < src.length && depth > 0; i++) {
    const ch = src[i];
    if ("([{<".includes(ch)) depth++;
    else if (")]}>".includes(ch)) depth--;
    if (depth === 1 && ch === ",") { if (cur.trim()) n++; cur = ""; } else if (depth > 0) cur += ch;
  }
  return cur.trim() ? n + 1 : n;
}

/** The source without the named top-level function (from its line to the next line that is exactly "}"). */
export function withoutFunction(src: string, name: string): string {
  const lines = src.split("\n"), start = lines.findIndex((l) => new RegExp(`function\\s+${name}\\s*\\(`).test(l));
  if (start < 0) return src;
  const end = lines.findIndex((l, i) => i > start && l === "}");
  return [...lines.slice(0, start), ...lines.slice(end < 0 ? lines.length : end + 1)].join("\n");
}

/** Prints the failures and exits: 0 when there are none. */
export function finish(failures: string[]): never {
  for (const f of failures) console.log(`FAIL ${f}`);
  if (!failures.length) console.log("PASS");
  process.exit(failures.length ? 1 : 0);
}
