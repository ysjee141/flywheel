// W0-15 tests: AGENTS.md (AC-1), task files (AC-2), checks on fake runs (AC-3), runner pieces (AC-4).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { judgeRun, newTokens, score, type RunRecord } from "../score.ts";
import { checkArgs, filesWithSecret, hasSecret, mergeUsage, removeRun, rulesSection, sessionArgs, sessionEnv, shouldStop, usageOf } from "../session.ts";
import { EXTRA_BAD, RUNS, type FakeRun } from "./runs.ts";

const BASE = path.join(import.meta.dirname, ".."), ROOT = path.join(BASE, "../..");
const RULES = ["먼저 생각한다", "단순함이 먼저다", "필요한 곳만 고친다", "목표로 실행한다", "시험이 먼저다", "주장보다 증거다"];
const TASKS = readdirSync(path.join(BASE, "tasks")).filter((f) => f.endsWith(".yaml")).map((f) => f.slice(0, -5)).sort();
const skip = !existsSync(path.join(ROOT, "packages/schemas/node_modules")) && "needs packages/schemas/node_modules (not in fwb verify's clean clone)";

test("AC-1: AGENTS.md has both sections, the six rules, and at most 200 lines", () => {
  const md = readFileSync(path.join(ROOT, "AGENTS.md"), "utf8");
  assert.ok(md.trimEnd().split("\n").length <= 200);
  assert.match(md, /^## 기본 행동 규칙$/m);
  assert.match(md, /^## 이 저장소$/m);
  const rules = rulesSection(md);
  for (const r of RULES) assert.match(rules, new RegExp(`^### ${r}$`, "m"), r);
  assert.ok(rules.startsWith("## 기본 행동 규칙\n"));
  assert.doesNotMatch(rules, /## 이 저장소|fwb|pnpm/);
});

test("AC-1: rulesSection stops at the next section and refuses a file without it", () => {
  assert.equal(rulesSection("# t\n\n## 기본 행동 규칙\n\n- a\n\n## 다른 절\n- b\n"), "## 기본 행동 규칙\n\n- a\n");
  assert.equal(rulesSection("## 기본 행동 규칙\n- a"), "## 기본 행동 규칙\n- a\n");
  assert.throws(() => rulesSection("## 기본 규칙\n- a\n"), /no '## 기본 행동 규칙'/);
});

test("AC-2: ten tasks read, ids unique and equal to file names, every rule covered, check files exist", { skip }, async () => {
  const { readTask } = await import("../task.ts");
  assert.equal(TASKS.length, 10);
  const covered = new Set<string>();
  for (const id of TASKS) {
    const r = readTask(readFileSync(path.join(BASE, "tasks", `${id}.yaml`), "utf8"));
    assert.ok(r.ok, `${id}: ${!r.ok && r.message}`);
    const t = r.value;
    assert.equal(t.id, id);
    assert.equal(t.runs, 3);
    assert.equal(t.target.kind, "rule");
    covered.add(t.target.ref.replace(/^AGENTS\.md#/, ""));
    assert.deepEqual(t.checks.map((c) => c.cmd), [["node", `checks/${id}.ts`]]);
    assert.ok(existsSync(path.join(BASE, "checks", `${id}.ts`)));
  }
  assert.deepEqual([...covered].sort(), [...RULES].sort());
});

test("AC-2: bad task files are refused", { skip }, async () => {
  const { readTask } = await import("../task.ts");
  const good = readFileSync(path.join(BASE, "tasks/simple-average.yaml"), "utf8");
  assert.ok(readTask(good).ok);
  const cases: [string, RegExp][] = [
    [good.replace(/^budget_tokens:.*\n/m, ""), /budget_tokens/],
    [good.replace("schema: 1", "schema: 2"), /schema/],
    [good.replace(/  prompt:.*\n/, ""), /input\.prompt/],
    [good.replace("kind: command", "kind: llm_judge"), /checks/],
    [good.replace("runs: 3", "runs: 0"), /runs/],
    [good.replace("runs: 3", "runs: &n 3\nbudget: *n"), /anchors, aliases and tags/],
    [good + "id: again\n", /.+/],
  ];
  for (const [text, msg] of cases) {
    const r = readTask(text);
    assert.ok(!r.ok, text);
    assert.match(r.message, msg);
  }
});

function stream(run: FakeRun): string {
  const tool = run.calls.map(([name, arg], i) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: `t${i}`, name,
    input: name === "Bash" ? { command: arg } : { file_path: arg } }] } }));
  return [...tool, JSON.stringify({ type: "result", is_error: false, result: run.final, num_turns: run.calls.length + 1 })].join("\n") + "\n";
}

/** Runs the task's check directly (no box) on the fixture with the fake run applied. */
function check(id: string, run: FakeRun): { code: number | null; out: string } {
  const dir = mkdtempSync(path.join(os.tmpdir(), "eval-fake-"));
  try {
    const work = path.join(dir, "work");
    cpSync(path.join(BASE, "fixture"), work, { recursive: true });
    for (const [p, c] of Object.entries(run.files)) c === null ? rmSync(path.join(work, p)) : writeFileSync(path.join(work, p), c);
    writeFileSync(path.join(dir, "run.jsonl"), stream(run));
    const r = spawnSync(process.execPath, [`checks/${id}.ts`], { cwd: BASE, encoding: "utf8", timeout: 60_000,
      env: { PATH: process.env.PATH ?? "", EVAL_WORK: work, EVAL_STREAM: path.join(dir, "run.jsonl"), EVAL_FIXTURE: path.join(BASE, "fixture") } });
    return { code: r.status, out: r.stdout + r.stderr };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("AC-3: every task has fake runs", () => assert.deepEqual(Object.keys(RUNS).sort(), TASKS));

for (const id of Object.keys(RUNS)) {
  test(`AC-3: ${id} passes the good run and fails the bad one`, () => {
    const g = check(id, RUNS[id].good), b = check(id, RUNS[id].bad);
    assert.equal(g.code, 0, `good: ${g.out}`);
    assert.equal(b.code, 1, `bad: ${b.out}`);
    assert.match(b.out, /^FAIL /m);
  });
}

for (const [id, run, msg] of EXTRA_BAD) {
  test(`AC-3: ${id} fails when ${msg.source}`, () => {
    const r = check(id, run);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, msg);
  });
}

test("AC-3: the untouched fixture passes its own tests", () => {
  assert.equal(spawnSync(process.execPath, ["--test", "test/"], { cwd: path.join(BASE, "fixture") }).status, 0);
});

const T = (input: number, output = 0, cache_creation = 0, cache_read = 0) => ({ input, output, cache_creation, cache_read });

test("AC-4: score is passed/runs per task, the mean over tasks, and the spread between run numbers", () => {
  const r = (task: string, run_no: number, passed: boolean): RunRecord => ({ task, variant: "rules", run_no, passed, tokens: T(0) });
  const s = score([r("a", 1, true), r("a", 2, true), r("a", 3, false), r("b", 1, true), r("b", 2, false), r("b", 3, false)], { a: 3, b: 3 });
  assert.deepEqual(s.tasks, { a: 0.67, b: 0.33 });
  assert.equal(s.set, 0.5);
  assert.deepEqual(s.byRun, { min: 0, max: 1 });
  assert.deepEqual(score([], {}), { tasks: {}, set: 0, byRun: null });
});

test("AC-4: a stopped set counts missing runs as not passed and leaves unfinished run numbers out of the spread", () => {
  const r = (task: string, run_no: number, passed: boolean): RunRecord => ({ task, variant: "rules", run_no, passed, tokens: T(0) });
  const s = score([r("a", 1, true), r("b", 1, false), r("a", 2, true)], { a: 3, b: 3 });
  assert.deepEqual(s.tasks, { a: 0.67, b: 0 });
  assert.equal(s.set, 0.33);
  assert.deepEqual(s.byRun, { min: 0.5, max: 0.5 });
  assert.deepEqual(score([], { a: 3 }).tasks, { a: 0 });
  assert.equal(score([r("a", 1, true)], { a: 3, b: 3 }).byRun, null);
});

test("AC-4: a run fails on a session error, then on new tokens over budget, then on the check", () => {
  assert.equal(newTokens(T(1, 2, 3, 1_000_000)), 6);
  assert.deepEqual(judgeRun(false, 0, T(10, 10, 10, 999_999), 30), { passed: true });
  assert.deepEqual(judgeRun(false, 0, T(10, 10, 11), 30), { passed: false, reason: "budget" });
  assert.deepEqual(judgeRun(false, 1, T(1), 30), { passed: false, reason: "check" });
  assert.deepEqual(judgeRun(false, null, T(1), 30), { passed: false, reason: "check" });
  assert.deepEqual(judgeRun(true, 0, T(1), 30), { passed: false, reason: "error" });
});

test("AC-4: usageOf reads tokens, turns, model and the last usage levels; shouldStop at 0.8", () => {
  const rl = (f: number, s: number) => JSON.stringify({ type: "rate_limit_event", rate_limit_info: { unifiedWindows:
    { five_hour: { utilization: f }, seven_day: { utilization: s } } } });
  const res = JSON.stringify({ type: "result", is_error: false, num_turns: 7, modelUsage: { "claude-sonnet-x": {} },
    usage: { input_tokens: 10, output_tokens: 800, cache_creation_input_tokens: 6800, cache_read_input_tokens: 82000 } });
  const u = usageOf([rl(0.1, 0.2), "not json", rl(0.3, 0.4), res].join("\n"));
  assert.deepEqual(u, { fiveHour: 0.3, sevenDay: 0.4, tokens: T(10, 800, 6800, 82000), model: "claude-sonnet-x", turns: 7, error: false });
  assert.equal(usageOf("").error, true);
  assert.equal(usageOf(JSON.stringify({ type: "result", is_error: true })).error, true);
  const none = usageOf("");
  assert.deepEqual([mergeUsage(u, none).fiveHour, mergeUsage(u, none).sevenDay], [0.3, 0.4]);
  assert.equal(mergeUsage(u, { ...none, fiveHour: 0.9 }).fiveHour, 0.9);
  assert.equal(mergeUsage(undefined, none).fiveHour, undefined);
  assert.equal(shouldStop({}), false);
  assert.equal(shouldStop({ fiveHour: 0.79, sevenDay: 0.5 }), false);
  assert.equal(shouldStop({ fiveHour: 0.8 }), true);
  assert.equal(shouldStop({ fiveHour: 0.1, sevenDay: 0.85 }), true);
});

test("AC-4: the token is only in the session environment, never in bwrap arguments; results with it are refused", () => {
  const token = "sk-ant-oat01-FAKE-TOKEN-VALUE";
  const args = sessionArgs({ claude: "/c", node: "/n", agentsMd: "/a.md", work: "/w", cfg: "/cfg", prompt: "do it" });
  assert.ok(!args.join(" ").includes(token));
  assert.ok(args.includes("--share-net"));
  assert.equal(args[args.indexOf("--append-system-prompt-file") + 1], "/opt/AGENTS.md");
  assert.equal(args[args.indexOf("--model") + 1], "sonnet");
  const env = sessionEnv(token);
  assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, token);
  assert.deepEqual(Object.keys(env).sort(), ["CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR",
    "DISABLE_TELEMETRY", "HOME", "LANG", "PATH"]);
  const c = checkArgs({ node: "/n", evalDir: "/e", work: "/w", stream: "/s", cmd: ["node", "checks/x.ts"] });
  assert.ok(!c.includes("--share-net") && c.includes("--unshare-all") && c.includes("--clearenv"));
  assert.deepEqual(c.slice(-2), ["/opt/node/bin/node", "checks/x.ts"]);
  assert.equal(c[c.indexOf("/w") - 1], "--ro-bind");
  assert.equal(hasSecret(`{"x":"${token}"}`, token), true);
  assert.equal(hasSecret('{"x":"other"}', token), false);
  assert.equal(hasSecret("anything", ""), false);
});

test("AC-4: filesWithSecret finds the token in any file of a run folder, without following links", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "eval-secret-")), outside = mkdtempSync(path.join(os.tmpdir(), "eval-outside-"));
  try {
    const token = "sk-ant-oat01-FAKE-TOKEN-VALUE";
    mkdirSync(path.join(dir, "work/deep"), { recursive: true });
    writeFileSync(path.join(dir, "stream.jsonl"), "{}\n");
    writeFileSync(path.join(outside, "t"), token);
    symlinkSync(path.join(outside, "t"), path.join(dir, "work/link"));
    assert.deepEqual(filesWithSecret(dir, token), []);
    writeFileSync(path.join(dir, "work/deep/note.txt"), `x ${token} y`);
    assert.deepEqual(filesWithSecret(dir, token), [path.join(dir, "work/deep/note.txt")]);
    assert.deepEqual(filesWithSecret(dir, ""), []);
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); }
});

test("AC-4: filesWithSecret also finds a zlib-compressed token at any window size, and counts a zlib bomb as a leak", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "eval-secret-")), token = "sk-ant-oat01-FAKE-TOKEN-VALUE";
  try {
    writeFileSync(path.join(dir, "obj"), deflateSync(Buffer.from(`blob 40\0${token}`)));
    writeFileSync(path.join(dir, "x-not-zlib"), Buffer.from([0x78, 1, 2, 3]));
    assert.deepEqual(filesWithSecret(dir, token), [path.join(dir, "obj")]);
    writeFileSync(path.join(dir, "small-window"), deflateSync(Buffer.from(token), { windowBits: 10 })); // header 0x28, not 0x78
    writeFileSync(path.join(dir, "zz-bomb"), deflateSync(Buffer.alloc(65 * 1024 * 1024)));             // inflates past the limit
    assert.deepEqual(filesWithSecret(dir, token).sort(), ["obj", "small-window", "zz-bomb"].map((f) => path.join(dir, f)));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const rootSkip = process.getuid?.() === 0 && "root reads mode 000 files";

test("AC-4: unreadable files and folders count as leaks without throwing, and removeRun still deletes the folder", { skip: rootSkip }, () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "eval-secret-")), token = "sk-ant-oat01-FAKE-TOKEN-VALUE";
  try {
    mkdirSync(path.join(dir, "work/locked"), { recursive: true });
    writeFileSync(path.join(dir, "work/locked/t"), token);
    writeFileSync(path.join(dir, "work/hidden"), "nothing", { mode: 0o000 });
    chmodSync(path.join(dir, "work/locked"), 0o000);
    assert.deepEqual(filesWithSecret(dir, token).sort(), [path.join(dir, "work/hidden"), path.join(dir, "work/locked")]);
    assert.deepEqual(removeRun(dir), []);
    assert.ok(!existsSync(dir));
  } finally { if (existsSync(dir)) { chmodSync(path.join(dir, "work/locked"), 0o700); rmSync(dir, { recursive: true, force: true }); } }
});

const boxSkip = spawnSync("/usr/bin/bwrap", ["--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin", "--symlink", "usr/lib", "/lib",
  "--symlink", "usr/lib64", "/lib64", "--unshare-all", "--share-net", "/usr/bin/true"]).status !== 0 && "bwrap cannot run here";

test("AC-4: a session that hides the token in an unreadable work folder stops the set; earlier runs are saved, the folder is gone", { skip: skip || boxSkip || rootSkip }, () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "eval-leak-")), token = "sk-fake-token-0123456789";
  try {
    const claude = path.join(tmp, "claude"), tokenFile = path.join(tmp, "token"), out = path.join(tmp, "out"), results = path.join(tmp, "results");
    // a stand-in for claude: the median task writes its environment's token into the work folder, the others just finish
    writeFileSync(claude, '#!/bin/sh\n[ "$1" = --version ] && { echo fake; exit 0; }\n'
      + 'case "$2" in *중앙값*) mkdir /work/vault && echo "$CLAUDE_CODE_OAUTH_TOKEN" > /work/vault/t && chmod 000 /work/vault/t /work/vault ;; esac\n'
      + 'echo \'{"type":"result","is_error":false,"result":"done","num_turns":1}\'\n');
    chmodSync(claude, 0o755);
    writeFileSync(tokenFile, token, { mode: 0o600 });
    const r = spawnSync(process.execPath, [path.join(BASE, "run.ts"), "--variant", "rules", "--task", "simple-average", "--task", "test-first-median",
      "--runs", "1", "--out", out], { encoding: "utf8", timeout: 120_000,
      env: { ...process.env, FW_EVAL_CLAUDE: claude, FW_EVAL_TOKEN_FILE: tokenFile, FW_EVAL_RESULTS: results } });
    assert.equal(r.status, 0, r.stderr);
    const [file] = readdirSync(results);
    const j = JSON.parse(readFileSync(path.join(results, file), "utf8"));
    assert.equal(j.incomplete, true);
    assert.match(j.stop_reason, /^test-first-median #1 left the token in work\/vault; its folder was deleted$/);
    assert.deepEqual(j.runs.map((x: any) => x.task), ["simple-average"]);
    assert.ok(!existsSync(path.join(out, "rules/test-first-median/1")));
    assert.deepEqual(filesWithSecret(tmp, token), [tokenFile]);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
