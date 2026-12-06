// W0-8: after-merge retro, the feedback ledger, and the retro exception to the record scope (DS-02 OQ-05, 5.10).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { appendChain, readChain } from "../src/chain.ts";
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
const sha = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex");

/** A task whose chain ends with confirm-merge, as confirm merge leaves it (the real path is tested in fwb.test.ts).
 *  push=true lands it on origin/main as a squash merge would. */
function mergedTask(s: Sandbox, push: boolean): string {
  const id = s.task("R0"); s.analysis(id); s.commit("spec");
  const dir = path.join(s.root, `work/${id}`);
  s.write(`work/${id}/confirm-merge.json`, "{}\n");
  appendChain(dir, { actor: "leader", stage: "merge", action: "confirm-merge", files: { "confirm-merge.json": sha(path.join(dir, "confirm-merge.json")) },
    content_hash: null, commit: s.git("rev-parse", "HEAD"), risk: "R0" });
  s.commit("confirm merge");
  if (push) { s.git("push", "-q", "origin", "HEAD:main"); s.git("fetch", "-q", "origin"); }
  return id;
}

/** A new R1 task on a branch from origin/main, in build. */
function nextTask(s: Sandbox, branch = "next"): string {
  s.git("checkout", "-q", "-b", branch, "origin/main");
  const r = s.fwb(["new", "--risk", "R1", "--title", "next"]); ok(r);
  const id = r.out.trim();
  s.editTask(id, { goal: "carry retros", verify: [["true"]], change_scope: { modify: [], create: [], allowed_dirs: ["src"] },
    acceptance: [{ id: "AC-1", given: "g", when: "w", then: "t", verify: { kind: "test", ref: "true" } }] });
  s.analysis(id); s.design(id); s.commit("spec");
  ok(s.fwb(["advance", id])); ok(s.fwb(["advance", id])); s.commit("to build");
  return id;
}

const RETRO = (cands: string) => `# 회고\n\n## 실제 시간\n\n- 1시간\n\n## 잘못된 점\n\n- 없음\n\n## 개선 후보\n\n${cands}\n`;

test("AC-1: fwb retro starts only for a task merged into origin/main", { skip }, () => {
  const s = new Sandbox();
  const merged = mergedTask(s, true);
  s.git("checkout", "-q", "-b", "other", "task");
  const unmerged = mergedTask(s, false);
  const inReview = s.task("R0"); s.commit();
  nextTask(s);
  fails(s.fwb(["retro"]), "FWB-ID");
  fails(s.fwb(["retro", inReview]), "FWB-ID");                       // not on this branch at all
  s.git("checkout", "-q", "other");
  fails(s.fwb(["retro", unmerged]), "FWB-STAGE");                     // confirm-merge, but not on origin/main
  s.git("checkout", "-q", "next");
  const r = s.fwb(["retro", merged]); ok(r);
  const text = s.read(`work/${merged}/retro.md`);
  assert.match(text, /^## 실제 시간$/m); assert.match(text, /^## 개선 후보$/m);
  assert.match(text, /벽시계 [\d.]+시간/); assert.match(text, /리뷰 실행 0회, 리뷰 뒤 되돌림 0회, 그 밖의 되돌림 0회/);
  const last = readChain(path.join(s.root, `work/${merged}`)).at(-1)!;
  assert.equal(last.stage, "retro"); assert.equal(last.action, "retro");
  fails(s.fwb(["retro", merged]), "FWB-STAGE");                       // already started
});

test("AC-2: retro -> done moves candidates into the ledger; bad retros change nothing", { skip }, () => {
  const s = new Sandbox();
  const a = mergedTask(s, true), b = mergedTask(s, true);
  nextTask(s);
  ok(s.fwb(["retro", a]));
  s.write(`work/${a}/retro.md`, RETRO("- [하네스] 2 리뷰 입력 목록을 손으로 비교했다\n- [운영] 1 메모가 흩어졌다"));
  ok(s.fwb(["advance", a]));
  let ledger = s.read("work/feedback.jsonl").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(ledger.map((e) => [e.id, e.category, e.impact, e.repeat, e.status, e.refs]),
    [["FB-0001", "harness", 2, 1, "open", [a]], ["FB-0002", "ops", 1, 1, "open", [a]]]);
  const done = readChain(path.join(s.root, `work/${a}`)).at(-1)!;
  assert.equal(done.stage, "done");
  assert.equal(done.files["feedback.jsonl"], sha(path.join(s.root, "work/feedback.jsonl")));
  assert.equal(done.files["retro.md"], sha(path.join(s.root, `work/${a}/retro.md`)));

  ok(s.fwb(["feedback", "set", "FB-0002", "--status", "dropped", "--outcome", "메모를 한곳으로 모음"]));
  ok(s.fwb(["retro", b]));
  const before = sha(path.join(s.root, "work/feedback.jsonl"));
  for (const [bad, why] of [[RETRO("- 분류 없는 줄"), /line \d+/], [RETRO("- FB-0099 없는 항목"), /FB-0099/],
    [RETRO("- [하네스] 4 영향 범위 밖"), /line \d+/], [RETRO("- [constructor] 2 상속 속성 이름"), /line \d+/], ["# 회고\n\n## 개선 후보\n\n없음\n", /lacks sections: 실제 시간, 잘못된 점/]] as const) {
    s.write(`work/${b}/retro.md`, bad);
    const r = s.fwb(["advance", b]); fails(r, "FWB-RETRO"); assert.match(r.out, why);
    assert.equal(sha(path.join(s.root, "work/feedback.jsonl")), before);
    assert.equal(readChain(path.join(s.root, `work/${b}`)).at(-1)!.stage, "retro");
  }
  s.write(`work/${b}/retro.md`, RETRO("<!-- 예: - [하네스] 2 설명 -->\n- FB-0001 또 손으로 비교했다\n- FB-0002 또 흩어졌다"));
  ok(s.fwb(["advance", b]));
  ledger = s.read("work/feedback.jsonl").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(ledger.map((e) => [e.id, e.repeat, e.status, e.refs]), [["FB-0001", 2, "open", [a, b]], ["FB-0002", 2, "open", [a, b]]]);
  fails(s.fwb(["advance", b]), "FWB-STAGE");                          // done
});

test("AC-3: a branch may carry a merged task's retro, and nothing else of another task", { skip }, () => {
  const s = new Sandbox();
  s.write("work/feedback.jsonl", JSON.stringify({ id: "FB-0001", source: "retro", refs: [], category: "ops", impact: 1, repeat: 1,
    status: "open", summary: "on main", success_signal: null, check_date: null, outcome: null, at: 0 }) + "\n");
  const merged = mergedTask(s, true);
  s.git("checkout", "-q", "-b", "other", "task");
  const unmerged = s.task("R0"); s.commit("spec");
  ok(s.fwb(["cancel", "--reason", "never merged", unmerged])); s.commit("cancel"); s.git("push", "-q", "origin", "HEAD:main"); s.git("fetch", "-q", "origin");
  const next = nextTask(s);
  ok(s.fwb(["retro", merged]));
  s.write(`work/${merged}/retro.md`, RETRO("- [지식] 3 회고를 둘 곳이 없었다"));
  ok(s.fwb(["advance", merged]));
  s.write("src/a.txt", "changed\n"); s.commit("work and retro");
  const r = s.fwb(["advance"]);                                       // no ID: picks the build task, not the retro one
  ok(r); assert.match(r.out, new RegExp(`${next}: build -> verify`));
  ok(s.fwb(["verify", next]));
  s.commit("verify");
  ok(s.fwb(["back", "--to", "build", "--reason", "try bad changes", next])); s.commit("back");

  const tryChange = (edit: () => void) => {
    edit(); s.commit("bad");
    const r = s.fwb(["advance", next]);
    s.git("reset", "-q", "--hard", "HEAD~1");
    return r;
  };
  fails(tryChange(() => s.write(`work/${merged}/task.yaml`, s.read(`work/${merged}/task.yaml`) + "# edited\n")), "FWB-PATH");
  fails(tryChange(() => {                                             // rewrite an old entry, keep the links valid
    const f = `work/${merged}/chain.jsonl`;
    s.write(f, s.read(f).replace('"risk":"R0"', '"risk":"R1"'));
  }), "FWB-PATH");
  fails(tryChange(() => {                                             // append a non-retro entry
    appendChain(path.join(s.root, `work/${merged}`), { actor: "agent", stage: "build", action: "back", files: {}, content_hash: null, commit: "x", risk: "R0" });
  }), "FWB-PATH");
  fails(tryChange(() => {                                             // a task that never went through confirm merge
    appendChain(path.join(s.root, `work/${unmerged}`), { actor: "agent", stage: "retro", action: "retro", files: {}, content_hash: null, commit: "x", risk: "R0" });
  }), "FWB-PATH");
  fails(tryChange(() => s.write(`work/${merged}/retro.md`, s.read(`work/${merged}/retro.md`) + "- 나중에 덧붙임\n")), "FWB-PATH");
  fails(tryChange(() => s.write("work/feedback.jsonl", s.read("work/feedback.jsonl").split("\n").slice(1).join("\n"))), "FWB-PATH");   // FB-0001 from main disappears
  ok(s.fwb(["advance", next]));
});

test("AC-4: fwb feedback lists by impact x repeat and guards status changes", { skip }, () => {
  const s = new Sandbox();
  const e = (id: string, impact: number, repeat: number, status: string, at: number) =>
    JSON.stringify({ id, source: "retro", refs: [], category: "harness", impact, repeat, status, summary: `s${id}`,
      success_signal: null, check_date: null, outcome: null, at });
  s.write("work/feedback.jsonl", [e("FB-0001", 1, 2, "open", 1), e("FB-0002", 3, 1, "working", 2), e("FB-0003", 2, 1, "open", 0),
    e("FB-0004", 3, 3, "closed", 3), e("FB-0005", 3, 3, "dropped", 4), e("FB-0006", 2, 3, "checking", 5)].join("\n") + "\n");
  const r = s.fwb(["feedback"]); ok(r);
  assert.deepEqual(r.out.trim().split("\n").map((l) => l.slice(0, 7)), ["FB-0006", "FB-0002", "FB-0003", "FB-0001"]);
  const before = s.read("work/feedback.jsonl");
  fails(s.fwb(["feedback", "set", "FB-0001", "--status", "working", "--signal", "재발 0"]), "FWB-FEEDBACK");
  fails(s.fwb(["feedback", "set", "FB-0001", "--status", "working", "--signal", "재발 0", "--check-date", "12/20"]), "FWB-FEEDBACK");
  fails(s.fwb(["feedback", "set", "FB-0001", "--status", "working", "--signal", "재발 0", "--check-date", "2026-02-31"]), "FWB-FEEDBACK");
  fails(s.fwb(["feedback", "set", "FB-0001", "--status", "working", "--signal", "재발 0", "--check-date", "2026-13-01"]), "FWB-FEEDBACK");
  fails(s.fwb(["feedback", "set", "FB-0001", "--status", "closed"]), "FWB-FEEDBACK");
  fails(s.fwb(["feedback", "set", "FB-0001", "--status", "done"]), "FWB-FEEDBACK");
  fails(s.fwb(["feedback", "set", "FB-0099", "--status", "open"]), "FWB-FEEDBACK");
  assert.equal(s.read("work/feedback.jsonl"), before);
  ok(s.fwb(["feedback", "set", "FB-0001", "--status", "working", "--signal", "재발 0", "--check-date", "2026-12-20"]));
  ok(s.fwb(["feedback", "set", "FB-0001", "--status", "closed", "--outcome", "효과를 잴 수 없음"]));
  fails(s.fwb(["feedback", "set", "FB-0001", "--status", "working"]), "FWB-FEEDBACK");   // old signal and date do not count
  const f1 = JSON.parse(s.read("work/feedback.jsonl").split("\n")[0]);
  assert.deepEqual([f1.status, f1.success_signal, f1.check_date, f1.outcome], ["closed", "재발 0", "2026-12-20", "효과를 잴 수 없음"]);
});
