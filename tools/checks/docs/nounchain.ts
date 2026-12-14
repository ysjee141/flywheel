// DOC-NOUNCHAIN: three or more nouns in a row (plan §19.4). A warning only: it does not fail a run until Phase 1
// sets a threshold (DS-05 13 rule 4). Korean only. No morphological analyser (OQ-01): a bare noun is a Hangul word of
// two or more syllables that ends in no particle or ending and is not a listed adverb or determiner. The last word may
// carry a case particle. Multi-word glossary terms count as one noun. On a 50-chain sample this missed 2 non-nouns.
import type { Doc, Raw } from "./check.ts";
import { proseLang, sentencesOf } from "./sentences.ts";
import type { Term } from "./terms.ts";

const CASE = /(?:은|는|이|가|을|를|의|에|로|와|과|도|만|에서|으로|까지|부터)$/;
const ENDING = /(?:다|고|며|면|서|지|게|한|할|된|될|인|일|요|까|나|든|던|여|야|데|라|해|져|어|아|음|기|함|됨|임|운|하|려|처럼|만큼)$/;
const STOP = new Set(["및", "또는", "그리고", "먼저", "이미", "다시", "매월", "매주", "매일", "매시간", "각각", "대신", "직접", "모두", "함께",
  "항상", "바로", "아직", "약관상", "성격상", "기록상", "해당", "최대", "최소", "실제", "전체", "자동", "수동", "동시", "별도", "새로", "기본",
  "주로", "따로", "가장", "다른", "동안", "이것", "그것", "때문"]);

const bare = (w: string) => /^[가-힣]{2,}$/.test(w) && !CASE.test(w) && !ENDING.test(w) && !STOP.has(w);
/** The last word of a chain: a noun and a case particle. The stem may end like a particle itself (결과를). */
const withCase = (w: string) => { const m = CASE.exec(w), s = m ? w.slice(0, -m[0].length) : ""; return /^[가-힣]{2,}$/.test(s) && !ENDING.test(s) && !STOP.has(s); };

/** Runs of three or more nouns in one sentence, the multi-word terms joined first. */
export function chainsIn(text: string, joined: string[]): string[][] {
  for (const t of joined) text = text.split(t).join(t.replace(/ /g, ""));
  const out: string[][] = [];
  let run: string[] = [];
  const flush = () => { if (run.length >= 3) out.push(run); run = []; };
  for (const x of text.split(/\s+/)) {
    const w = x.replace(/^[("'“‘]+/, ""), c = w.replace(/[,.:;)("'”’!?]+$/, "");
    if (bare(c) && c === w) { run.push(c); continue; }
    if (bare(c) || withCase(c)) run.push(c);
    flush();
  }
  flush();
  return out;
}

export function nounchainFindings(docs: Doc[], glossary: Term[]): Raw[] {
  const joined = glossary.map((t) => t.term).filter((t) => /^[가-힣]+( [가-힣]+)+$/.test(t));
  const out: Raw[] = [];
  for (const d of docs) {
    if (proseLang(d.file) !== "ko") continue;
    for (const s of sentencesOf(d)) for (const run of chainsIn(s.text, joined))
      out.push({ rule: "DOC-NOUNCHAIN", file: d.file, line: s.line, symbol: run.join(" "), measured: run.length, warn: true,
        message: `${run.length} nouns in a row ("${run.join(" ")}"): add a particle or a verb (warning)` });
  }
  return out;
}
