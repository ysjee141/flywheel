// git wrapper. Every call disables hooks and fsmonitor (DS-02 7, 9.2).
import { execFileSync, type ExecFileSyncOptions } from "node:child_process";
import { createHash } from "node:crypto";

export const GIT_SAFE = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];

export class FwbError extends Error {
  rule: string; code: number;
  constructor(rule: string, message: string, code = 3) { super(message); this.rule = rule; this.code = code; }
}

export function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export class RepoView {
  root: string;
  constructor(cwd: string) {
    try {
      this.root = execFileSync("git", [...GIT_SAFE, "rev-parse", "--show-toplevel"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      throw new FwbError("FWB-REPO", `${cwd} is not inside a git repository. Run fwb from the Flywheel checkout`, 5);
    }
  }
  git(args: string[], opts: ExecFileSyncOptions = {}): string {
    return execFileSync("git", [...GIT_SAFE, ...args], { cwd: this.root, encoding: "utf8", maxBuffer: 256 << 20, ...opts }) as string;
  }
  rev(ref: string): string { return this.git(["rev-parse", "--verify", `${ref}^{commit}`]).trim(); }

  /** SHA-256 over sorted "<mode> <path> <blob>\n" lines, excluding work/ (DS-02 5.3). */
  contentHash(commit: string): string {
    const lines = this.git(["ls-tree", "-r", "--full-tree", "-z", commit]).split("\0").filter(Boolean)
      .map((l) => { const [meta, p] = l.split("\t"); const [mode, , blob] = meta.split(" "); return { mode, p, blob }; })
      .filter((e) => !e.p.startsWith("work/"))
      .map((e) => `${e.mode} ${e.p} ${e.blob}\n`).sort();
    return sha256(lines.join(""));
  }

  /** Uncommitted changes outside work/ (BH-02). */
  dirty(): string[] {
    return this.git(["status", "--porcelain", "-z", "--untracked-files=all"]).split("\0").filter(Boolean)
      .map((l) => l.slice(3)).filter((p) => p && !p.startsWith("work/"));
  }

  /** Changed files base..head with their new mode. */
  changes(base: string, head: string): { path: string; mode: string; status: string }[] {
    const out = this.git(["diff", "--raw", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", base, head]).split("\0");
    const res = [];
    for (let i = 0; i + 1 < out.length; i += 2) {
      if (!out[i]) break;
      const [, newMode, , , status] = out[i].slice(1).split(" ");
      res.push({ path: out[i + 1], mode: newMode, status });
    }
    return res;
  }

  show(ref: string, file: string): string | null {
    try { return this.git(["show", `${ref}:${file}`], { stdio: ["ignore", "pipe", "ignore"] }); } catch { return null; }
  }
}
