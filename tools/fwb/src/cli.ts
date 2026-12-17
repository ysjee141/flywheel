#!/usr/bin/env node
// fwb: the build harness for Flywheel itself, Phase 0-1 (DS-02). Exit codes follow §10.12 rule 1.
import { parseArgs } from "node:util";
import { confirmDesign, confirmMerge, confirmVerdict, finalizeMerge } from "./confirm.ts";
import { FwbError, RepoView } from "./repo.ts";
import { advance, back, cancel, doctor, listTasks, newTask, open, record, specCheck, verify } from "./stages.ts";
import { listOpen, readLedger, setStatus } from "./feedback.ts";
import { startRetro } from "./retro.ts";
import { readChain } from "./chain.ts";
import { review } from "./review/review.ts";
import { loadTask, workDir } from "./task.ts";

const USAGE = `usage:
  fwb new --risk R0|R1|R2 --title <title> [--experiment] [--supersedes <id>] [--depends-on <id>]...
  fwb spec check [id]        fwb advance [id]        fwb verify [id]
  fwb review [id] [--context <path>]... [--note <text>] [--codex-over-limit]
  fwb back --to design|build --reason <text> [id]
  fwb cancel --reason <text> [id]
  fwb confirm design [id]    fwb confirm merge [id]  fwb confirm merge --finalize <id>
  fwb confirm verdict --pass|--fail [id]             (experiments: hypothesis -> test -> verdict -> retro)
  fwb retro <id>             (after merge or verdict, on a later task's branch; then fwb advance <id>)
  fwb feedback               fwb feedback set <FB-n> --status open|working|checking|closed|dropped [--signal <text>] [--check-date YYYY-MM-DD] [--outcome <text>]
  fwb status [id]            fwb log <id>            fwb doctor <id>`;

async function main(argv: string[]): Promise<number> {
  const { values: o, positionals: pos } = parseArgs({ args: argv, allowPositionals: true, options: {
    risk: { type: "string" }, title: { type: "string" }, supersedes: { type: "string" },
    "depends-on": { type: "string", multiple: true }, to: { type: "string" }, reason: { type: "string" },
    finalize: { type: "boolean" }, context: { type: "string", multiple: true }, note: { type: "string" },
    "codex-over-limit": { type: "boolean" }, status: { type: "string" }, signal: { type: "string" },
    "check-date": { type: "string" }, outcome: { type: "string" }, experiment: { type: "boolean" }, pass: { type: "boolean" }, fail: { type: "boolean" }, help: { type: "boolean", short: "h" } } });
  const repo = new RepoView(process.cwd());
  const [cmd, sub] = pos;
  const idAt = (i: number) => pos[i];
  switch (cmd) {
    case "new": {
      console.log(newTask(repo, { risk: o.risk ?? "", title: o.title ?? "", supersedes: o.supersedes, dependsOn: o["depends-on"], experiment: o.experiment }));
      return 0;
    }
    case "spec": if (sub !== "check") break; specCheck(open(repo, idAt(2))); console.log("spec ok"); return 0;
    case "advance": { const c = open(repo, idAt(1)); console.log(`${c.id}: ${c.stage} -> ${advance(c)}`); return 0; }
    case "back": console.log(back(open(repo, idAt(1)), o.to ?? "", o.reason ?? "")); return 0;
    case "cancel": cancel(open(repo, idAt(1)), o.reason ?? ""); console.log("cancelled"); return 0;
    case "verify": {
      const r = verify(open(repo, idAt(1)));
      console.log(r.ok ? "verify ok. Commit work/ and run fwb advance" : "verify failed. Fix it: fwb back --to build");
      return r.ok ? 0 : 3;
    }
    case "review": {
      const r = await review(open(repo, idAt(1)), { context: o.context ?? [], note: o.note ?? "", codexOverLimit: !!o["codex-over-limit"] });
      for (const [v, x] of Object.entries(r.saved)) {
        console.log(`round ${r.round} ${v}: ${x.verdict}; ${x.checked.map((k) => `${k.criterion} ${k.result}`).join(", ")}; ${x.findings.length} findings`);
        for (const f of x.findings) console.log(`  ${f.severity} ${f.file ?? ""}:${f.line ?? ""} ${f.claim ?? ""}`);
      }
      for (const e of r.errors) console.error(e);
      console.log(r.complete ? "review.json written. Commit work/; if every verdict passes run fwb advance, else follow the review table in docs/runbooks/fwb.md"
        : "review incomplete: rerun fwb review after fixing the errors above");
      return r.errors.length ? 3 : 0;
    }
    case "confirm":
      if (sub === "design") { confirmDesign(open(repo, idAt(2))); return 0; }
      if (sub === "merge") { const c = open(repo, idAt(2)); (o.finalize ? finalizeMerge : confirmMerge)(c); return 0; }
      if (sub === "verdict") { confirmVerdict(open(repo, idAt(2)), !!o.pass, !!o.fail); return 0; }
      break;
    case "status": {
      for (const id of idAt(1) ? [idAt(1)] : listTasks(repo)) {
        const last = readChain(workDir(repo.root, id)).at(-1);
        console.log(`${id}  ${last?.stage.padEnd(9)}  ${loadTask(workDir(repo.root, id)).task.title}`);
      }
      return 0;
    }
    case "retro": {
      if (!idAt(1)) throw new FwbError("FWB-ID", "fwb retro needs the ID of a merged task or a judged experiment", 2);
      const c = open(repo, idAt(1));
      startRetro(c, record);
      console.log(`work/${c.id}/retro.md written. Fill it in, then fwb advance ${c.id}`);
      return 0;
    }
    case "feedback": {
      if (sub === "set") {
        const e = setStatus(repo, idAt(2) ?? "", { status: o.status, signal: o.signal, checkDate: o["check-date"], outcome: o.outcome });
        console.log(`${e.id}: ${e.status}`);
        return 0;
      }
      if (sub) break;
      for (const e of listOpen(readLedger(repo)))
        console.log(`${e.id}  ${String(e.impact * e.repeat).padStart(2)} (${e.impact}x${e.repeat})  ${e.status.padEnd(8)}  ${e.category.padEnd(9)}  ${e.summary}`);
      return 0;
    }
    case "log": for (const e of readChain(open(repo, idAt(1)).dir)) console.log(JSON.stringify(e)); return 0;
    case "doctor": {
      const id = idAt(1) ?? open(repo).id;
      const p = doctor(repo, id);
      console.log(p.length ? p.join("\n") : "chain ok");
      if (p.length) throw new FwbError("FWB-CHAIN", `${p.length} problems`);
      return 0;
    }
  }
  console.error(USAGE);
  return o.help ? 0 : 2;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (e) {
  if (e instanceof FwbError) { console.error(`${e.rule}: ${e.message}`); process.exitCode = e.code; }
  else if (e instanceof TypeError && (e as { code?: string }).code?.startsWith("ERR_PARSE_ARGS")) { console.error(`${e.message}\n${USAGE}`); process.exitCode = 2; }
  else { console.error(e); process.exitCode = 70; }
}
