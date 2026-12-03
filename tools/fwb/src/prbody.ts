// PR body for fwb confirm merge, built only from the task's records (task.yaml, re-verification,
// review.json, chain) and git. No agent- or model-written summary goes in (leader decision).
import type { ChainEntry } from "./chain.ts";
import type { Task } from "./task.ts";
import type { VerifyReport } from "./verify.ts";

export interface Verdict {
  reviewer?: { vendor?: string; model?: string }; verdict?: string; findings?: { severity?: string }[];
}
export interface ChangedFile { path: string; status: string; added: string; deleted: string }
export interface PrBodyInput {
  id: string; task: Task; content: string; base: string; head: string;
  files: ChangedFile[]; verify: VerifyReport; verdicts: Verdict[] | null; chain: ChainEntry[];
}

// GitHub rejects bodies over 65,536 characters; this also stays under Linux's 128 KiB per-argument limit.
export const MAX_BODY = 60000;
const SEVERITIES = ["critical", "high", "medium", "low"];

/** Agent-written text: no HTML (hidden comments), no @mentions, one line. */
export function safe(s: unknown): string {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/@(?=[A-Za-z0-9])/g, "@⁠").replace(/\s*\n\s*/g, " ").trim();
}
const code = (s: string) => `\`${safe(s).replace(/`/g, "'")}\``;
const seoul = (ms: number) => new Date(ms).toLocaleString("sv-SE", { timeZone: "Asia/Seoul" });

function fileLines(files: ChangedFile[], keep: number): string[] {
  const shown = files.slice(0, keep).map((f) => `- ${f.status} ${code(f.path)} (+${f.added} −${f.deleted})`);
  return files.length > keep ? [...shown, `- … 외 ${files.length - keep}개`] : shown;
}

export function prBody(i: PrBodyInput, max = MAX_BODY): string {
  const { task } = i;
  const backs = i.chain.filter((e) => e.action === "back" && e.from === "review").length;
  const review = !i.verdicts ? [`- 없음(${task.risk})`] : [
    `- 리뷰 ${backs + 1}회째 판정`,
    ...i.verdicts.map((v) => {
      const n = SEVERITIES.map((s) => `${s} ${(v.findings ?? []).filter((f) => f.severity === s).length}`).join(", ");
      return `- ${safe(v.reviewer?.vendor)} ${safe(v.reviewer?.model)}: ${safe(v.verdict)} (지적 ${n})`;
    })];
  const build = (keep: number) => [
    `fwb task ${i.id} (${task.risk})`,
    "",
    "## 목표", "", safe(task.goal), "",
    "## 수용 기준", "",
    ...task.acceptance.map((a) => `- **${safe(a.id)}** (${safe(a.verify.kind)}: ${code(a.verify.ref)}) ${safe(a.given)} / ${safe(a.when)} / ${safe(a.then)}`), "",
    "## 하지 않은 것", "",
    ...(task.non_goals?.length ? task.non_goals.map((g) => `- ${safe(g)}`) : ["- 없음"]), "",
    `## 변경 파일 (${i.files.length}개, work/ 제외)`, "",
    ...fileLines(i.files, keep), "",
    `## 검증 (재검증 ${i.verify.ok ? "통과" : "실패"})`, "",
    ...i.verify.commands.map((c) => `- ${c.exit === 0 ? "통과" : `실패(exit ${c.exit})`} ${code(c.cmd.join(" "))} ${c.seconds}s`), "",
    "## 리뷰", "", ...review, "",
    "## 기록", "",
    `- 작업 ${i.id}, 위험 ${task.risk}, 종류 ${safe(task.kind)}`,
    `- 내용 해시 ${i.content}`,
    `- 시작 커밋 ${i.base}, 머리 커밋 ${i.head}`,
    "",
    "<details><summary>단계 이력</summary>", "",
    ...i.chain.map((e) => `- ${e.seq} ${seoul(e.at)} ${e.actor} ${e.stage} ${safe(e.action)}${e.reason ? `: ${safe(e.reason)}` : ""}`),
    "", "</details>", "",
  ].join("\n");
  let keep = i.files.length, body = build(keep);
  while (body.length > max && keep > 0) { keep = Math.floor(keep / 2); body = build(keep); }
  return body.length > max ? `${body.slice(0, max - 40)}\n\n… (본문 상한으로 잘림)\n` : body;
}
