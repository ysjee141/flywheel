// Experiment mode (DS-02 5.9, BH-11): hypothesis -> test -> the leader's verdict -> retro. Its code is never merged.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { verifyEntries, type ChainEntry, type Stage } from "./chain.ts";
import { FwbError, sha256 } from "./repo.ts";
import { fileHash, record, requireArtifact, type Ctx } from "./stages.ts";

/** The first entry decides, not task.yaml, which can be edited. */
export const isExperiment = (chain: ChainEntry[]) => chain[0]?.stage === "hypothesis";
export const isJudged = (chain: ChainEntry[]) => chain.at(-1)?.action === "confirm-verdict";

const FROZEN = ["task.yaml", "hypothesis.md", "result.md", "confirm-verdict.json"];
const RECORD_FILES = [...FROZEN, "retro.md"];

const recorded = (chain: ChainEntry[]): Record<string, string> => Object.assign({}, ...chain.map((e) => e.files));

/** Files the chain already holds must not change: the pass condition is written before the test (§11.6 rule 3). */
export function checkFrozenRecord(c: Ctx) {
  const latest = recorded(c.chain);
  for (const f of FROZEN) {
    if (latest[f] && (!existsSync(path.join(c.dir, f)) || fileHash(c.dir, f) !== latest[f]))
      throw new FwbError("FWB-SPEC-FROZEN", `${f} changed after it was recorded. Restore it, or cancel this experiment and start a new one`);
  }
}

/** Text inside HTML comments, closed or not, does not count as written. */
const noComments = (text: string) => text.replace(/<!--[\s\S]*?(-->|$)/g, "");

/** After requireArtifact on the same comment-free text, so the heading exists. */
function requirePassCondition(c: Ctx) {
  const lines = noComments(readFileSync(path.join(c.dir, "hypothesis.md"), "utf8")).split("\n");
  const start = lines.findIndex((l) => /^#{1,6}\s+통과 조건/.test(l));
  const level = /^#+/.exec(lines[start])![0].length;
  const rest = lines.slice(start + 1), end = rest.findIndex((l) => (/^(#+)\s/.exec(l)?.[1].length ?? 99) <= level);
  if (!(end < 0 ? rest : rest.slice(0, end)).some((l) => l.trim() && !/^#+\s/.test(l))) throw new FwbError("FWB-ARTIFACT", "hypothesis.md has no pass condition. Write it before the test");
}

export function advanceExperiment(c: Ctx): Stage {
  const step = (stage: Stage, files: string[]) => record(c, { actor: "agent", stage, action: "advance", content_hash: null,
    files: Object.fromEntries(files.map((f) => [f, fileHash(c.dir, f)])) }).stage;
  if (c.stage === "hypothesis") {
    requireArtifact(c.dir, "hypothesis.md", noComments);
    requirePassCondition(c);
    return step("test", ["hypothesis.md", "task.yaml"]);
  }
  checkFrozenRecord(c);
  if (c.stage === "test") {
    requireArtifact(c.dir, "result.md", noComments);
    return step("verdict", ["result.md"]);
  }
  if (isJudged(c.chain)) throw new FwbError("FWB-STAGE", `the verdict is recorded. Next: fwb retro ${c.id}`, 4);
  throw new FwbError("FWB-CONFIRM-NEEDED", "an experiment needs the leader's verdict: fwb confirm verdict --pass|--fail (BH-11)");
}

/** A later task's branch may add the whole record of a finished experiment. Returns why path p is refused, or null. */
export function experimentRecordProblem(c: Ctx, base: string, p: string): string | null {
  const m = /^work\/(tsk_[0-9A-Z]{26})\/([^/]+)$/.exec(p);
  if (!m) return "not a record file";
  const [, id, name] = m;
  if (c.repo.show(base, `work/${id}/chain.jsonl`) !== null) return "the record is already at base";
  if (name !== "chain.jsonl" && !RECORD_FILES.includes(name)) return `${name} is not part of an experiment record`;
  let chain: ChainEntry[];
  try { chain = (c.repo.show("HEAD", `work/${id}/chain.jsonl`) ?? "").split("\n").filter(Boolean).map((l) => JSON.parse(l)); }
  catch { return "its chain is not valid JSON lines"; }
  const broken = verifyEntries(chain)[0];
  if (broken) return `its chain is broken: ${broken}`;
  if (!isExperiment(chain)) return "only a finished experiment's record may be carried";
  if (!chain.some((e) => e.action === "confirm-verdict" && e.actor === "leader") || chain.at(-1)!.stage !== "done")
    return "the experiment has no verdict or is not done";
  const latest = recorded(chain);
  const bad = RECORD_FILES.find((f) => { const t = c.repo.show("HEAD", `work/${id}/${f}`); return t === null || sha256(t) !== latest[f]; });
  return bad ? `${bad} is missing or differs from the chain` : null;
}
