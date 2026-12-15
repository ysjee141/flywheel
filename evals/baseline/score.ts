// Scores for the baseline (DS-17 5.5): task score = passed runs / runs, set score = mean of task scores.
import type { Tokens } from "./session.ts";

export type Variant = "no_harness" | "rules";
export type Reason = "check" | "budget" | "error";
export interface RunRecord { task: string; variant: Variant; run_no: number; passed: boolean; reason?: Reason; tokens: Tokens }

/** New tokens: cache reads are left out, they are mostly the same system prompt read again each turn (W0-15 design). */
export const newTokens = (t: Tokens) => t.input + t.output + t.cache_creation;

/** One run's verdict: a session error, then the budget, then the check. */
export function judgeRun(sessionError: boolean, checkExit: number | null, tokens: Tokens, budget: number): { passed: boolean; reason?: Reason } {
  if (sessionError) return { passed: false, reason: "error" };
  if (newTokens(tokens) > budget) return { passed: false, reason: "budget" };
  return checkExit === 0 ? { passed: true } : { passed: false, reason: "check" };
}

const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
const round = (x: number) => Math.round(x * 100) / 100;

/** Task scores, the set score, and the spread of the set score between run numbers (DS-17 OQ-02). planned is the
 *  number of runs each task should have: a missing run counts as not passed, and only run numbers every task
 *  reached count for the spread, so a stopped set is not scored higher than it is. */
export function score(runs: RunRecord[], planned: Record<string, number>): { tasks: Record<string, number>; set: number; byRun: { min: number; max: number } | null } {
  const ids = Object.keys(planned).sort(), passed = (t: string, n?: number) => runs.filter((r) => r.task === t && r.passed && (n === undefined || r.run_no === n)).length;
  const raw = ids.map((t) => passed(t) / planned[t]), tasks = Object.fromEntries(ids.map((t, i) => [t, round(raw[i])]));
  const most = Math.max(0, ...Object.values(planned)), sets: number[] = [];
  for (let n = 1; n <= most; n++) {
    const due = ids.filter((t) => planned[t] >= n);
    if (due.every((t) => runs.some((r) => r.task === t && r.run_no === n))) sets.push(mean(due.map((t) => passed(t, n))));
  }
  // null: no run number was finished by every task, so there is no spread to report
  return { tasks, set: round(mean(raw)), byRun: sets.length ? { min: round(Math.min(...sets)), max: round(Math.max(...sets)) } : null };
}
