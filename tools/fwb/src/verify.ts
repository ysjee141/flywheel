// Verification in a fresh clone inside bwrap: no network, no home, PATH/LANG/TZ only (DS-02 5.5).
// shortcut: calls bwrap directly; switch to packages/sandbox after W0-9. No dependency cache yet (OQ-03).
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { FwbError, GIT_ISOLATED_ENV, GIT_SAFE, RepoView, sha256 } from "./repo.ts";
import type { Task } from "./task.ts";

export interface VerifyReport {
  schema: 1; task_id: string; content_hash: string; commit: string; backend: "bwrap";
  commands: { cmd: string[]; exit: number; seconds: number; stdout_sha256: string }[];
  ok: boolean; at: number;
}

const SELFCHECK = path.join(import.meta.dirname, "selfcheck.mjs");
const TIMEOUT_MS = 30 * 60 * 1000;

function git(cwd: string, args: string[]) {
  // the clone and checkout read the task branch: no global or system config, so no filter runs (OQ-02)
  const r = spawnSync("git", [...GIT_SAFE, ...args], { cwd, encoding: "utf8", env: { ...process.env, ...GIT_ISOLATED_ENV } });
  if (r.status !== 0) throw new FwbError("FWB-VERIFY", `git ${args[0]} failed: ${r.stderr.trim()}`, 6);
  return r.stdout;
}

export function runVerify(repo: RepoView, task: Task, commit: string, log = (s: string) => process.stderr.write(s)): VerifyReport {
  for (const c of task.verify) if (c.some((a) => a.includes("work/")))
    throw new FwbError("FWB-SPEC", `verify command must not read work/: ${c.join(" ")}`, 2);
  const tmp = mkdtempSync(path.join(os.tmpdir(), "fwb-verify-"));
  const tree = path.join(tmp, "tree");
  try {
    git(tmp, ["clone", "--quiet", "--no-hardlinks", "--no-checkout", repo.root, tree]);
    git(tree, ["checkout", "--quiet", "--detach", commit]);
    const extra = git(tree, ["status", "--porcelain", "--ignored"]).trim();
    if (extra) throw new FwbError("FWB-VERIFY", `clone has files git did not check out (hook or filter ran?):\n${extra}`);
    rmSync(path.join(tree, ".git"), { recursive: true, force: true });
    rmSync(path.join(tree, "work"), { recursive: true, force: true });

    const nodePrefix = path.dirname(path.dirname(process.execPath));
    const env = ["PATH", "/opt/node/bin:/usr/local/bin:/usr/bin:/bin", ...(["LANG", "TZ"].flatMap((k) => process.env[k] ? [k, process.env[k]!] : []))];
    const box = ["--unshare-all", "--die-with-parent", "--new-session", "--clearenv",
      ...[0, 2, 4].filter((i) => i < env.length).flatMap((i) => ["--setenv", env[i], env[i + 1]]),
      "--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin", "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64",
      "--ro-bind", "/etc", "/etc", "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp",
      "--ro-bind", nodePrefix, "/opt/node", "--ro-bind", SELFCHECK, "/fwb/selfcheck.mjs",
      "--bind", tree, "/work", "--chdir", "/work"];
    const cmds = [["node", "/fwb/selfcheck.mjs", os.homedir()], ...task.verify];
    const results: VerifyReport["commands"] = [];
    for (const cmd of cmds) {
      const t0 = Date.now();
      const r = spawnSync("bwrap", [...box, "--", ...cmd], { encoding: "buffer", timeout: TIMEOUT_MS, maxBuffer: 256 << 20 });
      const exit = r.status ?? 124;
      results.push({ cmd: cmd === cmds[0] ? ["fwb-selfcheck"] : cmd, exit, seconds: Math.round((Date.now() - t0) / 1000), stdout_sha256: sha256(r.stdout ?? "") });
      log(`[${exit === 0 ? "ok" : `exit ${exit}`}] ${cmd.join(" ")}\n`);
      if (exit !== 0) { log(`${(r.stdout ?? "").toString().slice(-2000)}${(r.stderr ?? "").toString().slice(-2000)}\n`); break; }
    }
    return { schema: 1, task_id: task.id, content_hash: repo.contentHash(commit), commit, backend: "bwrap",
      commands: results, ok: results.length === cmds.length && results.every((c) => c.exit === 0), at: Date.now() };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
