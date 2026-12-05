// Test sandbox: a temp git repo whose main branch carries a copy of fwb, plus a bare origin.
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";

const SRC_REPO = path.resolve(import.meta.dirname, "../../..");

export interface Run { code: number; out: string }

export class Sandbox {
  base = mkdtempSync(path.join(os.tmpdir(), "fwb-test-"));
  root = path.join(this.base, "repo");
  bin = path.join(this.base, "bin");
  env: NodeJS.ProcessEnv;

  constructor() {
    mkdirSync(this.root); mkdirSync(this.bin);
    const gitcfg = path.join(this.base, "gitconfig");
    writeFileSync(gitcfg, `[user]\n\tname = t\n\temail = t@example.com\n[init]\n\tdefaultBranch = main\n`);
    const { CLAUDECODE, CLAUDE_CODE_SESSION_ID, CLAUDE_CODE_ENTRYPOINT, ...rest } = process.env;
    this.env = { ...rest, GIT_CONFIG_GLOBAL: gitcfg, GIT_CONFIG_NOSYSTEM: "1", PATH: `${this.bin}:${process.env.PATH}` };
    for (const d of ["tools/fwb/src", "tools/fwb/package.json", "tools/fwb/pnpm-lock.yaml", "packages/policy", "draft/schemas/review.schema.json"])
      cpSync(path.join(SRC_REPO, d), path.join(this.root, d), { recursive: true });
    symlinkSync(path.join(SRC_REPO, "tools/fwb/node_modules"), path.join(this.root, "tools/fwb/node_modules"));
    writeFileSync(path.join(this.root, ".gitignore"), "node_modules\n");
    mkdirSync(path.join(this.root, "src"));
    writeFileSync(path.join(this.root, "src/a.txt"), "a\n");
    this.git("init", "-q");
    this.git("add", "-A"); this.git("commit", "-qm", "init");
    this.git("init", "-q", "--bare", path.join(this.base, "origin.git"));
    this.git("remote", "add", "origin", path.join(this.base, "origin.git"));
    this.git("push", "-q", "origin", "main");
    this.git("checkout", "-qb", "task");
  }

  git(...args: string[]): string {
    const r = spawnSync("git", args, { cwd: this.root, env: this.env, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  }

  /** Runs the sandbox's own fwb copy. tty=true wraps it in script(1) to get a pseudo-terminal and
   * types the input 1s later, as a person would (an early input hid a non-blocking stdin bug). */
  fwb(args: string[], o: { input?: string; tty?: boolean; env?: NodeJS.ProcessEnv; cwd?: string } = {}): Run {
    const cli = path.join(this.root, "tools/fwb/src/cli.ts");
    const env = { ...this.env, ...o.env }, cwd = o.cwd ?? this.root;
    const q = (a: string) => `'${a.replace(/'/g, "'\\''")}'`;
    const r = o.tty
      ? spawnSync("sh", ["-c", `{ sleep 1; printf %s "$FWB_TEST_INPUT"; } | script -qec ${q([process.execPath, cli, ...args].map(q).join(" "))} /dev/null`],
        { cwd, env: { ...env, FWB_TEST_INPUT: o.input ?? "" }, encoding: "utf8" })
      : spawnSync(process.execPath, [cli, ...args], { cwd, env, input: o.input ?? "", encoding: "utf8" });
    return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
  }

  write(rel: string, text: string) {
    mkdirSync(path.dirname(path.join(this.root, rel)), { recursive: true });
    writeFileSync(path.join(this.root, rel), text);
  }
  read(rel: string) { return readFileSync(path.join(this.root, rel), "utf8"); }
  commit(msg = "change") { this.git("add", "-A"); this.git("commit", "-qm", msg); }

  /** Creates a task with a filled-in spec. Returns its id. */
  task(risk: "R0" | "R1" | "R2", spec: Record<string, unknown> = {}): string {
    const r = this.fwb(["new", "--risk", risk, "--title", `test ${risk}`]);
    if (r.code !== 0) throw new Error(r.out);
    const id = r.out.trim();
    this.editTask(id, {
      goal: "exercise fwb in a test repository", verify: [["true"]],
      acceptance: [{ id: "AC-1", given: "g", when: "w", then: "t", verify: { kind: "test", ref: "true" } }],
      ...(risk === "R0" ? {} : { change_scope: { modify: [], create: [], allowed_dirs: ["src"] } }), ...spec });
    return id;
  }
  editTask(id: string, patch: Record<string, unknown>) {
    const f = `work/${id}/task.yaml`;
    this.write(f, YAML.stringify({ ...YAML.parse(this.read(f)), ...patch }));
  }
  analysis(id: string) { this.write(`work/${id}/analysis.md`, "## 소개\n## 기존 방식\n## 모르는 것\n## 참고\n"); }
  design(id: string) { this.write(`work/${id}/design.md`, "## 제안 방식과 대안\n## 구조\n## 시험 계획\n## 작업\n## 되돌리기\n## 하지 말 것\n"); }

  /** Fake gh: create/view/checks/merge against the bare origin. */
  fakeGh() {
    const f = path.join(this.bin, "gh");
    writeFileSync(f, `#!/bin/sh
case "$1 $2" in
  "pr create") printf '%s\n' "$@" > "${f}-create-args"; cat > "${f}-create-body"; echo "https://example.test/pr/1" ;;
  "pr view") printf '{"headRefOid":"%s","state":"OPEN"}' "$(git rev-parse origin/task)" ;;
  "repo view") echo "o/r" ;;
  # actions/runs: the test's file if any, else one successful checks.yml run for the PR head
  "api repos/o/r/actions/runs"*) if [ -f "${f}-runs" ]; then cat "${f}-runs"; else
    printf '{"workflow_runs":[{"id":1,"path":".github/workflows/checks.yml","head_sha":"%s","head_repository":{"full_name":"o/r"},"status":"completed","conclusion":"success","html_url":"https://example.test/run/1"}]}' "$(git rev-parse origin/task)"; fi ;;
  "pr merge") git push -q origin "$(git rev-parse origin/task)":refs/heads/main ;;
  *) echo "fake gh: $*" >&2; exit 9 ;;
esac
`);
    chmodSync(f, 0o755);
  }
}
