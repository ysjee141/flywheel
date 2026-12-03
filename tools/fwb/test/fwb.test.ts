// BH-01~04, 06(source), 07, 08, 10, 12, 15, 17 and extra-1, extra-2 (DS-02 10, 12 steps 1-5).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { appendChain, readChain, type ChainEntry } from "../src/chain.ts";
import { MAX_BODY, prBody, type PrBodyInput } from "../src/prbody.ts";
import type { Sandbox as SandboxT } from "./helpers.ts";

// fwb verify runs in a clean clone without node_modules, so these end-to-end tests skip there (like the
// sandbox contract tests); run them on the host with `node --test tools/fwb/test/`.
let Sandbox: typeof SandboxT, skip: string | false = false;
try { ({ Sandbox } = await import("./helpers.ts")); } catch (e) { skip = `needs node_modules: ${(e as Error).message.split("\n")[0]}`; }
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
  const r = s.fwb(["verify"]); ok(r);
  const v = JSON.parse(s.read(`work/${id}/verify.json`));
  assert.equal(v.ok, true);
  assert.deepEqual(v.commands.map((c: { cmd: string[]; exit: number }) => [c.cmd[0], c.exit]), [["fwb-selfcheck", 0], ["node", 0]]);
  assert.equal(existsSync(marker), false, "hook ran");
  assert.ok(existsSync(os.homedir()));
  s.commit("record");
  ok(s.fwb(["advance"]));                                     // verify -> review
  s.write("src/b.txt", "changed\n"); s.commit();
  fails(s.fwb(["advance"]), "FWB-STALE");
  assert.equal(readChain(path.join(s.root, `work/${id}`)).at(-1)!.stage, "verify");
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
  const args = readFileSync(path.join(s.bin, "gh-create-args"), "utf8").split("\0");
  const body = args[args.indexOf("--body") + 1];
  assert.match(body, /^## 목표$/m); assert.match(body, /^## 검증 \(재검증 통과\)$/m); assert.ok(body.includes(content));
  const rec = JSON.parse(s.read(`work/${id}/confirm-merge.json`));
  assert.equal(rec.content_hash, content);
  const f = s.fwb(["confirm", "merge", "--finalize", id], { tty: true });
  ok(f); assert.match(f.out, /checks: none/);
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
  assert.doesNotMatch(b, /<!--/); assert.match(b, /&lt;!-- hidden --&gt; a\|b next/);
  const many = Array.from({ length: 5000 }, (_, k) => ({ path: `src/some/long/path/file-${k}.ts`, status: "M", added: "1", deleted: "1" }));
  const big = prBody(bodyInput({ files: many }));
  assert.ok(big.length <= MAX_BODY, String(big.length));
  assert.match(big, /^- … 외 \d+개$/m); assert.match(big, /^## 기록$/m);
  assert.ok(prBody(bodyInput({ task: { ...base.task, goal: "x".repeat(70000) } })).length <= MAX_BODY);
});
