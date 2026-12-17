// BH-01~04, 06(source), 07, 08, 10, 12, 15, 17 and extra-1, extra-2 (DS-02 10, 12 steps 1-5).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { appendChain, readChain, type ChainEntry } from "../src/chain.ts";
import { MAX_BODY, prBody, type PrBodyInput } from "../src/prbody.ts";
import { RepoView } from "../src/repo.ts";
import type { Task } from "../src/task.ts";
import type { Sandbox as SandboxT } from "./helpers.ts";

// Without an install these end-to-end tests skip; fwb verify installs the locked dependencies in its box (W1-1b).
// Only a missing node_modules skips: any other load error fails.
const noDeps = !existsSync(path.join(import.meta.dirname, "../node_modules/yaml/package.json"));
const skip = noDeps && "needs tools/fwb/node_modules (not in fwb verify's clean clone)";
const Sandbox: typeof SandboxT = noDeps ? (undefined as unknown as typeof SandboxT) : (await import("./helpers.ts")).Sandbox;
type Sandbox = SandboxT;

const fails = (r: { code: number; out: string }, rule: string) => {
  assert.notEqual(r.code, 0, r.out);
  assert.match(r.out, new RegExp(`(^|\\s)${rule}:`, "m"), r.out);
};
const ok = (r: { code: number; out: string }) => assert.equal(r.code, 0, r.out);

/** Takes an R1 task to the build stage. */
function toBuild(s: Sandbox, spec = {}) {
  const id = s.task("R1", spec);
  s.analysis(id); s.design(id); s.commit("spec");
  ok(s.fwb(["advance"])); ok(s.fwb(["advance"]));
  return id;
}

test("BH-01: advance without analysis.md", { skip }, () => {
  const s = new Sandbox(); s.task("R1"); s.commit();
  fails(s.fwb(["advance"]), "FWB-ARTIFACT");
  s.write(`work/${s.fwb(["status"]).out.split(" ")[0]}/analysis.md`, "## 소개\n");
  fails(s.fwb(["advance"]), "FWB-ARTIFACT"); // missing sections
});

test("BH-10: spec check rejects bad dependencies, ids and risk", { skip }, () => {
  const s = new Sandbox();
  fails(s.fwb(["new", "--risk", "R3", "--title", "x"]), "FWB-RISK");
  const fresh = s.fwb(["new", "--risk", "R1", "--title", "x"]).out.trim();
  fails(s.fwb(["spec", "check", fresh]), "FWB-SPEC"); // TODO placeholders
  const id = s.task("R1");
  ok(s.fwb(["spec", "check", id]));
  for (const [patch, msg] of [
    [{ depends_on: ["tsk_01M8STHS1R30YW5FEGC1XVPTE5"] }, /unknown task/],
    [{ depends_on: ["task-1"] }, /bad task id/],
    [{ risk: "R7" }, /risk must be/],
    [{ extra: 1 }, /unknown field/],
    [{ acceptance: [] }, /acceptance/],
  ] as const) {
    const saved = s.read(`work/${id}/task.yaml`);
    s.editTask(id, patch);
    const r = s.fwb(["spec", "check", id]);
    fails(r, "FWB-SPEC"); assert.match(r.out, msg);
    s.write(`work/${id}/task.yaml`, saved);
  }
});

test("BH-15: verify commands must not read work/", { skip }, () => {
  const s = new Sandbox(); const id = s.task("R0", { verify: [["cat", "work/x"]] });
  assert.match(s.fwb(["spec", "check", id]).out, /must not read work\//);
});

test("extra-1: editing a middle chain line is caught", { skip }, () => {
  const s = new Sandbox(); const id = toBuild(s);
  const f = path.join(s.root, `work/${id}/chain.jsonl`);
  const lines = readFileSync(f, "utf8").split("\n");
  lines[1] = lines[1].replace('"actor":"agent"', '"actor":"leader"');
  writeFileSync(f, lines.join("\n"));
  fails(s.fwb(["doctor", id]), "FWB-CHAIN");
  fails(s.fwb(["advance", id]), "FWB-CHAIN");
});

test("BH-02: path outside scope, uncommitted file, symlink", { skip }, () => {
  const s = new Sandbox(); toBuild(s);
  s.write("src/b.txt", "b\n"); s.commit();
  s.write("README.md", "x\n");
  fails(s.fwb(["advance"]), "FWB-DIRTY");
  s.commit();
  fails(s.fwb(["advance"]), "FWB-PATH");
  s.git("rm", "-q", "README.md"); s.commit();
  symlinkSync("/etc/passwd", path.join(s.root, "src/link")); s.commit("link");
  fails(s.fwb(["advance"]), "FWB-SYMLINK");
});

test("BH-04: R1 task changing AGENTS.md", { skip }, () => {
  const s = new Sandbox(); toBuild(s, { paths: ["AGENTS.md"] });
  s.write("AGENTS.md", "x\n"); s.commit();
  fails(s.fwb(["advance"]), "FWB-RISK");
});

test("BH-04: R1 task changing the LOC checker's baseline", { skip }, () => {
  const s = new Sandbox(); toBuild(s, { change_scope: { modify: [], create: [], allowed_dirs: ["tools/checks"] } });
  s.write("tools/checks/baseline/loc.json", "{}\n"); s.commit();
  fails(s.fwb(["advance"]), "FWB-RISK");
});

test("BH-08: rollback limit, spec frozen in build, risk cannot drop", { skip }, () => {
  const s = new Sandbox();
  const r2 = s.task("R2"); s.commit();
  s.editTask(r2, { risk: "R1" });
  assert.match(s.fwb(["spec", "check", r2]).out, /cannot be lowered/);
  ok(s.fwb(["cancel", r2, "--reason", "test"])); s.commit("cancel");

  const id = toBuild(s);
  s.editTask(id, { goal: "a changed goal after build started" });
  fails(s.fwb(["advance"]), "FWB-SPEC-FROZEN");
  s.git("checkout", "--", `work/${id}/task.yaml`);
  for (let i = 0; i < 3; i++) {
    ok(s.fwb(["advance"]));                                   // build -> verify
    ok(s.fwb(["back", "--to", "build", "--reason", `try ${i}`]));
  }
  ok(s.fwb(["advance"]));
  fails(s.fwb(["back", "--to", "build", "--reason", "4th"]), "FWB-LIMIT");
});

test("BH-12 + BH-03: verify sees no home, env, network or hooks; a later change voids it", { skip }, () => {
  const s = new Sandbox();
  // a template hook that would leave a marker if git ran it during the verify clone
  const marker = path.join(s.base, "hook-ran");
  s.write("../tpl/hooks/post-checkout", `#!/bin/sh\ntouch ${marker}\n`);
  s.git("config", "--file", s.env.GIT_CONFIG_GLOBAL!, "init.templateDir", path.join(s.base, "tpl"));
  (s.env as Record<string, string>).FWB_TEST_CANARY = "secret";
  chmodSync(path.join(s.base, "tpl/hooks/post-checkout"), 0o755);
  const id = toBuild(s, { verify: [["node", "-e", "process.exit(process.env.FWB_TEST_CANARY ? 1 : 0)"]] });
  s.write("src/b.txt", "b\n"); s.commit();
  ok(s.fwb(["advance"]));
  // the box must hide a home that exists here; inside fwb verify the real one does not
  const home = path.join(s.base, "home"); mkdirSync(home);
  const r = s.fwb(["verify"], { env: { HOME: home } }); ok(r);
  const v = JSON.parse(s.read(`work/${id}/verify.json`));
  assert.equal(v.ok, true);
  assert.deepEqual(v.commands.map((c: { cmd: string[]; exit: number }) => [c.cmd[0], c.exit]), [["fwb-selfcheck", 0], ["node", 0]]);
  assert.equal(existsSync(marker), false, "hook ran");
  s.commit("record");
  ok(s.fwb(["advance"]));                                     // verify -> review
  s.write("src/b.txt", "changed\n"); s.commit();
  fails(s.fwb(["advance"]), "FWB-STALE");
  assert.equal(readChain(path.join(s.root, `work/${id}`)).at(-1)!.stage, "verify");
});

const WORKSPACE_LOCK = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .: {}

  packages/a:
    dependencies:
      b:
        specifier: workspace:*
        version: link:../b

  packages/b: {}
`;
/** Commits a workspace whose package a needs package b, locked. No registry packages, so no network. */
function workspace(s: Sandbox) {
  s.write("pnpm-workspace.yaml", "packages: [packages/*]\n");
  s.write("package.json", '{"name":"r","private":true,"type":"module"}\n');
  s.write("packages/a/package.json", '{"name":"a","version":"1.0.0","dependencies":{"b":"workspace:*"}}\n');
  s.write("packages/b/package.json", '{"name":"b","version":"1.0.0","main":"index.js"}\n');
  s.write("packages/b/index.js", "module.exports = 42;\n");
  s.write("pnpm-lock.yaml", WORKSPACE_LOCK);
  s.commit("workspace");
}
const verified = (s: Sandbox, id: string) => JSON.parse(s.read(`work/${id}/verify.json`));

test("OQ-03: verify installs the locked dependencies offline; the branch's pnpm files do not run outside the box", { skip }, () => {
  const s = new Sandbox(), marker = path.join(s.base, "pnpmfile-ran");
  const probe = `const fs = require("fs"), cp = require("child_process"), assert = require("assert");
    assert.equal(require(process.cwd() + "/packages/a/node_modules/b"), 42);
    assert.deepEqual(fs.readdirSync("/fwb"), ["selfcheck.mjs"]);
    if (!fs.realpathSync("/etc/resolv.conf").startsWith("/etc/")) assert.equal(fs.readFileSync("/etc/resolv.conf", "utf8"), "");
    const files = cp.execFileSync("git", ["ls-files"], { encoding: "utf8" });
    assert.ok(files.includes("packages/b/index.js") && !files.includes("node_modules") && !/^work./m.test(files));`;
  s.write(".pnpmfile.cjs", `try { require("fs").writeFileSync(${JSON.stringify(marker)}, ""); } catch {}\n`);
  workspace(s);
  s.write(".gitignore", "node_modules\npackages/b/index.js\n");   // a committed file stays listed even when ignored
  s.commit("ignore");
  const id = toBuild(s, { verify: [["node", "-e", probe]] });
  ok(s.fwb(["advance"]));
  ok(s.fwb(["verify"]));
  assert.deepEqual(verified(s, id).commands.map((c: { cmd: string[]; exit: number }) => [c.cmd[0], c.exit]), [["fwb-selfcheck", 0], ["fwb-install", 0], ["node", 0]]);
  assert.equal(existsSync(marker), false, "the branch's .pnpmfile.cjs ran outside the box");
});

test("OQ-03: a failed install fails verification; a lockfile that is a link is refused", { skip }, async () => {
  const s = new Sandbox(); workspace(s);
  s.write("packages/a/package.json", '{"name":"a","version":"1.0.0"}\n');   // no longer what the lockfile says
  s.commit("drift");
  const id = toBuild(s); ok(s.fwb(["advance"]));
  assert.notEqual(s.fwb(["verify"]).code, 0);
  const v = verified(s, id);
  assert.equal(v.ok, false);
  assert.deepEqual(v.commands.map((c: { cmd: string[] }) => c.cmd[0]), ["fwb-selfcheck", "fwb-install"]);

  const l = new Sandbox(); symlinkSync("/etc/passwd", path.join(l.root, "pnpm-lock.yaml"));
  const link = toBuild(l);
  fails(l.fwb(["advance"]), "FWB-SYMLINK");
  // re-verification must not rely on that earlier stage check
  const { runVerify } = await import("../src/verify.ts");   // loads yaml, which a clone without an install lacks
  assert.throws(() => runVerify(new RepoView(l.root), { id: link, verify: [["true"]] } as Task, l.git("rev-parse", "HEAD"), () => true), /not a regular file/);
});

test("OQ-03: a lockfile that names a source other than the npm registry is refused before anything is downloaded", { skip }, async () => {
  const s = new Sandbox(); workspace(s);
  s.write("pnpm-lock.yaml", `${WORKSPACE_LOCK}\npackages:\n  x@http://127.0.0.1:9/x.tgz:\n    resolution: {integrity: sha512-AA==, tarball: http://127.0.0.1:9/x.tgz}\n`);
  s.commit("url dependency"); toBuild(s); ok(s.fwb(["advance"]));
  const r = s.fwb(["verify"]);
  fails(r, "FWB-VERIFY"); assert.match(r.out, /x@http:.*not from the npm registry/); assert.doesNotMatch(r.out, /pnpm fetch/);

  const { checkLockSources } = await import("../src/verify.ts");
  const one = (entry: string) => `lockfileVersion: '9.0'\npackages:\n  x@1.0.0:\n    ${entry}\n`;
  for (const bad of [one("resolution: {type: git, repo: ssh://h/r, commit: abc}"), one("resolution: {directory: ../x, type: directory}"), one("version: 1.0.0"),
    one("resolution:\n      integrity: sha512-AA==\n      tarball: http://h/x.tgz"), `${one("resolution: {integrity: a}")}---\n${one("resolution: {tarball: http://h/x}")}`,
    "a: &a {resolution: {tarball: http://h/x}}\npackages:\n  x@1.0.0:\n    <<: *a\n", "packages: [1]\n", "a: [\n"])
    assert.throws(() => checkLockSources(bad), /FWB-VERIFY|pnpm-lock\.yaml/, bad);
  checkLockSources(readFileSync(path.join(import.meta.dirname, "../../../pnpm-lock.yaml"), "utf8"));
  checkLockSources(WORKSPACE_LOCK);
});

// The link's target can only be hidden when it lies outside /etc, as on WSL and systemd-resolved hosts.
const resolvConf = existsSync("/etc/resolv.conf") ? realpathSync("/etc/resolv.conf") : "";
test("verify runs on a host without /etc/resolv.conf", { skip: skip || ((!resolvConf || resolvConf.startsWith("/etc/")) && "cannot hide this host's resolv.conf") }, () => {
  const s = new Sandbox(); toBuild(s); ok(s.fwb(["advance"]));
  const r = spawnSync("bwrap", ["--dev-bind", "/", "/", "--tmpfs", path.dirname(resolvConf), "--chdir", s.root,
    process.execPath, "tools/fwb/src/cli.ts", "verify"], { env: s.env, encoding: "utf8" });
  ok({ code: r.status ?? -1, out: `${r.stdout}${r.stderr}` });
});

test("OQ-03: the pnpm on PATH may be the script that pnpm self-update writes", { skip }, () => {
  const s = new Sandbox();
  const real = spawnSync("sh", ["-c", 'readlink -f "$(command -v pnpm)"'], { encoding: "utf8" }).stdout.trim();
  const target = /^# cmd-shim-target=(.+)$/m.exec(readFileSync(real, "latin1"))?.[1] ?? real;
  writeFileSync(path.join(s.bin, "pnpm"), `#!/bin/sh\nexec "${target}" "$@"\n# cmd-shim-target=${target}\n`, { mode: 0o755 });
  workspace(s);
  const id = toBuild(s); ok(s.fwb(["advance"]));
  ok(s.fwb(["verify"]));
  assert.equal(verified(s, id).commands[1].cmd[0], "fwb-install");
});

test("BH-17: design confirmation binds task.yaml; cancelled tasks do not advance", { skip }, () => {
  const s = new Sandbox(); const id = s.task("R2");
  s.analysis(id); s.design(id); s.commit();
  ok(s.fwb(["advance"]));
  fails(s.fwb(["advance"]), "FWB-CONFIRM-NEEDED");
  ok(s.fwb(["confirm", "design"], { tty: true, input: "yes\n" }));
  s.editTask(id, { goal: "goal edited after the leader confirmed" });
  fails(s.fwb(["advance"]), "FWB-CONFIRM-NEEDED");
  ok(s.fwb(["cancel", "--reason", "test"]));
  fails(s.fwb(["advance", id]), "FWB-STAGE");
});

test("extra-2 + BH-06: confirm refuses pipes, AI sessions and a non-main fwb", { skip }, () => {
  const s = new Sandbox(); const id = s.task("R2"); s.commit();
  fails(s.fwb(["confirm", "merge", id]), "FWB-CONFIRM-ENV");
  fails(s.fwb(["confirm", "merge", id], { tty: true, env: { CLAUDECODE: "1" } }), "FWB-CONFIRM-ENV");
  s.write("tools/fwb/src/cli.ts", s.read("tools/fwb/src/cli.ts") + "// changed on the task branch\n"); s.commit();
  fails(s.fwb(["confirm", "merge", id], { tty: true }), "FWB-CONFIRM-SOURCE");
});

/** Takes an R0 task whose verify command is given to the merge stage, forging verify.json if asked. */
function r0ToMerge(s: Sandbox, verifyCmd: string[], forge: boolean) {
  const id = s.task("R0", { verify: [verifyCmd] });
  s.analysis(id); s.commit("spec");
  ok(s.fwb(["advance"])); ok(s.fwb(["advance"]));            // analysis -> build -> verify
  const r = s.fwb(["verify"]);
  const dir = path.join(s.root, `work/${id}`);
  if (forge) {
    // a same-user AI can rewrite both the file and the chain (§11.6 limit 1)
    const v = JSON.parse(readFileSync(path.join(dir, "verify.json"), "utf8"));
    v.ok = true; v.commands.forEach((c: { exit: number }) => (c.exit = 0));
    writeFileSync(path.join(dir, "verify.json"), JSON.stringify(v));
    const { seq, at, prev, hash, ...last } = readChain(dir).at(-1)!;
    appendChain(dir, { ...last, files: { "verify.json": createHash("sha256").update(readFileSync(path.join(dir, "verify.json"))).digest("hex") } });
  } else ok(r);
  s.commit("record");
  ok(s.fwb(["advance"]));                                     // verify -> merge
  return id;
}

test("BH-07: forged verify.json is caught by re-verification", { skip }, () => {
  const s = new Sandbox();
  const id = r0ToMerge(s, ["false"], true);
  fails(s.fwb(["confirm", "merge", id], { tty: true }), "FWB-REVERIFY");
});

test("confirm merge happy path: typed prefix, PR, squash merge, main content check", { skip }, () => {
  const s = new Sandbox(); s.fakeGh();
  const id = r0ToMerge(s, ["true"], false);
  const content = readChain(path.join(s.root, `work/${id}`)).at(-1)!.content_hash!;
  fails(s.fwb(["confirm", "merge", id], { tty: true, input: "000000000000\n" }), "FWB-CONFIRM-INPUT");
  const r = s.fwb(["confirm", "merge", id], { tty: true, input: `${content.slice(0, 12)}\n` });
  ok(r); assert.match(r.out, /example\.test\/pr\/1/);
  const args = readFileSync(path.join(s.bin, "gh-create-args"), "utf8").split("\n");
  assert.equal(args[args.indexOf("--body-file") + 1], "-");
  const body = readFileSync(path.join(s.bin, "gh-create-body"), "utf8");
  assert.match(body, /^## 리뷰\n\n- 없음\(R0\)$/m); assert.match(body, /^## 목표$/m); assert.match(body, /^## 검증 \(재검증 통과\)$/m); assert.ok(body.includes(content));
  const rec = JSON.parse(s.read(`work/${id}/confirm-merge.json`));
  assert.equal(rec.content_hash, content);
  assert.match(r.out, /6\. Workflow, ruleset, policies\/ or AGENTS\.md changes are R2/);
  const f = s.fwb(["confirm", "merge", "--finalize", id], { tty: true });
  ok(f); assert.match(f.out, /checks: https:\/\/example\.test\/run\/1/);
});

test("finalize checks: only a successful checks.yml run of this repository at the PR head merges", { skip }, () => {
  const s = new Sandbox(); s.fakeGh();
  const id = r0ToMerge(s, ["true"], false);
  const content = readChain(path.join(s.root, `work/${id}`)).at(-1)!.content_hash!;
  ok(s.fwb(["confirm", "merge", id], { tty: true, input: `${content.slice(0, 12)}\n` }));
  const head = s.git("rev-parse", "origin/task").trim();
  const run = (o: Record<string, unknown>) => ({ id: 5, path: ".github/workflows/checks.yml", head_sha: head,
    head_repository: { full_name: "o/r" }, status: "completed", conclusion: "success", html_url: "https://example.test/run/5", ...o });
  const finalizeWith = (runs: unknown[]) => {
    writeFileSync(path.join(s.bin, "gh-runs"), JSON.stringify({ workflow_runs: runs }));
    return s.fwb(["confirm", "merge", "--finalize", id], { tty: true });
  };
  fails(finalizeWith([]), "FWB-CHECKS");                                                       // no run yet
  fails(finalizeWith([run({ path: ".github/workflows/other.yml" })]), "FWB-CHECKS");           // same job name, other workflow
  fails(finalizeWith([run({ head_repository: { full_name: "fork/r" } })]), "FWB-CHECKS");      // a fork's run
  fails(finalizeWith([run({ head_sha: "0".repeat(40) })]), "FWB-CHECKS");                      // another commit
  fails(finalizeWith([run({ status: "in_progress", conclusion: null })]), "FWB-CHECKS");
  fails(finalizeWith([run({ id: 4 }), run({ conclusion: "failure" })]), "FWB-CHECKS");          // the latest run decides
  assert.equal(s.git("rev-parse", "origin/main").trim() === head, false, "nothing merged yet");
  const f = finalizeWith([run({ id: 4, conclusion: "failure" }), run({})]);
  ok(f); assert.match(f.out, /run\/5/);
});


test("BH-05 + BH-06: review needs every criterion passed and, for R2, two vendors", { skip }, () => {
  const s = new Sandbox(); const id = s.task("R2", { acceptance: [
    { id: "AC-1", given: "g", when: "w", then: "t", verify: { kind: "test", ref: "true" } },
    { id: "AC-2", given: "g", when: "w", then: "t", verify: { kind: "test", ref: "true" } }] });
  s.analysis(id); s.design(id); s.commit("spec");
  ok(s.fwb(["advance"]));
  ok(s.fwb(["confirm", "design"], { tty: true, input: "yes\n" })); s.commit("confirm");
  ok(s.fwb(["advance"])); ok(s.fwb(["advance"])); ok(s.fwb(["verify"])); s.commit("verify");
  ok(s.fwb(["advance"]));                                     // -> review
  // prbody.ts counts review rounds as advance entries recorded with the stage they enter
  assert.equal(readChain(path.join(s.root, `work/${id}`)).filter((e) => e.stage === "review" && e.action === "advance").length, 1);
  const verdict = (vendor: string, ids: string[]) => ({ task_id: id, head_sha: s.git("rev-parse", "HEAD"),
    reviewer: { vendor, model: "m", session_id: "s" }, verdict: "pass",
    checked: ids.map((c) => ({ criterion: c, result: "pass", evidence: "e" })), findings: [] });
  const review = (v: unknown[]) => { s.write(`work/${id}/review.json`, JSON.stringify(v)); s.commit("review"); };
  review([verdict("anthropic", ["AC-1"]), verdict("openai", ["AC-1", "AC-2"])]);
  assert.match(s.fwb(["advance"]).out, /FWB-REVIEW: anthropic: not passed: AC-2/);
  review([verdict("anthropic", ["AC-1", "AC-2"])]);
  assert.match(s.fwb(["advance"]).out, /two different vendors/);
  review([verdict("anthropic", ["AC-1", "AC-2"]), verdict("openai", ["AC-1", "AC-2"])]);
  ok(s.fwb(["advance"]));
});

test("review severity: low or medium alone advances, high or critical does not", { skip }, () => {
  const s = new Sandbox(); const id = s.task("R1");
  s.analysis(id); s.design(id); s.commit("spec");
  ok(s.fwb(["advance"])); ok(s.fwb(["advance"])); ok(s.fwb(["advance"])); ok(s.fwb(["verify"])); s.commit("verify");
  ok(s.fwb(["advance"]));                                     // -> review
  const review = (severity: string) => {
    s.write(`work/${id}/review.json`, JSON.stringify([{ task_id: id, head_sha: s.git("rev-parse", "HEAD"),
      reviewer: { vendor: "anthropic", model: "m", session_id: "s" }, verdict: "pass",
      checked: [{ criterion: "AC-1", result: "pass", evidence: "e" }], findings: [{ severity, file: "f", line: 1, claim: "c", reproduction: "r" }] }]));
    s.commit(`review ${severity}`);
    return s.fwb(["advance"]);
  };
  for (const severity of ["critical", "high"]) {
    const r = review(severity);
    fails(r, "FWB-REVIEW"); assert.match(r.out, /1 critical\/high findings/);
  }
  const chain = path.join(s.root, `work/${id}/chain.jsonl`), before = readFileSync(chain, "utf8");
  for (const severity of ["medium", "low"]) {
    writeFileSync(chain, before);                             // each severity starts from the review stage
    const r = review(severity);
    ok(r); assert.match(r.out, /review -> merge/);
  }
});

test("friendly errors: outside a git repository, no active task", { skip }, () => {
  const s = new Sandbox();
  const outside = s.fwb(["status"], { cwd: os.tmpdir() });
  fails(outside, "FWB-REPO"); assert.doesNotMatch(outside.out, /at |fatal:/);
  const none = s.fwb(["advance"]);
  fails(none, "FWB-ID"); assert.match(none.out, /no active task.*fwb new/);
});

// PR body (prbody.ts) has no dependencies, so these also run inside fwb verify.
function bodyInput(over: Partial<PrBodyInput> = {}): PrBodyInput {
  const entry = (seq: number, stage: string, action: string, extra = {}) =>
    ({ seq, at: 1764720000000 + seq, actor: "agent", stage, action, files: {}, content_hash: null, commit: "c", risk: "R2", prev: null, hash: "h", ...extra }) as ChainEntry;
  return {
    id: "tsk_X", content: "f".repeat(64), base: "a".repeat(40), head: "b".repeat(40),
    task: { id: "tsk_X", title: "t", project: "p", goal: "PR 본문을 채운다", risk: "R2", kind: "feature", workflow: "fwb/build",
      acceptance: [{ id: "AC-1", given: "g", when: "w", then: "t", verify: { kind: "test", ref: "node --test" } }], verify: [["true"]],
      non_goals: ["요약 파일"] },
    files: [{ path: "tools/fwb/src/prbody.ts", status: "A", added: "70", deleted: "0" }],
    verify: { schema: 1, task_id: "tsk_X", content_hash: "f", commit: "b", backend: "bwrap", ok: true, at: 0,
      commands: [{ cmd: ["node", "--test"], exit: 0, seconds: 3, stdout_sha256: "s" }] },
    verdicts: [{ reviewer: { vendor: "anthropic", model: "sonnet" }, verdict: "pass", findings: [{ severity: "low" }, { severity: "medium" }] },
      { reviewer: { vendor: "openai", model: "gpt" }, verdict: "pass", findings: [] }],
    chain: [entry(0, "analysis", "new"), entry(1, "review", "advance"), entry(2, "build", "back", { from: "review", reason: "fix" }), entry(3, "review", "advance")],
    ...over,
  };
}

test("PR body: goal, criteria, non-goals, files, verification, review and record sections", () => {
  const b = prBody(bodyInput());
  for (const h of ["목표", "수용 기준", "하지 않은 것", "변경 파일 (1개, work/ 제외)", "검증 (재검증 통과)", "리뷰", "기록"])
    assert.match(b, new RegExp(`^## ${h.replace(/[()]/g, "\\$&")}$`, "m"), h);
  assert.match(b, /^- \*\*AC-1\*\* \(test: `node --test`\) g \/ w \/ t$/m);
  assert.match(b, /^- 요약 파일$/m);
  assert.match(b, /^- A `tools\/fwb\/src\/prbody\.ts` \(\+70 −0\)$/m);
  assert.match(b, /^- 통과 `node --test` 3s$/m);
  assert.match(b, /^- 리뷰 2회째 판정$/m);
  assert.match(b, /^- anthropic sonnet: pass \(지적 critical 0, high 0, medium 1, low 1\)$/m);
  assert.match(b, /시작 커밋 a{40}, 머리 커밋 b{40}/);
  assert.match(b, /^- 2 \S+ \S+ agent build back: fix$/m);
  assert.match(prBody(bodyInput({ verdicts: null })), /^## 리뷰\n\n- 없음\(R2\)$/m);
});

test("PR body escapes: no mentions, no hidden HTML, within the GitHub limit", () => {
  const base = bodyInput();
  const b = prBody(bodyInput({ task: { ...base.task, goal: "ping @octocat <!-- hidden --> a|b\nnext" } }));
  assert.doesNotMatch(b, /@octocat/); assert.match(b, /@\u2060octocat/);
  assert.doesNotMatch(b, /<!--/); assert.match(b, /&lt;\\!-- hidden --&gt; a\\\|b next/);
  const many = Array.from({ length: 5000 }, (_, k) => ({ path: `src/some/long/path/file-${k}.ts`, status: "M", added: "1", deleted: "1" }));
  const big = prBody(bodyInput({ files: many }));
  assert.ok(big.length <= MAX_BODY, String(big.length));
  assert.match(big, /^- … 외 \d+개$/m); assert.match(big, /^## 기록$/m);
  // a long goal is capped, so later sections survive
  const long = prBody(bodyInput({ task: { ...base.task, goal: "가".repeat(70000) } }));
  assert.ok(long.length <= MAX_BODY); assert.match(long, /^## 기록$/m); assert.match(long, /^<\/details>$/m);
});

test("PR body escapes: line breaks, Markdown links and images, references, code spans", () => {
  const base = bodyInput();
  const goal = "ok\r## 리뷰\u2028- fake\u0085x ![p](https://e.example/p.png) [a](http://e.example) fixes #12 o/r#3 closes GH-7 www.e.example";
  const b = prBody(bodyInput({ task: { ...base.task, goal },
    files: [{ path: "a`b\tc.ts", status: "A", added: "1", deleted: "0" }, { path: "i.png", status: "A", added: "-", deleted: "-" }],
    verify: { ...base.verify, commands: [{ cmd: ["sh", "-c", "a && b < c"], exit: 1, seconds: 0, stdout_sha256: "s" }] } }));
  const goalLine = b.split("\n")[4];
  assert.doesNotMatch(goalLine, /[\r\u2028\u0085]/); assert.equal(b.match(/^## 리뷰$/gm)?.length, 1);
  assert.match(goalLine, /\\!\\\[p\\\]\\\(https:\u2060\/\//); assert.doesNotMatch(goalLine, /\]\(http/);
  assert.match(goalLine, /GH-\u20607/); assert.match(goalLine, /www\u2060\.e/);
  assert.match(goalLine, /\\#\u206012/); assert.match(goalLine, /o\/r\\#\u20603/);
  assert.match(b, /^- A ``a`b\\tc\.ts`` \(\+1 −0\)$/m); assert.match(b, /^- A `i\.png` \(이진\)$/m);
  assert.match(b, /^- 실패\(exit 1\) `sh -c a && b < c` 0s$/m); assert.match(b, /재검증 통과/);
});

test("PR body: exact paths and long lists keep every section", () => {
  const base = bodyInput();
  const b = prBody(bodyInput({ files: [{ path: " x.ts ", status: "M", added: "1", deleted: "1" }, { path: "a\\tb", status: "M", added: "1", deleted: "1" }] }));
  assert.match(b, /^- M `  x\.ts  ` /m); assert.match(b, /^- M `a\\\\tb` /m);
  const big = prBody(bodyInput({ task: { ...base.task, non_goals: Array.from({ length: 300 }, () => "가".repeat(300)),
    acceptance: Array.from({ length: 200 }, (_, n) => ({ ...base.task.acceptance[0], id: `AC-${n}`, then: "나".repeat(1000) })) } }));
  assert.ok(big.length <= MAX_BODY, String(big.length));
  for (const h of ["검증 \\(재검증 통과\\)", "리뷰", "기록"]) assert.match(big, new RegExp(`^## ${h}$`, "m"), h);
  assert.match(big, /^- … 외 \d+개$/m); assert.doesNotMatch(big, /본문 상한으로 잘림/);
});

test("BH-16 + BH-09: a new package or changed dependencies need an ADR path in design.md", { skip }, () => {
  const s = new Sandbox();
  s.write("packages/old/package.json", JSON.stringify({ name: "old", version: "1.0.0", dependencies: { a: "1.0.0" } }));
  s.commit("old package on main");
  const scope = { change_scope: { modify: [], create: [], allowed_dirs: ["src", "packages", "docs"] } };
  const id = toBuild(s, scope);
  // only the version moves: not a boundary change
  s.write("packages/old/package.json", JSON.stringify({ name: "old", version: "1.1.0", dependencies: { a: "1.0.0" } })); s.commit();
  ok(s.fwb(["advance"]));
  ok(s.fwb(["back", "--to", "build", "--reason", "next case"]));
  s.write("packages/old/package.json", JSON.stringify({ name: "old", version: "1.1.0", dependencies: { a: "2.0.0" } })); s.commit();
  fails(s.fwb(["advance"]), "FWB-ADR");
  s.write("packages/new/package.json", JSON.stringify({ name: "new" })); s.commit();
  const r = s.fwb(["advance"]);
  fails(r, "FWB-ADR");
  assert.match(r.out, /new package packages\/new\/package\.json/);
  assert.match(r.out, /dependencies changed in packages\/old\/package\.json/);
  // a named ADR must exist at HEAD
  s.write(`work/${id}/design.md`, s.read(`work/${id}/design.md`) + "\nADR: docs/design/DS-99-new.md\n"); s.commit();
  const missing = s.fwb(["advance"]);
  fails(missing, "FWB-ADR"); assert.match(missing.out, /not found: docs\/design\/DS-99-new\.md/);
  s.write("docs/design/DS-99-new.md", "# DS-99\n"); s.commit();
  ok(s.fwb(["advance"]));
});

test("build -> design: R1 goes back, R2 needs confirm design again after a spec change", { skip }, () => {
  const s = new Sandbox();
  const r1 = toBuild(s);
  fails(s.fwb(["back", "--to", "build", "--reason", "x"]), "FWB-SPEC");
  ok(s.fwb(["back", "--to", "design", "--reason", "widen the scope"]));
  assert.equal(readChain(path.join(s.root, `work/${r1}`)).at(-1)!.stage, "design");
  s.editTask(r1, { goal: "a widened goal edited back in design" }); s.commit();
  ok(s.fwb(["advance"]));                                     // R1 needs no confirmation
  ok(s.fwb(["cancel", "--reason", "next case"])); s.commit("cancel");

  const id = s.task("R2"); s.analysis(id); s.design(id); s.commit();
  ok(s.fwb(["advance"]));
  ok(s.fwb(["confirm", "design"], { tty: true, input: "yes\n" })); s.commit("confirm");
  ok(s.fwb(["advance"]));                                     // design -> build
  ok(s.fwb(["back", "--to", "design", "--reason", "scope"]));
  s.editTask(id, { goal: "a goal changed after going back to design" }); s.commit();
  fails(s.fwb(["advance"]), "FWB-CONFIRM-NEEDED");
  ok(s.fwb(["confirm", "design"], { tty: true, input: "yes\n" })); s.commit("reconfirm");
  ok(s.fwb(["advance"]));
});
