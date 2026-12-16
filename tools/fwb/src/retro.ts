// After-merge retrospective (DS-02 OQ-05). main cannot be written after a merge, so the retro of a merged task is
// recorded on a later task's branch and reaches main with that task's PR.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FwbError } from "./repo.ts";
import { checkFrozenRecord, isJudged } from "./experiment.ts";
import { CATEGORIES, nextId, readLedger, type FeedbackEntry } from "./feedback.ts";
import type { Ctx } from "./stages.ts";

export const RETRO_SECTIONS = ["실제 시간", "잘못된 점", "개선 후보"];

export type Candidate = { kind: "new"; category: string; impact: number; summary: string } | { kind: "repeat"; id: string; summary: string };

const kst = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 16).replace("T", " ") + " KST";

function timeLines(c: Ctx): string {
  const first = c.chain[0];
  const span = (at: number) => `${kst(at)}: 벽시계 ${((at - first.at) / 3600_000).toFixed(1)}시간(쉰 시간 포함)`;
  if (isJudged(c.chain)) {
    const { verdict } = JSON.parse(readFileSync(path.join(c.dir, "confirm-verdict.json"), "utf8"));
    return `- 시작 ${kst(first.at)}, 리더 판정 ${verdict} ${span(c.chain.at(-1)!.at)}`;
  }
  const merged = c.chain.findLast((e) => e.action === "confirm-merge")!;
  const backs = c.chain.filter((e) => e.action === "back");
  const rounds = backs.filter((e) => e.from === "review" && e.stage === "build").length;
  const reviews = c.chain.filter((e) => e.action === "review").length;
  return `- 시작 ${kst(first.at)}, 병합 확인 ${span(merged.at)}
- 위험 ${merged.risk}, 리뷰 실행 ${reviews}회, 리뷰 뒤 되돌림 ${rounds}회, 그 밖의 되돌림 ${backs.length - rounds}회`;
}

export function retroTemplate(c: Ctx): string {
  return `# 회고: ${c.id}

## 실제 시간

${timeLines(c)}
- 계획 추정과 비교:

## 잘못된 점

## 개선 후보

<!-- 한 줄에 하나. 새 항목: "- [하네스] 2 설명" (분류: ${Object.keys(CATEGORIES).join("·")}, 영향 1~3).
     같은 원인의 기존 항목: "- FB-0003 설명". 없으면 "없음". -->
`;
}

/** Starts the retro of a merged task (its last entry is confirm-merge and origin/main has its confirm-merge.json) or of
 *  an experiment with the leader's verdict (BH-11). */
export function startRetro(c: Ctx, record: (c: Ctx, e: { actor: "agent"; stage: "retro"; action: string; files: Record<string, string>; content_hash: null }) => unknown) {
  if (isJudged(c.chain)) checkFrozenRecord(c);
  else if (c.chain.at(-1)?.action !== "confirm-merge") throw new FwbError("FWB-STAGE", `task is in ${c.stage}; retro starts after fwb confirm merge, or fwb confirm verdict for an experiment`, 4);
  else try { c.repo.gitIsolated(["cat-file", "-e", `origin/main:work/${c.id}/confirm-merge.json`], { stdio: "ignore" }); }
  catch { throw new FwbError("FWB-STAGE", `origin/main has no work/${c.id}/confirm-merge.json: not merged yet (git fetch first?)`, 4); }
  const f = path.join(c.dir, "retro.md");
  if (existsSync(f)) throw new FwbError("FWB-STAGE", `work/${c.id}/retro.md already exists`, 4);
  writeFileSync(f, retroTemplate(c));
  record(c, { actor: "agent", stage: "retro", action: "retro", files: {}, content_hash: null });
}

/** Reads the 개선 후보 section. Every "- " line must be a new candidate or a repeat of an FB entry. */
export function parseRetro(text: string): Candidate[] {
  const lines = text.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, "")).split("\n");
  const heads = lines.map((l, i) => [l.match(/^##\s+(.*)$/)?.[1]?.trim(), i] as const).filter(([h]) => h);
  const missing = RETRO_SECTIONS.filter((s) => !heads.some(([h]) => h!.startsWith(s)));
  if (missing.length) throw new FwbError("FWB-RETRO", `retro.md lacks sections: ${missing.join(", ")}`, 2);
  const start = heads.find(([h]) => h!.startsWith("개선 후보"))![1];
  const end = heads.find(([, i]) => i > start)?.[1] ?? lines.length;
  const out: Candidate[] = [];
  for (let i = start + 1; i < end; i++) {
    const l = lines[i].trim();
    if (!l || l === "없음") continue;
    let m;
    if ((m = /^- \[(\S+)\] ([1-3]) (.+)$/.exec(l)) && Object.hasOwn(CATEGORIES, m[1])) out.push({ kind: "new", category: CATEGORIES[m[1]], impact: Number(m[2]), summary: m[3].trim() });
    else if ((m = /^- (FB-\d{4}) (.+)$/.exec(l))) out.push({ kind: "repeat", id: m[1], summary: m[2].trim() });
    else throw new FwbError("FWB-RETRO", `retro.md line ${i + 1}: "${l.slice(0, 60)}" is not "- [분류] 영향 설명" or "- FB-nnnn 설명"`, 2);
  }
  return out;
}

/** The ledger after applying a retro's candidates; throws before anything is written. */
export function applyRetro(c: Ctx): FeedbackEntry[] {
  const f = path.join(c.dir, "retro.md");
  if (!existsSync(f)) throw new FwbError("FWB-ARTIFACT", `work/${c.id}/retro.md is missing. Start it with fwb retro ${c.id}`);
  const cands = parseRetro(readFileSync(f, "utf8"));
  const entries = readLedger(c.repo).map((e) => ({ ...e, refs: [...e.refs] }));
  for (const k of cands) {
    if (k.kind === "new") {
      entries.push({ id: nextId(entries), source: "retro", refs: [c.id], category: k.category, impact: k.impact, repeat: 1,
        status: "open", summary: k.summary, success_signal: null, check_date: null, outcome: null, at: Date.now() });
      continue;
    }
    const e = entries.find((x) => x.id === k.id);
    if (!e) throw new FwbError("FWB-RETRO", `retro.md names ${k.id}, which is not in work/feedback.jsonl`, 2);
    e.repeat++;
    if (!e.refs.includes(c.id)) e.refs.push(c.id);
    // §9.7.3 rule 6: the same cause again reopens a dropped or closed entry
    if (e.status === "closed" || e.status === "dropped") e.status = "open";
  }
  return entries;
}
