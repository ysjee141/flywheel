// Verification in a fresh clone inside bwrap: no network, no home, PATH/LANG/TZ only (DS-02 5.5).
// Dependencies (OQ-03): pnpm fetch fills a throwaway store outside the box from the lockfile alone, then
// pnpm install runs offline inside it.
// shortcut: calls bwrap directly; switch to packages/sandbox when the verify box changes next.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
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

/** The pnpm executable itself, so the box needs that one file. `pnpm self-update` (GitHub CI) leaves a shell
 *  script on PATH whose last line names it. */
function pnpmBinary(): string {
  const found = (process.env.PATH ?? "").split(path.delimiter).map((d) => path.join(d, "pnpm")).find((f) => existsSync(f));
  if (!found) throw new FwbError("FWB-VERIFY", "pnpm is not on PATH; the commit has a pnpm-lock.yaml to install", 6);
  const real = realpathSync(found), text = readFileSync(real);
  const target = text.subarray(0, 2).toString() === "#!" && /^# cmd-shim-target=(.+)$/m.exec(text.toString())?.[1];
  return target ? realpathSync(path.resolve(path.dirname(real), target)) : real;
}

/** pnpm fetch runs outside the box, so the lockfile must not choose where it connects: a tarball URL, a git repository
 *  or a folder is refused. A registry package has an integrity hash and nothing else. */
export function checkLockSources(text: string) {
  const refuse = (why: string) => { throw new FwbError("FWB-VERIFY", `pnpm-lock.yaml: ${why}`); };
  for (const doc of YAML.parseAllDocuments(text) as YAML.Document[]) {
    if (doc.errors.length) refuse(doc.errors[0].message);
    const packages: Record<string, { resolution?: object } | null> = doc.toJS()?.packages ?? {};
    for (const [id, p] of Object.entries(packages))
      if (Object.keys(p?.resolution ?? {}).join() !== "integrity") refuse(`${id} is not from the npm registry`);
  }
}

/** Downloads the locked packages into tmp/store. The branch is untrusted and pnpm runs as the Leader here, so it sees
 *  only the lockfile: no .npmrc, .pnpmfile.cjs or package.json of the branch, and an empty home. */
function fetchDeps(tmp: string, tree: string): { pnpm: string; store: string } | null {
  const lock = path.join(tree, "pnpm-lock.yaml"), st = lstatSync(lock, { throwIfNoEntry: false });
  if (!st) return null;
  if (!st.isFile()) throw new FwbError("FWB-VERIFY", "pnpm-lock.yaml is not a regular file");
  checkLockSources(readFileSync(lock, "utf8"));
  const pnpm = pnpmBinary(), store = path.join(tmp, "store"), cwd = path.join(tmp, "fetch"), home = path.join(tmp, "home");
  for (const d of [store, cwd, home]) mkdirSync(d);
  copyFileSync(lock, path.join(cwd, "pnpm-lock.yaml"));
  const r = spawnSync(pnpm, ["fetch", "--ignore-scripts", "--ignore-pnpmfile", "--ignore-workspace", "--store-dir", store],
    { cwd, encoding: "utf8", timeout: TIMEOUT_MS, env: { PATH: process.env.PATH, HOME: home } });
  if (r.status !== 0) throw new FwbError("FWB-VERIFY", `pnpm fetch failed (verification needs the network):\n${`${r.stdout}${r.stderr}`.slice(-2000)}`, 6);
  return { pnpm, store };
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
    // a new index without history: the repository-wide checks list files with git. --force: every file here was
    // committed, so the branch cannot hide one through .gitignore
    git(tree, ["init", "--quiet"]);
    git(tree, ["add", "--all", "--force"]);
    const deps = fetchDeps(tmp, tree);

    const nodePrefix = path.dirname(path.dirname(process.execPath));
    const env = ["PATH", "/opt/node/bin:/usr/local/bin:/usr/bin:/bin", ...(["LANG", "TZ"].flatMap((k) => process.env[k] ? [k, process.env[k]!] : []))];
    const resolv = existsSync("/etc/resolv.conf") ? realpathSync("/etc/resolv.conf") : "/etc/", noDns = path.join(tmp, "resolv.conf");
    writeFileSync(noDns, "");
    const box = ["--unshare-all", "--die-with-parent", "--new-session", "--clearenv",
      ...[0, 2, 4].filter((i) => i < env.length).flatMap((i) => ["--setenv", env[i], env[i + 1]]),
      "--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin", "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64",
      "--ro-bind", "/etc", "/etc",
      // the link target exists but is empty: the Codex box nested in the fwb tests binds it
      ...(resolv.startsWith("/etc/") ? [] : ["--ro-bind", noDns, resolv]), "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp",
      "--ro-bind", nodePrefix, "/opt/node", "--ro-bind", SELFCHECK, "/fwb/selfcheck.mjs",
      "--bind", tree, "/work", "--chdir", "/work"];
    // fetch already applied the release-age rule; the box has no registry metadata to repeat it
    const install = deps ? [["/fwb/pnpm", "install", "--offline", "--frozen-lockfile", "--ignore-scripts", "--store-dir", "/fwb/store", "--config.minimum-release-age=0"]] : [];
    const cmds = [["node", "/fwb/selfcheck.mjs", os.homedir()], ...install, ...task.verify];
    const results: VerifyReport["commands"] = [];
    for (const cmd of cmds) {
      const t0 = Date.now();
      const extra = deps && cmd === install[0] ? ["--ro-bind", deps.pnpm, "/fwb/pnpm", "--bind", deps.store, "/fwb/store"] : [];
      const r = spawnSync("bwrap", [...box, ...extra, "--", ...cmd], { encoding: "buffer", timeout: TIMEOUT_MS, maxBuffer: 256 << 20 });
      const exit = r.status ?? 124;
      results.push({ cmd: cmd === cmds[0] ? ["fwb-selfcheck"] : cmd === install[0] ? ["fwb-install"] : cmd, exit, seconds: Math.round((Date.now() - t0) / 1000), stdout_sha256: sha256(r.stdout ?? "") });
      log(`[${exit === 0 ? "ok" : `exit ${exit}`}] ${cmd.join(" ")}\n`);
      if (exit !== 0) { log(`${(r.stdout ?? "").toString().slice(-2000)}${(r.stderr ?? "").toString().slice(-2000)}\n`); break; }
    }
    return { schema: 1, task_id: task.id, content_hash: repo.contentHash(commit), commit, backend: "bwrap",
      commands: results, ok: results.length === cmds.length && results.every((c) => c.exit === 0), at: Date.now() };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
