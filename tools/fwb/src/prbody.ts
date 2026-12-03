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

// GitHub rejects bodies over 65,536 characters. The body goes to gh on stdin, so no argument limit applies.
export const MAX_BODY = 60000;
const SEVERITIES = ["critical", "high", "medium", "low"];
const WJ = "\u2060"; // word joiner: invisible, breaks @mentions, #refs, GH- refs and autolinks
// every line break GitHub might honor (\s covers \r, U+2028, U+2029 but not U+0085)
const BREAKS = /[\s\u0085]+/g;

const cap = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** Agent-written prose: one line, no HTML, no Markdown links or images, no mentions or references. */
export function safe(s: unknown, max = 1000): string {
  return cap(String(s ?? "").replace(BREAKS, " ").trim(), max)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/[\\`*_[\]()!|~#]/g, "\\$&")
    .replace(/(@|#)(?=[A-Za-z0-9])/g, `$1${WJ}`)
    .replace(/\b(GH-)(?=\d)/gi, `$1${WJ}`)
    .replace(/:\/\//g, `:${WJ}//`).replace(/\b(www)\./gi, `$1${WJ}.`);
}

const CTRL: Record<string, string> = { "\\": "\\\\", "\t": "\\t", "\n": "\\n", "\r": "\\r" };

/** Paths and commands shown exactly: control characters as escapes, a fence longer than any backtick run. */
export function code(s: unknown, max = 300): string {
  const all = String(s ?? "").replace(/[\\\x00-\x1f\x7f\u0085\u2028\u2029]/g,
    (ch) => CTRL[ch] ?? `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
  const t = all.slice(0, max);
  const fence = "`".repeat(Math.max(0, ...(t.match(/`+/g) ?? []).map((m) => m.length)) + 1);
  const pad = /^[` ]|[` ]$/.test(t) ? " " : ""; // CommonMark strips one space from each side
  return `${fence}${pad}${t}${pad}${fence}${all.length > max ? ` (…${all.length - max}자 생략)` : ""}`;
}

const seoul = (ms: number) => new Date(ms).toLocaleString("sv-SE", { timeZone: "Asia/Seoul" });
const lines = (f: ChangedFile) => (f.added === "-" ? "이진" : `+${f.added} −${f.deleted}`);
const more = (total: number, kept: number) => (total > kept ? [`- … 외 ${total - kept}개`] : []);

type Keep = { files: number; chain: number; nonGoals: number; acceptance: number; commands: number };

export function prBody(i: PrBodyInput, max = MAX_BODY): string {
  const { task } = i;
  const nonGoals = task.non_goals ?? [];
  // advance records the stage it enters, so each entry into review is one round
  const rounds = i.chain.filter((e) => e.stage === "review" && e.action === "advance").length;
  const review = !i.verdicts ? [`- 없음(${task.risk})`] : [
    `- 리뷰 ${rounds}회째 판정`,
    ...i.verdicts.map((v) => {
      const n = SEVERITIES.map((s) => `${s} ${(v.findings ?? []).filter((f) => f.severity === s).length}`).join(", ");
      return `- ${safe(v.reviewer?.vendor, 50)} ${safe(v.reviewer?.model, 100)}: ${safe(v.verdict, 20)} (지적 ${n})`;
    })];
  const build = (k: Keep) => [
    `fwb task ${i.id} (${task.risk})`,
    "",
    "## 목표", "", safe(task.goal), "",
    "## 수용 기준", "",
    ...task.acceptance.slice(0, k.acceptance).map((a) => `- **${safe(a.id, 20)}** (${safe(a.verify.kind, 20)}: ${code(a.verify.ref)}) ${safe(a.given, 500)} / ${safe(a.when, 500)} / ${safe(a.then, 1000)}`),
    ...more(task.acceptance.length, k.acceptance), "",
    "## 하지 않은 것", "",
    ...(nonGoals.length ? nonGoals.slice(0, k.nonGoals).map((g) => `- ${safe(g, 300)}`) : ["- 없음"]), ...more(nonGoals.length, k.nonGoals), "",
    `## 변경 파일 (${i.files.length}개, work/ 제외)`, "",
    ...i.files.slice(0, k.files).map((f) => `- ${f.status} ${code(f.path)} (${lines(f)})`), ...more(i.files.length, k.files), "",
    `## 검증 (재검증 ${i.verify.ok ? "통과" : "실패"})`, "",
    ...i.verify.commands.slice(0, k.commands).map((c) => `- ${c.exit === 0 ? "통과" : `실패(exit ${c.exit})`} ${code(c.cmd.join(" "))} ${c.seconds}s`),
    ...more(i.verify.commands.length, k.commands), "",
    "## 리뷰", "", ...review, "",
    "## 기록", "",
    `- 작업 ${i.id}, 위험 ${task.risk}, 종류 ${safe(task.kind, 20)}`,
    `- 내용 해시 ${i.content}`,
    `- 시작 커밋 ${i.base}, 머리 커밋 ${i.head}`,
    "",
    "<details><summary>단계 이력</summary>", "",
    ...(i.chain.length > k.chain ? [`- … 앞의 ${i.chain.length - k.chain}개 생략`] : []),
    ...i.chain.slice(i.chain.length - k.chain).map((e) =>
      `- ${e.seq} ${seoul(e.at)} ${e.actor} ${e.stage} ${safe(e.action, 40)}${e.reason ? `: ${safe(e.reason, 300)}` : ""}`),
    "", "</details>", "",
  ].join("\n");
  // shrink lists (least important first) so every section survives; the last resort cuts the end
  const k: Keep = { files: i.files.length, chain: i.chain.length, nonGoals: nonGoals.length, acceptance: task.acceptance.length, commands: i.verify.commands.length };
  let body = build(k);
  for (const key of ["files", "chain", "nonGoals", "acceptance", "commands"] as const)
    while (body.length > max && k[key] > 0) { k[key] = Math.floor(k[key] / 2); body = build(k); }
  if (body.length <= max) return body;
  let cut = body.slice(0, max - 60);
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  const open = cut.lastIndexOf("<details>") > cut.lastIndexOf("</details>");
  return `${cut}\n\n${open ? "</details>\n\n" : ""}… (본문 상한으로 잘림)\n`;
}
