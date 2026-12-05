// Reviewer processes (DS-02 5.7, DS-13 5.2-5.4). Paths come from FWB_CLAUDE, FWB_CLAUDE_MODEL, FWB_CODEX, FWB_CODEX_HOME.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { FwbError } from "../repo.ts";

export interface Run { code: number | null; stdout: string; stderr: string }
const TIMEOUT_MS = 30 * 60 * 1000;

function run(cmd: string, args: string[], o: { cwd?: string; env?: NodeJS.ProcessEnv; input?: string; timeout?: number }): Promise<Run> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd: o.cwd, env: o.env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    p.stdout.on("data", (d) => { stdout += d; });
    p.stderr.on("data", (d) => { stderr += d; });
    const t = setTimeout(() => p.kill("SIGKILL"), o.timeout ?? TIMEOUT_MS);
    p.on("error", (e) => { clearTimeout(t); resolve({ code: null, stdout, stderr: stderr + String(e) }); });
    p.on("close", (code) => { clearTimeout(t); resolve({ code, stdout, stderr }); });
    p.stdin.end(o.input ?? "");
  });
}

/** Claude in a fresh session: read-only tools, no settings, no MCP, inside the input folder (DS-13 5.2). */
export function runClaude(dir: string, prompt: string, schema: string): Promise<Run> {
  const env = { ...process.env };
  for (const k of ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_ENTRYPOINT"]) delete env[k];
  return run(process.env.FWB_CLAUDE || "claude", ["-p", prompt, "--model", process.env.FWB_CLAUDE_MODEL || "sonnet", "--max-turns", "30",
    "--setting-sources", "", "--strict-mcp-config", "--tools", "Read,Grep,Glob", "--no-session-persistence", "--permission-mode", "dontAsk",
    "--settings", JSON.stringify({ permissions: { allow: ["Read(./**)", "Grep(./**)", "Glob(./**)"] } }),
    "--output-format", "json", "--json-schema", schema], { cwd: dir, env });
}

export function codexPaths() {
  const home = process.env.FWB_CODEX_HOME || path.join(os.homedir(), ".config/fw/codex");
  let bin = process.env.FWB_CODEX;
  if (!bin) {
    try { bin = execFileSync("sh", ["-c", "command -v codex"], { encoding: "utf8" }).trim(); } catch { /* none */ }
  }
  if (!bin || !existsSync(bin)) throw new FwbError("FWB-REVIEW-BLOCKED", "codex is not installed (or set FWB_CODEX)", 4);
  const auth = path.join(home, "auth.json");
  if (!existsSync(auth)) throw new FwbError("FWB-REVIEW-BLOCKED", `no Codex login at ${home} (or set FWB_CODEX_HOME)`, 4);
  return { bin: realpathSync(bin), auth };
}

/** The Codex box (DS-13 5.3): /usr, /etc, DNS, the input folder, the Codex binary and its auth file, read-only.
 *  /home and /tmp are empty; only the network is shared. */
function box(p: { bin: string; auth: string }, inDir?: string, schema?: string): string[] {
  const resolv = realpathSync("/etc/resolv.conf");
  return ["--ro-bind", "/usr", "/usr", "--ro-bind", "/etc", "/etc", "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64",
    "--symlink", "usr/bin", "/bin", ...(resolv.startsWith("/etc/") ? [] : ["--ro-bind", resolv, resolv]),
    "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--tmpfs", "/home", "--dir", "/home/r", "--dir", "/home/r/.codex",
    "--ro-bind", p.auth, "/home/r/.codex/auth.json", "--ro-bind", path.dirname(p.bin), "/opt/codex",
    ...(inDir ? ["--ro-bind", inDir, "/in", "--chdir", "/in"] : ["--chdir", "/home/r"]),
    ...(schema ? ["--ro-bind", schema, "/schema.json"] : []),
    "--unshare-all", "--share-net", "--new-session", "--die-with-parent", "--clearenv",
    "--setenv", "HOME", "/home/r", "--setenv", "CODEX_HOME", "/home/r/.codex", "--setenv", "PATH", "/usr/bin:/bin", "--setenv", "LANG", "C.UTF-8",
    "/opt/codex/" + path.basename(p.bin)];
}

export function runCodex(dir: string, prompt: string, schema: string): Promise<Run> {
  return run("bwrap", [...box(codexPaths(), dir, schema), "exec", "--json", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config",
    "--sandbox", "read-only", "--output-schema", "/schema.json", prompt], {});
}

/** Codex usage in percent through app-server's account/rateLimits/read (DS-13 5.4); null when it cannot be read
 *  in 20 seconds. app-server quits when stdin closes, so stdin stays open until the answer comes. */
export function codexUsage(): Promise<number | null> {
  return new Promise((resolve) => {
    const p = spawn("bwrap", [...box(codexPaths()), "app-server"], { stdio: ["pipe", "pipe", "ignore"] });
    let buf = "", done = false;
    const finish = (v: number | null) => { if (done) return; done = true; clearTimeout(t); p.kill("SIGKILL"); resolve(v); };
    const t = setTimeout(() => finish(null), 20_000);
    const send = (m: object) => p.stdin.write(JSON.stringify(m) + "\n");
    p.on("error", () => finish(null));
    p.on("close", () => finish(null));
    p.stdin.on("error", () => { /* closed by the kill */ });
    p.stdout.on("data", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let m;
        try { m = JSON.parse(line); } catch { continue; }
        if (m.id === 1) { send({ method: "initialized" }); send({ id: 2, method: "account/rateLimits/read" }); }
        if (m.id === 2) {
          const rl = m.result?.rateLimits ?? {};
          const pct = [rl.primary?.usedPercent, rl.secondary?.usedPercent].filter((x) => typeof x === "number");
          finish(pct.length ? Math.max(...pct) : null);
        }
      }
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "fwb", version: "0" } } });
  });
}
