// Session and check boxes for the baseline runs (W0-15 design "상자"). No dependencies, so the tests run anywhere.
import { chmodSync, lstatSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";
import { inflateSync } from "node:zlib";

export interface Tokens { input: number; output: number; cache_creation: number; cache_read: number }
export interface Usage { fiveHour?: number; sevenDay?: number; tokens: Tokens; model?: string; turns: number; error: boolean }

/** The "## 기본 행동 규칙" section of AGENTS.md: what the rules variant injects. */
export function rulesSection(md: string): string {
  const lines = md.split("\n"), start = lines.findIndex((l) => l.trim() === "## 기본 행동 규칙");
  if (start < 0) throw new Error("AGENTS.md has no '## 기본 행동 규칙' section");
  const end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  return lines.slice(start, end < 0 ? lines.length : end).join("\n").trim() + "\n";
}

const BASE = ["--ro-bind", "/usr", "/usr", "--ro-bind", "/etc", "/etc", "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64",
  "--symlink", "usr/bin", "/bin", "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--new-session", "--die-with-parent"];

/** WSL points /etc/resolv.conf outside /etc; the real file must be visible for DNS. */
function resolvBind(): string[] {
  let r: string;
  try { r = realpathSync("/etc/resolv.conf"); } catch { return []; } // no file: no DNS to keep (fwb verify's box)
  return r.startsWith("/etc/") ? [] : ["--ro-bind", r, r];
}

export interface SessionOpts { claude: string; node: string; agentsMd: string; work: string; cfg: string; prompt: string }

/** bwrap + claude arguments for one session. The token is never here: argv is readable by other OS users through
 *  /proc/<pid>/cmdline, so it goes in the process environment (sessionEnv) and bwrap keeps that environment. */
export function sessionArgs(o: SessionOpts): string[] {
  return [...BASE, ...resolvBind(), "--unshare-all", "--share-net", "--tmpfs", "/home", "--dir", "/home/r",
    "--bind", o.work, "/work", "--bind", o.cfg, "/home/r/.cfg", "--ro-bind", o.claude, "/opt/claude",
    "--ro-bind", o.node, "/opt/node/bin/node", "--ro-bind", o.agentsMd, "/opt/AGENTS.md", "--chdir", "/work",
    "/opt/claude", "-p", o.prompt, "--model", "sonnet", "--max-turns", "30", "--setting-sources", "", "--strict-mcp-config",
    "--no-session-persistence", "--permission-mode", "dontAsk", "--allowedTools", "Bash,Edit,Write,Read",
    "--append-system-prompt-file", "/opt/AGENTS.md", "--output-format", "stream-json", "--verbose"];
}

/** The whole environment of the session process: nothing from the caller's environment but the token. */
export function sessionEnv(token: string): Record<string, string> {
  return { HOME: "/home/r", PATH: "/opt/node/bin:/usr/bin:/bin", LANG: "C.UTF-8", CLAUDE_CONFIG_DIR: "/home/r/.cfg",
    CLAUDE_CODE_OAUTH_TOKEN: token, DISABLE_TELEMETRY: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" };
}

export interface CheckOpts { node: string; evalDir: string; work: string; stream: string; cmd: string[] }

/** The check box: no network, everything read-only but /tmp. Runs the session's code, so never outside a box. */
export function checkArgs(o: CheckOpts): string[] {
  const cmd = o.cmd[0] === "node" ? ["/opt/node/bin/node", ...o.cmd.slice(1)] : o.cmd;
  return [...BASE, "--unshare-all", "--clearenv", "--ro-bind", o.node, "/opt/node/bin/node", "--ro-bind", o.evalDir, "/eval",
    "--ro-bind", o.work, "/work", "--ro-bind", o.stream, "/run.jsonl", "--chdir", "/eval",
    "--setenv", "HOME", "/tmp", "--setenv", "PATH", "/opt/node/bin:/usr/bin:/bin", "--setenv", "EVAL_WORK", "/work",
    "--setenv", "EVAL_STREAM", "/run.jsonl", "--setenv", "EVAL_FIXTURE", "/eval/fixture", ...cmd];
}

/** Tokens, turns, model and the last usage levels from a stream-json record. */
export function usageOf(stream: string): Usage {
  const u: Usage = { tokens: { input: 0, output: 0, cache_creation: 0, cache_read: 0 }, turns: 0, error: true };
  for (const line of stream.split("\n")) {
    let e: any;
    try { e = JSON.parse(line); } catch { continue; }
    const w = e.type === "rate_limit_event" ? e.rate_limit_info?.unifiedWindows : undefined;
    if (typeof w?.five_hour?.utilization === "number") u.fiveHour = w.five_hour.utilization;
    if (typeof w?.seven_day?.utilization === "number") u.sevenDay = w.seven_day.utilization;
    if (e.type !== "result") continue;
    const t = e.usage ?? {};
    u.tokens = { input: t.input_tokens ?? 0, output: t.output_tokens ?? 0, cache_creation: t.cache_creation_input_tokens ?? 0,
      cache_read: t.cache_read_input_tokens ?? 0 };
    u.turns = e.num_turns ?? 0;
    u.error = e.is_error === true;
    u.model = Object.keys(e.modelUsage ?? {})[0];
  }
  return u;
}

/** The usage after a run: a run without a usage event (an error, a timeout) keeps the last known levels. */
export const mergeUsage = (prev: Usage | undefined, cur: Usage): Usage =>
  ({ ...cur, fiveHour: cur.fiveHour ?? prev?.fiveHour, sevenDay: cur.sevenDay ?? prev?.sevenDay });

/** Stop before the next run when either window is at 80% or more (D-29). Unknown levels do not stop the first run. */
export const shouldStop = (u: Pick<Usage, "fiveHour" | "sevenDay">) => (u.fiveHour ?? 0) >= 0.8 || (u.sevenDay ?? 0) >= 0.8;

export const hasSecret = (text: string, secret: string) => secret.length >= 8 && text.includes(secret);

/** Paths under dir that hold the secret, plain or zlib-compressed (git loose objects), that cannot be read, or whose
 *  zlib content is too large to search: the
 *  session can write its environment anywhere it may, and an unreadable path could hide it. Links are not followed.
 *  shortcut: base64, split strings, git pack files and truncated zlib are not searched; the real fix is no token in the
 *  session (DS-12). Further bypasses are recorded, not fixed (W0-15b leader decision). */
export function filesWithSecret(dir: string, secret: string): string[] {
  if (secret.length < 8) return [];
  const found: string[] = [];
  const walk = (d: string) => {
    let entries;
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { found.push(d); return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) {
        let b: Buffer;
        try { b = readFileSync(p); } catch { found.push(p); continue; }
        const z = isZlib(b) ? inflated(b) : undefined;
        if (b.includes(secret) || z === null || z?.includes(secret)) found.push(p);
      }
    }
  };
  walk(dir);
  return found;
}

const INFLATE_MAX = 64 * 1024 * 1024;
/** A zlib header (RFC 1950): method 8, header check a multiple of 31. */
const isZlib = (b: Buffer) => b.length >= 2 && (b[0] & 0x0f) === 8 && ((b[0] << 8) | b[1]) % 31 === 0;

/** Inflated content; null when it would pass INFLATE_MAX (a bomb could hide the token, so the caller counts it as a
 *  leak); empty when the data is not really zlib. */
function inflated(b: Buffer): Buffer | null {
  try { return inflateSync(b, { maxOutputLength: INFLATE_MAX }); } catch (e: any) { return e?.code === "ERR_BUFFER_TOO_LARGE" ? null : Buffer.alloc(0); }
}

/** Deletes a run folder, giving folders back their permissions first; returns what is still there. */
export function removeRun(dir: string): string[] {
  const open = (d: string) => {
    try { chmodSync(d, 0o700); } catch { return; }
    let entries;
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) if (e.isDirectory()) open(path.join(d, e.name));
  };
  open(dir);
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* reported below */ }
  try { lstatSync(dir); } catch { return []; }
  return [dir];
}
