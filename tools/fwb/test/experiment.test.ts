// BH-11: experiment mode (DS-02 5.9) and carrying a finished experiment's record on a later task's branch.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { appendChain, readChain, type Stage } from "../src/chain.ts";
import type { Sandbox as SandboxT } from "./helpers.ts";

const noDeps = !existsSync(path.join(import.meta.dirname, "../node_modules/yaml/package.json"));
const skip = noDeps && "needs tools/fwb/node_modules (not in fwb verify's clean clone)";
const Sandbox: typeof SandboxT = noDeps ? (undefined as unknown as typeof SandboxT) : (await import("./helpers.ts")).Sandbox;
type Sandbox = SandboxT;

const fails = (r: { code: number; out: string }, rule: string) => {
  assert.notEqual(r.code, 0, r.out);
  assert.match(r.out, new RegExp(`(^|\\s)${rule}:`, "m"), r.out);
};
const ok = (r: { code: number; out: string }) => assert.equal(r.code, 0, r.out);
const stage = (s: Sandbox, id: string) => readChain(path.join(s.root, `work/${id}`)).at(-1)!.stage;

const HYPOTHESIS = "## 가설\n\n캐시가 빠르다\n\n## 통과 조건\n\n- p95 300ms 이하\n\n## 방법\n\n100회 잰다\n";
const RESULT = "## 결과\n\np95 210ms\n\n## 근거\n\n로그\n";
const RETRO = "# 회고\n\n## 실제 시간\n\n- 1시간\n\n## 잘못된 점\n\n- 없음\n\n## 개선 후보\n\n- [하네스] 1 실험에서 나온 항목\n";

/** A new experiment with a filled-in goal, in the hypothesis stage. */
function experiment(s: Sandbox): string {
  const r = s.fwb(["new", "--experiment", "--risk", "R1", "--title", "cache experiment"]); ok(r);
  const id = r.out.trim();
  s.editTask(id, { goal: "measure whether the cache is fast enough" });
  return id;
}
/** An experiment taken to the verdict stage. */
function toVerdict(s: Sandbox): string {
  const id = experiment(s);
  s.write(`work/${id}/hypothesis.md`, HYPOTHESIS); ok(s.fwb(["advance", id]));
  s.write(`work/${id}/result.md`, RESULT); ok(s.fwb(["advance", id]));
  assert.equal(stage(s, id), "verdict");
  return id;
}
const judge = (s: Sandbox, id: string, flag = "--pass") => s.fwb(["confirm", "verdict", flag, id], { tty: true, input: "yes\n" });

test("AC-1: hypothesis.md needs every section and a pass condition", { skip }, () => {
  const s = new Sandbox(); const id = experiment(s);
  assert.equal(stage(s, id), "hypothesis");
  assert.match(s.read(`work/${id}/task.yaml`), /^mode: experiment$/m);
  fails(s.fwb(["advance"]), "FWB-ARTIFACT");
  for (const bad of [
    HYPOTHESIS.replace("## 방법", "## 다른 절"),
    HYPOTHESIS.replace("- p95 300ms 이하", ""),
    HYPOTHESIS.replace("- p95 300ms 이하", "<!-- 여기에\n쓴다 -->"),
    HYPOTHESIS.replace("## 통과 조건\n\n- p95 300ms 이하", "<!--\n## 통과 조건\n\n- p95 300ms 이하\n-->"),
    HYPOTHESIS.replace("## 가설", "<!-- ## 가설 -->\n<!--\n## 가설\n-->"),
    HYPOTHESIS.replace("## 방법", "<!-- 닫지 않은 주석\n## 방법"),
  ]) {
    s.write(`work/${id}/hypothesis.md`, bad);
    fails(s.fwb(["advance"]), "FWB-ARTIFACT");
  }
  // a condition under a sub-heading counts; a sub-heading alone does not
  s.write(`work/${id}/hypothesis.md`, HYPOTHESIS.replace("- p95 300ms 이하", "### 지연"));
  fails(s.fwb(["advance"]), "FWB-ARTIFACT");
  s.write(`work/${id}/hypothesis.md`, HYPOTHESIS.replace("- p95", "### 지연\n\n- p95"));
  ok(s.fwb(["advance"])); assert.equal(stage(s, id), "test");
});

test("AC-1: result.md ends the test stage", { skip }, () => {
  const s = new Sandbox(); const id = experiment(s);
  s.write(`work/${id}/hypothesis.md`, HYPOTHESIS); ok(s.fwb(["advance"]));
  fails(s.fwb(["advance"]), "FWB-ARTIFACT");
  for (const bad of ["## 결과\n", "## 결과\n\n<!--\n## 근거\n-->\n"]) {
    s.write(`work/${id}/result.md`, bad);
    fails(s.fwb(["advance"]), "FWB-ARTIFACT");
  }
  fails(s.fwb(["back", "--to", "design", "--reason", "x"]), "FWB-STAGE");
  s.write(`work/${id}/result.md`, RESULT);
  ok(s.fwb(["advance"])); assert.equal(stage(s, id), "verdict");
});

test("AC-1: task.yaml's mode must match how the task was created", { skip }, () => {
  const s = new Sandbox();
  const normal = s.task("R1"); ok(s.fwb(["spec", "check", normal]));
  s.editTask(normal, { mode: "experiment" });
  fails(s.fwb(["spec", "check", normal]), "FWB-SPEC");
  s.editTask(normal, { mode: "other" });
  fails(s.fwb(["spec", "check", normal]), "FWB-SPEC");
  const id = experiment(s); ok(s.fwb(["spec", "check", id]));
  s.editTask(id, { mode: undefined });
  fails(s.fwb(["spec", "check", id]), "FWB-SPEC");
});

test("BH-11: no retro without the leader's verdict; bad confirms leave no trace", { skip }, () => {
  const s = new Sandbox(); const id = toVerdict(s);
  fails(s.fwb(["advance", id]), "FWB-CONFIRM-NEEDED");
  fails(s.fwb(["retro", id]), "FWB-STAGE");
  const chain = s.read(`work/${id}/chain.jsonl`);
  fails(s.fwb(["confirm", "verdict", "--pass", id], { input: "yes\n" }), "FWB-CONFIRM-ENV");
  fails(s.fwb(["confirm", "verdict", "--pass", id], { tty: true, input: "yes\n", env: { CLAUDECODE: "1" } }), "FWB-CONFIRM-ENV");
  fails(s.fwb(["confirm", "verdict", id], { tty: true, input: "yes\n" }), "FWB-SPEC");
  fails(s.fwb(["confirm", "verdict", "--pass", "--fail", id], { tty: true, input: "yes\n" }), "FWB-SPEC");
  fails(s.fwb(["confirm", "verdict", "--pass", id], { tty: true, input: "no\n" }), "FWB-CONFIRM-INPUT");
  const early = experiment(s);
  fails(judge(s, early), "FWB-STAGE");
  s.write("tools/fwb/src/cli.ts", s.read("tools/fwb/src/cli.ts") + "// changed by the experiment\n");
  fails(judge(s, id), "FWB-CONFIRM-SOURCE");
  assert.equal(s.read(`work/${id}/chain.jsonl`), chain);
  assert.ok(!existsSync(path.join(s.root, `work/${id}/confirm-verdict.json`)));
});

for (const flag of ["--pass", "--fail"])
  test(`AC-2: ${flag} verdict leads through retro to done`, { skip }, () => {
    const s = new Sandbox(); const id = toVerdict(s);
    ok(judge(s, id, flag));
    const rec = JSON.parse(s.read(`work/${id}/confirm-verdict.json`));
    assert.equal(rec.verdict, flag.slice(2));
    const last = readChain(path.join(s.root, `work/${id}`)).at(-1)!;
    assert.equal(last.action, "confirm-verdict"); assert.equal(last.actor, "leader");
    fails(judge(s, id, flag), "FWB-STAGE");                           // one verdict only
    fails(s.fwb(["advance"]), "FWB-ID");                              // a judged experiment no longer counts as active
    ok(s.fwb(["retro", id]));
    assert.match(s.read(`work/${id}/retro.md`), new RegExp(`판정 ${flag.slice(2)}`));
    s.write(`work/${id}/retro.md`, RETRO);
    ok(s.fwb(["advance", id])); assert.equal(stage(s, id), "done");
    assert.match(s.read("work/feedback.jsonl"), /실험에서 나온 항목/);
    ok(s.fwb(["doctor", id]));
  });

test("AC-3: hypothesis, spec and result are frozen once used", { skip }, () => {
  const s = new Sandbox(); const id = experiment(s);
  s.write(`work/${id}/hypothesis.md`, HYPOTHESIS); ok(s.fwb(["advance"]));
  s.write(`work/${id}/result.md`, RESULT);
  const task = s.read(`work/${id}/task.yaml`);
  const edits: [string, string, string][] = [["hypothesis.md", HYPOTHESIS, HYPOTHESIS.replace("300ms", "900ms")], ["task.yaml", task, task + "# later\n"]];
  const refused = (run: () => { code: number; out: string }, extra: [string, string, string][] = []) => {
    for (const [f, good, bad] of [...edits, ...extra]) {
      s.write(`work/${id}/${f}`, bad); fails(run(), "FWB-SPEC-FROZEN"); s.write(`work/${id}/${f}`, good);
    }
  };
  refused(() => s.fwb(["advance"]));
  ok(s.fwb(["advance"]));
  const result: [string, string, string] = ["result.md", RESULT, RESULT.replace("210ms", "110ms")];
  refused(() => judge(s, id), [result]);
  ok(judge(s, id));
  const verdict = s.read(`work/${id}/confirm-verdict.json`);
  refused(() => s.fwb(["retro", id]), [result, ["confirm-verdict.json", verdict, verdict.replace('"pass"', '"fail"')]]);
  rmSync(path.join(s.root, `work/${id}/result.md`));
  fails(s.fwb(["retro", id]), "FWB-SPEC-FROZEN");
});

/** Runs an experiment on its own branch, then starts a normal task in build on a branch from origin/main. */
function carrier(s: Sandbox, until: "verdict" | "judged" | "done" = "done"): { exp: string; next: string } {
  s.git("checkout", "-q", "-b", "exp", "origin/main");
  s.write("src/probe.txt", "experiment code\n");
  const exp = toVerdict(s);
  if (until !== "verdict") ok(judge(s, exp));
  s.commit("experiment");
  s.git("checkout", "-q", "-b", "next", "origin/main");
  const next = s.task("R1", { change_scope: { modify: [], create: [], allowed_dirs: ["lib"] } });
  s.analysis(next); s.design(next); s.commit("spec");
  ok(s.fwb(["advance", next])); ok(s.fwb(["advance", next]));
  s.git("checkout", "-q", "exp", "--", `work/${exp}`);
  if (until === "done") { ok(s.fwb(["retro", exp])); s.write(`work/${exp}/retro.md`, RETRO); ok(s.fwb(["advance", exp])); }
  s.commit("carry the record");
  return { exp, next };
}

test("AC-4: a finished experiment's record rides on another task", { skip }, () => {
  const s = new Sandbox(); const { next } = carrier(s);
  ok(s.fwb(["advance", next])); assert.equal(stage(s, next), "verify");
});

test("AC-4: the experiment's code does not", { skip }, () => {
  const s = new Sandbox(); const { next } = carrier(s);
  s.git("checkout", "-q", "exp", "--", "src/probe.txt"); s.commit("code too");
  fails(s.fwb(["advance", next]), "FWB-PATH");
});

for (const until of ["verdict", "judged"] as const)
  test(`AC-4: a record that stops at ${until} is refused`, { skip }, () => {
    const s = new Sandbox(); const { next } = carrier(s, until);
    fails(s.fwb(["advance", next]), "FWB-PATH");
  });

test("AC-4: a broken, altered, incomplete or padded record is refused", { skip }, () => {
  const s = new Sandbox(); const { exp, next } = carrier(s);
  const dir = `work/${exp}`, good = s.git("rev-parse", "HEAD");
  const cases: Record<string, () => void> = {
    "broken chain": () => s.write(`${dir}/chain.jsonl`, s.read(`${dir}/chain.jsonl`).replace('"actor":"leader"', '"actor":"agent"')),
    "unparsable chain": () => s.write(`${dir}/chain.jsonl`, "{\n"),
    "altered result": () => s.write(`${dir}/result.md`, RESULT + "more\n"),
    "altered retro": () => s.write(`${dir}/retro.md`, RETRO + "more\n"),
    "missing file": () => rmSync(path.join(s.root, dir, "result.md")),
    "extra file": () => s.write(`${dir}/probe.ts`, "code\n"),
    "nested file": () => s.write(`${dir}/sub/result.md`, RESULT),
  };
  for (const [name, edit] of Object.entries(cases)) {
    edit(); s.commit(name);
    const r = s.fwb(["advance", next]);
    assert.notEqual(r.code, 0, name); assert.match(r.out, /FWB-PATH:/, `${name}: ${r.out}`);
    s.git("reset", "-q", "--hard", good);
  }
  ok(s.fwb(["advance", next]));
});

test("AC-4: a record already at base and a normal task's record stay closed", { skip }, () => {
  const s = new Sandbox(); const { exp } = carrier(s);
  s.git("push", "-q", "origin", "HEAD:main"); s.git("fetch", "-q", "origin");
  s.git("checkout", "-q", "-b", "later", "origin/main");
  const later = s.task("R1"); s.analysis(later); s.design(later); s.commit("spec");
  ok(s.fwb(["advance", later])); ok(s.fwb(["advance", later])); s.commit("to build");
  const at = s.git("rev-parse", "HEAD");
  s.write(`work/${exp}/result.md`, RESULT + "rewritten\n"); s.commit("rewrite history");
  fails(s.fwb(["advance", later]), "FWB-PATH");
  s.git("reset", "-q", "--hard", at);
  s.task("R0"); s.commit("another task's record");
  fails(s.fwb(["advance", later]), "FWB-PATH");
});

/** Writes a record whose files all match its chain, so each case below breaks exactly one condition. */
function forge(s: Sandbox, id: string, o: { first?: Stage; judge?: "leader" | "agent"; last?: Stage } = {}) {
  const files: Record<string, string> = {};
  for (const f of ["task.yaml", "hypothesis.md", "result.md", "confirm-verdict.json", "retro.md"]) {
    s.write(`work/${id}/${f}`, `${f}\n`);
    files[f] = createHash("sha256").update(`${f}\n`).digest("hex");
  }
  const add = (actor: "agent" | "leader", stage: Stage, action: string) =>
    appendChain(path.join(s.root, `work/${id}`), { actor, stage, action, files, content_hash: null, commit: s.git("rev-parse", "HEAD"), risk: "R1" });
  add("agent", o.first ?? "hypothesis", "new"); add(o.judge ?? "leader", "verdict", "confirm-verdict"); add("agent", o.last ?? "done", "advance");
}

const FORGED = "tsk_01M9YTY5MM8XRQB0Q1SF1B4CZM";
function inBuild(s: Sandbox): string {
  const id = s.task("R1"); s.analysis(id); s.design(id); s.commit("spec");
  ok(s.fwb(["advance", id])); ok(s.fwb(["advance", id])); s.commit("to build");
  return id;
}

test("AC-4: each record condition holds on its own", { skip }, () => {
  const s = new Sandbox(); const next = inBuild(s);
  const at = s.git("rev-parse", "HEAD"), id = FORGED, chain = `work/${id}/chain.jsonl`;
  const refused = (msg: RegExp, make: () => void) => {
    make(); s.commit("record");
    const r = s.fwb(["advance", next]); fails(r, "FWB-PATH"); assert.match(r.out, msg);
    s.git("reset", "-q", "--hard", at);
  };
  refused(/only a finished experiment/, () => forge(s, id, { first: "analysis" }));
  refused(/no verdict or is not done/, () => forge(s, id, { judge: "agent" }));
  refused(/no verdict or is not done/, () => forge(s, id, { last: "retro" }));
  refused(/chain is broken/, () => { forge(s, id); s.write(chain, s.read(chain).replace('"risk":"R1"', '"risk":"R0"')); });
  forge(s, id); s.commit("record");
  ok(s.fwb(["advance", next]));                                       // the control: nothing broken
});

test("AC-4: a record at base stays closed even when extended consistently", { skip }, () => {
  const s = new Sandbox(), id = FORGED;
  forge(s, id); s.commit("record");
  const later = inBuild(s);
  s.write(`work/${id}/result.md`, "rewritten\n");
  appendChain(path.join(s.root, `work/${id}`), { actor: "agent", stage: "done", action: "advance", content_hash: null, risk: "R1",
    files: { "result.md": createHash("sha256").update("rewritten\n").digest("hex") }, commit: s.git("rev-parse", "HEAD") });
  s.commit("rewrite");
  const r = s.fwb(["advance", later]); fails(r, "FWB-PATH"); assert.match(r.out, /already at base/);
});
