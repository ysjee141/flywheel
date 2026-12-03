// PR body for fwb confirm merge (tools/fwb/src/prbody.ts). No dependencies, so this also runs inside fwb verify.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChainEntry } from "../src/chain.ts";
import { MAX_BODY, prBody, type PrBodyInput } from "../src/prbody.ts";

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
