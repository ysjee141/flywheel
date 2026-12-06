// Feedback ledger, Phase 0-1 (DS-02 5.10, plan §9.7). One JSON object per line in work/feedback.jsonl.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FwbError, type RepoView } from "./repo.ts";

export const STATUSES = ["open", "working", "checking", "closed", "dropped"] as const;
export const CATEGORIES: Record<string, string> = { 제품: "product", 플랫폼: "platform", 하네스: "harness", 지식: "knowledge", 운영: "ops" };
export type Status = (typeof STATUSES)[number];

export interface FeedbackEntry {
  id: string; source: string; refs: string[]; category: string; impact: number; repeat: number; status: Status;
  summary: string; success_signal: string | null; check_date: string | null; outcome: string | null; at: number;
}

export const ledgerPath = (repo: RepoView) => path.join(repo.root, "work", "feedback.jsonl");

export function readLedger(repo: RepoView): FeedbackEntry[] {
  const f = ledgerPath(repo);
  return existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
}
export function writeLedger(repo: RepoView, entries: FeedbackEntry[]) {
  writeFileSync(ledgerPath(repo), entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
}

export const nextId = (entries: FeedbackEntry[]) =>
  `FB-${String(Math.max(0, ...entries.map((e) => Number(e.id.slice(3)))) + 1).padStart(4, "0")}`;

/** Open entries by impact × repeat, highest first; ties go to the older entry (§9.7.3 rule 2). */
export function listOpen(entries: FeedbackEntry[]): FeedbackEntry[] {
  return entries.filter((e) => e.status !== "closed" && e.status !== "dropped")
    .sort((a, b) => b.impact * b.repeat - a.impact * a.repeat || a.at - b.at);
}

export function setStatus(repo: RepoView, id: string, o: { status?: string; signal?: string; checkDate?: string; outcome?: string }) {
  const entries = readLedger(repo);
  const e = entries.find((x) => x.id === id);
  if (!e) throw new FwbError("FWB-FEEDBACK", `no ledger entry ${id}`, 5);
  if (!STATUSES.includes(o.status as Status)) throw new FwbError("FWB-FEEDBACK", `--status must be one of ${STATUSES.join(", ")}`, 2);
  // a real calendar date: 2026-02-31 does not survive the round trip
  if (o.checkDate !== undefined && !(/^\d{4}-\d{2}-\d{2}$/.test(o.checkDate) && new Date(`${o.checkDate}T00:00:00Z`).toISOString().startsWith(o.checkDate)))
    throw new FwbError("FWB-FEEDBACK", "--check-date must be a real date, YYYY-MM-DD", 2);
  const next = { ...e, status: o.status as Status, success_signal: o.signal ?? e.success_signal,
    check_date: o.checkDate ?? e.check_date, outcome: o.outcome ?? e.outcome };
  // §9.7.3 rule 3: no work without a success signal and a check date; rules 5-6: closing or dropping says why
  // starting work names its signal and date in the same command, not left over from an earlier round
  if (next.status === "working" && (!o.signal || !o.checkDate))
    throw new FwbError("FWB-FEEDBACK", "working needs --signal and --check-date (plan §9.7.3 rule 3)", 2);
  if ((next.status === "closed" || next.status === "dropped") && !next.outcome)
    throw new FwbError("FWB-FEEDBACK", `${next.status} needs --outcome (plan §9.7.3 rules 5, 6)`, 2);
  entries[entries.indexOf(e)] = next;
  writeLedger(repo, entries);
  return next;
}
