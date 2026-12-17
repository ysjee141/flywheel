// fw-agent-launch (DS-01 5.1, 5.2, 7.2). Runs as fw-agent through one sudo rule and starts Claude Code
// for one task. Single file, node: modules only. Checks fail closed with the DS-01 7.2 exit codes.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, chownSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const FW_LIB = "/usr/local/lib/fw";
export const FW_RUN = "/run/fw";
export const AGENT_HOME = "/var/lib/fw-agent";
export const FREEZE_FILE = "/var/lib/fw/freeze";
export const MIRROR_DIR = "/var/lib/fw/mirrors";
export const PATH_DIRS = [`${FW_LIB}/toolchain/bin`, "/usr/bin", "/bin"];
export const TOKEN_FILE = `${AGENT_HOME}/.config/fw/oauth-token`;
const ID_RE = /^tsk_[0-9a-z]{26}$/;
const MAX_WALL = 3600, MAX_PROCS = 1024;

export class LaunchError extends Error {
  code: number;
  constructor(code: number, message: string) { super(message); this.code = code; }
}
const fail = (code: number, message: string): never => { throw new LaunchError(code, message); };

export interface Launch {
  schema: 1; task_id: string; repo: string; base_branch: string; base_sha: string;
  step_seq: number; start_ref: string; start_sha: string; claude_version: string; model_id: string;
  max_turns: number; wall_seconds: number; policy_hash: string; settings: Record<string, any>;
  prompt_file: string; agents_md_file: string; limits?: { memory_mib?: number; processes?: number };
}

/** Exactly one task ID. Modes (--stop, --export, ...) belong to DS-12 and are refused for now. */
export function checkArgs(argv: string[]): string {
  if (argv.length !== 1) fail(2, "usage: fw-agent-launch <task-id>");
  if (argv[0].startsWith("--")) fail(2, `mode ${argv[0]} is not supported yet (DS-12)`);
  if (!ID_RE.test(argv[0])) fail(2, `bad task id: ${argv[0]}`);
  return argv[0];
}

const FIELDS: Record<string, (v: any) => boolean> = {
  schema: (v) => v === 1,
  task_id: (v) => typeof v === "string" && ID_RE.test(v),
  repo: (v) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(v),
  base_branch: (v) => isRef(v), start_ref: (v) => isRef(v),
  base_sha: (v) => isSha(v), start_sha: (v) => isSha(v),
  step_seq: (v) => isInt(v, 0, 1e6),
  claude_version: (v) => typeof v === "string" && /^\d+\.\d+\.\d+$/.test(v),
  model_id: (v) => typeof v === "string" && /^[a-z0-9][a-z0-9.\-[\]]{0,99}$/.test(v),
  max_turns: (v) => isInt(v, 1, 1000), wall_seconds: (v) => isInt(v, 1, MAX_WALL),
  policy_hash: (v) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v),
  settings: (v) => isObj(v),
  prompt_file: (v) => isName(v), agents_md_file: (v) => isName(v),
  limits: (v) => isObj(v) && Object.keys(v).every((k) => ["memory_mib", "processes"].includes(k))
    && (v.memory_mib === undefined || isInt(v.memory_mib, 64, 1 << 20))
    && (v.processes === undefined || isInt(v.processes, 16, MAX_PROCS)),
};
const OPTIONAL = new Set(["limits"]);
const isObj = (v: any) => typeof v === "object" && v !== null && !Array.isArray(v);
const isInt = (v: any, lo: number, hi: number) => Number.isInteger(v) && v >= lo && v <= hi;
const isSha = (v: any) => typeof v === "string" && /^[0-9a-f]{40}$/.test(v);
const isRef = (v: any) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(v) && !v.includes("..");
const isName = (v: any) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(v);

/** launch.json schema (DS-01 7.3). Returns problems; empty means valid. */
export function launchProblems(v: any, id: string): string[] {
  if (!isObj(v)) return ["launch.json is not an object"];
  const p = Object.keys(v).filter((k) => !(k in FIELDS)).map((k) => `unknown field: ${k}`);
  for (const [k, ok] of Object.entries(FIELDS)) {
    if (v[k] === undefined) { if (!OPTIONAL.has(k)) p.push(`missing field: ${k}`); }
    else if (!ok(v[k])) p.push(`bad field: ${k}`);
  }
  if (v.task_id !== id) p.push("task_id does not match the argument");
  return p;
}

const TOP_KEYS = ["permissions", "sandbox", "hooks", "disableAllHooks"];
const SANDBOX_KEYS = ["enabled", "failIfUnavailable", "allowUnsandboxedCommands", "autoAllowBashIfSandboxed", "filesystem", "network"];
const ALLOW_RE = /^(Read|Grep|Glob|Edit|Write|Bash)(\(.+\))?$|^WebFetch\(domain:[a-z0-9.*-]+\)$/;

/** Sandbox invariants (DS-01 5.3). The launcher refuses settings that break them; it never repairs them. */
export function settingsProblems(s: any): string[] {
  if (!isObj(s)) return ["settings is not an object"];
  const p = Object.keys(s).filter((k) => !TOP_KEYS.includes(k)).map((k) => `settings key not allowed: ${k}`);
  const sb = s.sandbox ?? {}, perm = s.permissions ?? {}, net = sb.network ?? {}, fs = sb.filesystem ?? {};
  for (const k of Object.keys(sb)) if (!SANDBOX_KEYS.includes(k)) p.push(`sandbox key not allowed: ${k}`);
  if (sb.enabled !== true) p.push("sandbox.enabled must be true");
  if (sb.failIfUnavailable !== true) p.push("sandbox.failIfUnavailable must be true");
  if (sb.allowUnsandboxedCommands !== false) p.push("sandbox.allowUnsandboxedCommands must be false");
  if (net.strictAllowlist !== true) p.push("sandbox.network.strictAllowlist must be true");
  for (const k of ["allowUnixSockets", "allowAllUnixSockets", "allowLocalBinding"]) if (k in net) p.push(`sandbox.network.${k} not allowed`);
  if ("disabled" in fs) p.push("sandbox.filesystem.disabled not allowed");
  if (perm.defaultMode !== "dontAsk") p.push("permissions.defaultMode must be dontAsk");
  for (const k of Object.keys(perm)) if (!["defaultMode", "allow", "deny"].includes(k)) p.push(`permissions key not allowed: ${k}`);
  for (const r of perm.allow ?? []) if (typeof r !== "string" || !ALLOW_RE.test(r)) p.push(`allow rule not allowed: ${r}`);
  if (s.disableAllHooks === true) p.push("disableAllHooks must not be true");
  return p;
}

/** Adds what only the launcher may set: credential hiding and deny rules for its own secret files. */
export function finalSettings(s: Record<string, any>, id: string, hasTaskToken: boolean): Record<string, any> {
  const envFile = `${AGENT_HOME}/work/${id}/launch.env`, taskToken = `${FW_RUN}/tasks/${id}/token`;
  const files = [TOKEN_FILE, envFile, ...(hasTaskToken ? [taskToken] : [])];
  return {
    ...s,
    permissions: { ...s.permissions, deny: [...(s.permissions.deny ?? []), ...files.map((f) => `Read(/${f})`)] },
    sandbox: { ...s.sandbox, credentials: {
      files: files.map((f) => ({ path: f, mode: "deny" })),
      envVars: ["CLAUDE_CODE_OAUTH_TOKEN", "FW_TASK_TOKEN"].map((name) => ({ name, mode: "deny" })),
    } },
  };
}

const sha256File = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex");

/** Opens a file without following symlinks. Missing -> exit 5 (or the given code), symlink -> exit 2. */
export function readNoFollow(f: string, missingCode = 5): string {
  let fd: number;
  try { fd = openSync(f, constants.O_RDONLY | constants.O_NOFOLLOW); }
  catch (e: any) { return e.code === "ENOENT" ? fail(missingCode, `${f} is missing`) : fail(2, `${f}: ${e.code}`); }
  try {
    if (!fstatSync(fd).isFile()) fail(2, `${f} is not a regular file`);
    return readFileSync(fd, "utf8");
  } finally { closeSync(fd); }
}

/** Freeze file, own hash, policy bundle, Claude version, sandbox tools, token (exit 3 or 6). */
/** Before anything from the task is read: a freeze or a changed launcher refuses with 3 whatever the input. */
export function gateChecks(self: string) {
  if (existsSync(FREEZE_FILE)) fail(3, `frozen: ${readFileSync(FREEZE_FILE, "utf8").trim()}`);
  const want = readFileSync(`${FW_LIB}/launch/fw-agent-launch.sha256`, "utf8").trim();
  if (sha256File(self) !== want) fail(3, "fw-agent-launch does not match its installed hash");
}

export function hostChecks(l: Launch) {
  if (!existsSync(`${FW_LIB}/policies/${l.policy_hash}`)) fail(3, `policy ${l.policy_hash} is not deployed`);
  if (!existsSync(claudePath(l))) fail(3, `Claude Code ${l.claude_version} is not installed`);
  const missing = missingTools(["bwrap", "socat"], PATH_DIRS);
  if (missing.length) fail(6, `sandbox unavailable: ${missing.join(", ")} not found`);
  if (!existsSync(TOKEN_FILE) || !readFileSync(TOKEN_FILE, "utf8").trim()) fail(3, "fw-agent token is missing. See runbook first-install");
}

export const claudePath = (l: Launch) => `${FW_LIB}/claude/${l.claude_version}/claude`;
export const missingTools = (tools: string[], dirs: string[]) =>
  tools.filter((t) => !dirs.some((d) => existsSync(path.join(d, t))));

/** Memory limit in MiB: launch.json value or half of RAM; above half is refused. */
export function memoryMiB(l: Launch, totalBytes = os.totalmem()): number {
  const half = Math.floor(totalBytes / 2 / 1048576);
  const want = l.limits?.memory_mib ?? half;
  if (want > half) fail(3, `limits.memory_mib ${want} is above half of RAM (${half})`);
  return want;
}

function groupId(name: string): number {
  const line = readFileSync("/etc/group", "utf8").split("\n").find((l) => l.startsWith(`${name}:`));
  return line ? Number(line.split(":")[2]) : fail(70, `group ${name} not found`);
}

/** Fresh task folders and clone from the read-only mirror (DS-01 6.2, 6.3). */
export function prepare(l: Launch): { taskDir: string; repoDir: string } {
  const taskDir = `${AGENT_HOME}/work/${l.task_id}`, repoDir = `${taskDir}/repo`;
  const uid = process.getuid!(), sock = groupId("fw-sock");
  // task dir 0710 and out/ 0750 with group fw-sock: the leader may enter and read out/ only (DS-01 6.2)
  mkdirSync(taskDir, { recursive: true }); chownSync(taskDir, uid, sock); chmodSync(taskDir, 0o710);
  for (const d of ["repo", "claude-config"]) rmSync(`${taskDir}/${d}`, { recursive: true, force: true });
  mkdirSync(`${taskDir}/claude-config`); chmodSync(`${taskDir}/claude-config`, 0o700);
  mkdirSync(`${taskDir}/out`, { recursive: true }); chownSync(`${taskDir}/out`, uid, sock); chmodSync(`${taskDir}/out`, 0o750);
  const mirror = `${MIRROR_DIR}/${l.repo}.git`;
  if (!existsSync(mirror)) fail(5, `mirror ${mirror} is missing`);
  git(["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "protocol.file.allow=always",
    "clone", "--quiet", "--no-hardlinks", "--branch", l.start_ref, `file://${mirror}`, repoDir]);
  git(["-C", repoDir, "-c", "core.hooksPath=/dev/null", "checkout", "--quiet", "--detach", l.start_sha]);
  git(["-C", repoDir, "remote", "set-url", "--push", "origin", "no-push"]);
  return { taskDir, repoDir };
}

function git(args: string[]) {
  const r = spawnSync("/usr/bin/git", args, { env: { HOME: AGENT_HOME, PATH: PATH_DIRS.join(":"), LANG: "C.UTF-8" }, encoding: "utf8" });
  if (r.status !== 0) fail(5, `git ${args.find((a) => !a.startsWith("-") && !a.includes("=")) ?? ""} failed: ${r.stderr.trim()}`);
}

/** Environment for Claude (DS-01 5.2). Goes through an EnvironmentFile, never argv, so ps cannot show the token. */
export function claudeEnv(l: Launch, taskDir: string, token: string, taskToken?: string): Record<string, string> {
  return {
    HOME: AGENT_HOME, PATH: PATH_DIRS.join(":"), LANG: "C.UTF-8", TZ: "UTC",
    CLAUDE_CONFIG_DIR: `${taskDir}/claude-config`, CLAUDE_CODE_OAUTH_TOKEN: token,
    CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: "1", CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: "1",
    CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1", DISABLE_UPDATES: "1",
    FW_TASK_ID: l.task_id, FW_AGENT_SOCK: `${FW_RUN}/tasks/${l.task_id}/agent.sock`,
    ...(taskToken ? { FW_TASK_TOKEN: taskToken } : {}),
  };
}

/** Values must be single-line; systemd EnvironmentFile quoting. */
export function envFileText(env: Record<string, string>): string {
  return Object.entries(env).map(([k, v]) => {
    if (/[\n\r\0]/.test(v)) fail(2, `environment value for ${k} has a line break`);
    return `${k}="${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }).join("\n") + "\n";
}

// Set by systemd for every service, after UnsetEnvironment applies; V-03 checks what remains.
const SERVICE_VARS = ["INVOCATION_ID", "SYSTEMD_EXEC_PID", "JOURNAL_STREAM", "MEMORY_PRESSURE_WATCH", "MEMORY_PRESSURE_WRITE"];

/** Variables the user manager would pass to the service: its own environment plus the per-service ones. */
export function managerVarNames(showEnvironment: string): string[] {
  const names = showEnvironment.split("\n").map((l) => l.split("=")[0]).filter((n) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(n));
  return [...new Set([...names, ...SERVICE_VARS, "MANAGERPID", "MANAGERPIDFDID", "PWD", "USER", "LOGNAME", "SHELL", "HOME"])];
}

/** systemd-run argv: a transient user service with memory, task and time limits (DS-01 5.4). */
export function systemdArgs(l: Launch, mem: number, repoDir: string, envFile: string, settings: object, unset: string[] = []): string[] {
  const run = `${FW_RUN}/tasks/${l.task_id}`;
  const props = [`MemoryMax=${mem}M`, "MemorySwapMax=0", `TasksMax=${l.limits?.processes ?? MAX_PROCS}`,
    `RuntimeMaxSec=${l.wall_seconds}`, "TimeoutStopSec=10", "KillMode=control-group",
    ...(unset.length ? [`UnsetEnvironment=${unset.join(" ")}`] : []),
    `EnvironmentFile=${envFile}`, `WorkingDirectory=${repoDir}`];
  const claude = [claudePath(l), "-p", "--output-format", "stream-json", "--verbose",
    "--setting-sources", "", "--settings", JSON.stringify(settings), "--strict-mcp-config",
    ...(existsSync(`${run}/mcp.json`) ? ["--mcp-config", `${run}/mcp.json`] : []),
    "--permission-mode", "dontAsk", "--max-turns", String(l.max_turns), "--model", l.model_id,
    "--append-system-prompt-file", `${run}/${l.agents_md_file}`];
  return ["--user", "--wait", "--pipe", "--collect", `--unit=fw-task-${l.task_id}`,
    ...props.map((p) => `--property=${p}`), "--", ...claude];
}

/** systemd's "Finished with result" -> launcher exit code (DS-01 7.2, 8). */
export function resultExit(result: string | undefined): { code: number; message?: string } {
  if (result === undefined || result === "success" || result === "exit-code") return { code: 0 };
  if (result === "oom-kill") return { code: 6, message: "FW-E-SANDBOX limit:memory" };
  if (result === "timeout") return { code: 6, message: "FW-E-SANDBOX limit:wall" };
  return { code: 6, message: `FW-E-SANDBOX ${result}` };
}

function busEnv(): Record<string, string> {
  const uid = process.getuid!();
  if (!existsSync(`/run/user/${uid}/bus`)) fail(6, "fw-agent user manager is not running (loginctl enable-linger fw-agent)");
  return { PATH: PATH_DIRS.join(":"), XDG_RUNTIME_DIR: `/run/user/${uid}`, DBUS_SESSION_BUS_ADDRESS: `unix:path=/run/user/${uid}/bus` };
}

/** Names to unset: everything the manager passes except what the launcher sets itself (EnvironmentFile wins). */
function unsetNames(keep: Record<string, string>): string[] {
  const r = spawnSync("/usr/bin/systemctl", ["--user", "show-environment"], { env: busEnv(), encoding: "utf8" });
  if (r.status !== 0) fail(6, `systemctl --user show-environment failed: ${r.stderr.trim()}`);
  return managerVarNames(r.stdout).filter((n) => !(n in keep));
}

/** Runs systemd-run with the prompt on stdin; parses only its result line out of stderr. */
async function run(args: string[], promptFile: string): Promise<number> {
  const env = busEnv();
  const stdin = openSync(promptFile, constants.O_RDONLY | constants.O_NOFOLLOW);
  // no --quiet: the summary carries the result line (oom-kill, timeout)
  const child = spawn("/usr/bin/systemd-run", args, { env, stdio: [stdin, "inherit", "pipe"] });
  let result: string | undefined, buf = "";
  child.stderr!.on("data", (d: Buffer) => {
    buf += d.toString();
    const lines = buf.split("\n"); buf = lines.pop()!;
    for (const line of lines) {
      const m = /^\s*Finished with result: (\S+)/.exec(line);
      if (m) result = m[1];
      else if (!/^(Running as unit:|\s*(Main processes terminated|Service runtime|CPU time consumed|Memory peak|IO bytes|IP traffic))/.test(line)) process.stderr.write(line + "\n");
    }
  });
  await new Promise((r) => child.on("close", r));
  closeSync(stdin);
  const out = resultExit(result);
  if (out.message) process.stderr.write(out.message + "\n");
  return out.code;
}

const SIGNALS = { SIGHUP: 1, SIGINT: 2, SIGTERM: 15 } as const;

/** Removes a secret file on SIGINT, SIGTERM or SIGHUP, then exits 128+n (Node skips finally on these).
 *  Returns the function that takes the handlers off again. */
export function guardSecret(file: string): () => void {
  const handlers = Object.entries(SIGNALS).map(([sig, n]) => {
    const h = () => { rmSync(file, { force: true }); process.exit(128 + n); };
    process.on(sig, h);
    return () => process.off(sig, h);
  });
  return () => handlers.forEach((off) => off());
}

// systemd reads EnvironmentFile when it starts the unit, seconds after the launcher writes it
export const STALE_MS = 5 * 60 * 1000;

/** launch.env files (or links of that name) older than STALE_MS under workDir/<task>/, left by a killed launcher. */
export function staleEnvFiles(workDir: string, now = Date.now()): string[] {
  let tasks: string[];
  try { tasks = readdirSync(workDir); } catch { return []; }
  return tasks.map((t) => path.join(workDir, t, "launch.env")).filter((f) => {
    try { const s = lstatSync(f); return (s.isFile() || s.isSymbolicLink()) && s.mtimeMs < now - STALE_MS; } catch { return false; }
  });
}

export async function main(argv: string[], self: string): Promise<number> {
  const id = checkArgs(argv);
  gateChecks(self);
  const runDir = `${FW_RUN}/tasks/${id}`;
  let l: Launch;
  try { l = JSON.parse(readNoFollow(`${runDir}/launch.json`)); } catch (e) { if (e instanceof LaunchError) throw e; return fail(2, "launch.json is not valid JSON"); }
  const lp = launchProblems(l, id);
  if (lp.length) fail(2, lp.join("; "));
  const sp = settingsProblems(l.settings);
  if (sp.length) fail(3, sp.join("; "));
  hostChecks(l);
  const mem = memoryMiB(l);
  readNoFollow(`${runDir}/${l.prompt_file}`); readNoFollow(`${runDir}/${l.agents_md_file}`);
  const taskToken = existsSync(`${runDir}/token`) ? readNoFollow(`${runDir}/token`).trim() : undefined;
  for (const f of staleEnvFiles(`${AGENT_HOME}/work`)) rmSync(f, { force: true }); // rm does not follow a link
  const { taskDir, repoDir } = prepare(l);
  const envFile = `${taskDir}/launch.env`;
  const env = claudeEnv(l, taskDir, readFileSync(TOKEN_FILE, "utf8").trim(), taskToken);
  rmSync(envFile, { force: true }); // a new file, so the mode below applies
  // the file holds the token: it lives only while the session runs, signals included
  const unguard = guardSecret(envFile);
  try {
    writeFileSync(envFile, envFileText(env), { mode: 0o600, flag: "wx" });
    const settings = finalSettings(l.settings, id, taskToken !== undefined);
    return await run(systemdArgs(l, mem, repoDir, envFile, settings, unsetNames(env)), `${runDir}/${l.prompt_file}`);
  } finally { rmSync(envFile, { force: true }); unguard(); }
}

if (import.meta.main) {
  main(process.argv.slice(2), import.meta.filename).then((c) => process.exit(c), (e) => {
    const code = e instanceof LaunchError ? e.code : 70;
    process.stderr.write(`fw-agent-launch: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(code);
  });
}
