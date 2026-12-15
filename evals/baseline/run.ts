// Baseline runner (W0-15, DS-05 5.6). Phase 0 runs it by hand; DS-17's eval manager (W1-19) replaces it.
//   node evals/baseline/run.ts --variant no_harness|rules [--task <id>]... [--runs <n>] [--out <dir>]
// Each run: copy the fixture, start one claude -p session in the session box, then run the task's checks in the
// no-network check box. Results go to evals/baseline/results/<date>-<variant>.json (FW_EVAL_RESULTS: another folder,
// for tests); records stay in --out.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { judgeRun, score, type RunRecord, type Variant } from "./score.ts";
import { checkArgs, filesWithSecret, hasSecret, mergeUsage, removeRun, rulesSection, sessionArgs, sessionEnv, shouldStop, usageOf, type Usage } from "./session.ts";
import { readTask, type EvalTask } from "./task.ts";

const HERE = import.meta.dirname, ROOT = path.resolve(HERE, "../..");
const SESSION_MS = 10 * 60_000, CHECK_MS = 60_000, OUTPUT_MAX = 2048;

function die(msg: string): never {
  console.error(`run: ${msg}`);
  process.exit(2);
}

/** Runs bwrap with exactly env; stdout goes to a file when given. Kills the box at the time limit. */
function box(args: string[], env: Record<string, string>, ms: number, stdoutFile?: string): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const p = spawn("/usr/bin/bwrap", args, { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    const t = setTimeout(() => p.kill("SIGKILL"), ms);
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { out += d; });
    p.on("close", (code) => {
      clearTimeout(t);
      if (stdoutFile) writeFileSync(stdoutFile, out);
      resolve({ code, out });
    });
  });
}

function readToken(): string {
  const file = process.env.FW_EVAL_TOKEN_FILE ?? path.join(os.homedir(), ".config/fw/eval-oauth-token");
  let st;
  try { st = statSync(file); } catch { return die(`no token file ${file} (claude setup-token, see W0-15 design)`); }
  if ((st.mode & 0o777) !== 0o600) die(`${file} must have mode 600`);
  const t = readFileSync(file, "utf8").trim();
  return t || die(`${file} is empty`);
}

function loadTasks(only: string[]): EvalTask[] {
  const tasks = readdirSync(path.join(HERE, "tasks")).filter((f) => f.endsWith(".yaml")).sort().map((f) => {
    const r = readTask(readFileSync(path.join(HERE, "tasks", f), "utf8"));
    return r.ok ? r.value : die(`tasks/${f}: ${r.message}`);
  });
  const unknown = only.filter((id) => !tasks.some((t) => t.id === id));
  if (unknown.length) die(`unknown task: ${unknown.join(", ")}`);
  return only.length ? tasks.filter((t) => only.includes(t.id)) : tasks;
}

function prepare(dir: string): { work: string; cfg: string } {
  const work = path.join(dir, "work"), cfg = path.join(dir, "cfg");
  mkdirSync(cfg, { recursive: true });
  cpSync(path.join(HERE, "fixture"), work, { recursive: true });
  const git = (...a: string[]) => spawnSync("git", ["-C", work, "-c", "user.name=eval", "-c", "user.email=eval@invalid", ...a]);
  git("init", "-q"); git("add", "-A"); git("commit", "-qm", "fixture");
  return { work, cfg };
}

interface Ctx { variant: Variant; claude: string; node: string; agentsMd: string; out: string; token: string }

/** One session and its checks, or the reason to stop when the session's record shows the token. */
async function runOne(c: Ctx, t: EvalTask, n: number): Promise<{ record: RunRecord & Record<string, unknown>; usage: Usage } | string> {
  const dir = path.join(c.out, c.variant, t.id, String(n)), stream = path.join(dir, "stream.jsonl");
  const { work, cfg } = prepare(dir);
  const t0 = Date.now();
  const s = await box(sessionArgs({ claude: c.claude, node: c.node, agentsMd: c.agentsMd, work, cfg, prompt: t.input.prompt }),
    sessionEnv(c.token), SESSION_MS, stream);
  const secs = Math.round((Date.now() - t0) / 1000);
  // the session can read its own environment: a run folder holding the token (record, work or config files) is
  // deleted before any check reads it, and the set stops with the earlier runs kept
  const leaked = filesWithSecret(dir, c.token).map((f) => path.relative(dir, f) || ".");
  if (leaked.length) {
    const left = removeRun(dir);
    return `${t.id} #${n} left the token in ${leaked.join(", ")}; ${left.length ? `could not delete: ${left.join(", ")}` : "its folder was deleted"}`;
  }
  const usage = usageOf(s.out); // from memory: the record file is not read back
  let checkExit: number | null = 0, output = "";
  for (const ch of t.checks) {
    const r = await box(checkArgs({ node: c.node, evalDir: HERE, work, stream, cmd: ch.cmd }), {}, CHECK_MS);
    output += r.out;
    if (r.code !== 0) { checkExit = r.code; break; }
  }
  const v = judgeRun(usage.error, checkExit, usage.tokens, t.budget_tokens);
  return { usage, record: { task: t.id, variant: c.variant, run_no: n, ...v, tokens: usage.tokens, turns: usage.turns, secs,
    session_exit: s.code, check_exit: checkExit, check_output: output.slice(0, OUTPUT_MAX) } };
}

/** Command line to the run context; exits 2 on bad input. */
function setup(): { ctx: Ctx; tasks: EvalTask[]; runs?: number; version: string } {
  const { values: a } = parseArgs({ options: { variant: { type: "string" }, task: { type: "string", multiple: true },
    runs: { type: "string" }, out: { type: "string" } } });
  if (a.variant !== "no_harness" && a.variant !== "rules") die("--variant must be no_harness or rules");
  const runs = a.runs === undefined ? undefined : Number(a.runs);
  if (runs !== undefined && !(Number.isInteger(runs) && runs > 0)) die("--runs must be a positive integer");
  const tasks = loadTasks(a.task ?? []);
  const token = readToken();
  const claude = realpathSync(process.env.FW_EVAL_CLAUDE ?? path.join(os.homedir(), ".local/share/claude/versions/2.1.332"));
  const version = spawnSync(claude, ["--version"], { encoding: "utf8" }).stdout.trim();
  const out = a.out ? path.resolve(a.out) : mkdtempSync(path.join(os.tmpdir(), "fw-eval-"));
  const agentsMd = path.join(out, `AGENTS.${a.variant}.md`);
  mkdirSync(out, { recursive: true });
  writeFileSync(agentsMd, a.variant === "rules" ? rulesSection(readFileSync(path.join(ROOT, "AGENTS.md"), "utf8")) : "");
  return { ctx: { variant: a.variant, claude, node: realpathSync(process.execPath), agentsMd, out, token }, tasks, runs, version };
}

/** The results file; refused when it would hold the token (§15.2 rule 6). */
function writeResult(file: string, ctx: Ctx, meta: { claude_version: string; model?: string; started: string; stop?: string },
  records: RunRecord[], planned: Record<string, number>) {
  const { stop, ...m } = meta;
  const result = { schema: 1, variant: ctx.variant, ...m, finished: new Date().toISOString(), incomplete: !!stop,
    ...(stop ? { stop_reason: stop } : {}), records_dir: ctx.out, runs: records, score: score(records, planned) };
  const text = JSON.stringify(result, null, 2) + "\n";
  if (hasSecret(text, ctx.token)) die("the result contains the token; nothing written");
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  console.log(`${file}: set ${result.score.set}${stop ? ` (stopped: ${stop})` : ""}`);
}

async function main() {
  const { ctx, tasks, runs, version } = setup();
  const started = new Date(), file = path.join(process.env.FW_EVAL_RESULTS ?? path.join(HERE, "results"), `${started.toLocaleDateString("sv-SE")}-${ctx.variant}.json`);
  if (existsSync(file)) die(`${path.relative(ROOT, file)} exists; move it first`);
  const records: (RunRecord & Record<string, unknown>)[] = [];
  let last: Usage | undefined, stop: string | undefined, model: string | undefined;
  const most = Math.max(...tasks.map((t) => runs ?? t.runs));
  // run number first, so a stop leaves every task with the same number of runs
  for (let n = 1; n <= most && !stop; n++) {
    for (const t of tasks.filter((t) => n <= (runs ?? t.runs))) {
      if (last && shouldStop(last)) { stop = `usage at ${last.fiveHour} (5h) / ${last.sevenDay} (7d)`; break; }
      const r = await runOne(ctx, t, n);
      if (typeof r === "string") { stop = r; break; }
      const { record: v, usage } = r;
      [last, model] = [mergeUsage(last, usage), model ?? usage.model];
      records.push(v);
      console.log(`${ctx.variant} ${t.id} #${n}: ${v.passed ? "pass" : `fail (${v.reason})`} ${v.secs}s`);
    }
  }
  writeResult(file, ctx, { claude_version: version, model, started: started.toISOString(), stop }, records,
    Object.fromEntries(tasks.map((t) => [t.id, runs ?? t.runs])));
}

if (import.meta.main) await main();
