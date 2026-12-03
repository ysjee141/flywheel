// W0-3 AC-1: structure check of an external tool evaluation record.
//   node check-eval.mjs <evaluation.md>
// Every pinned commit is 40 hex with a license; every component row has a known verdict; every
// "규칙 차용" row names a design document that exists.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const VERDICTS = new Set(["채택", "규칙 차용", "기각"]);
const DOCS = { "DS-15": "docs/design/DS-15-memory.md", "DS-17": "docs/design/DS-17-registry-config-audit-eval.md" };

export function problems(md) {
  const out = [];
  for (const h of ["## 대상", "## 판정", "## AgentShield 시험", "## 모르는 것의 답", "## 다시 돌리기"])
    if (!md.includes(`\n${h}\n`)) out.push(`missing section ${h}`);
  const rows = (head) => {
    const s = md.indexOf(`\n${head}\n`); if (s < 0) return [];
    // the section's first table only (sub-sections like "### E-1에서 빌린 생각" have their own)
    const body = md.slice(s + 1).split(/\n#{2,3} /)[0].split("\n").filter((l) => l.startsWith("| "));
    return body.slice(1).map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
  };
  const targets = rows("## 대상");
  if (targets.length < 2) out.push("대상: fewer than 2 tools");
  for (const [tool, , commit, , license] of targets) {
    if (!/^`[0-9a-f]{40}`$/.test(commit ?? "")) out.push(`대상 ${tool}: commit is not 40 hex`);
    if (!license || license === "-") out.push(`대상 ${tool}: no license`);
  }
  const verdicts = rows("## 판정");
  if (verdicts.length === 0) out.push("판정: no rows");
  for (const [id, , verdict, why, where] of verdicts) {
    if (!VERDICTS.has(verdict)) out.push(`${id}: unknown verdict ${verdict}`);
    if (!why) out.push(`${id}: no reason`);
    if (verdict === "규칙 차용") {
      const ds = Object.keys(DOCS).filter((k) => where?.includes(k));
      if (ds.length === 0) out.push(`${id}: 규칙 차용 without a design document`);
      for (const k of ds) if (!existsSync(path.join(ROOT, DOCS[k]))) out.push(`${id}: ${DOCS[k]} missing`);
    }
  }
  return out;
}

if (import.meta.main) {
  const f = process.argv[2];
  if (!f) throw new Error("usage: node check-eval.mjs <evaluation.md>");
  // self-check: a broken record must fail
  const bad = problems("\n## 판정\n\n| ID | 구성 | 판정 | 근거 | 위치 |\n|---|---|---|---|---|\n| X-1 | a | 아마 | | |\n");
  if (!bad.some((p) => p.includes("unknown verdict")) || !bad.some((p) => p.includes("missing section ## 대상"))) throw new Error(`self-check failed: ${bad}`);
  const p = problems(readFileSync(f, "utf8"));
  if (p.length) { console.error(p.join("\n")); process.exit(1); }
  console.log("evaluation ok");
}
