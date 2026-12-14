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

/** Task scores, the set score, and the spread of the set score between run numbers (DS-17 OQ-02). */
export function score(runs: RunRecord[]): { tasks: Record<string, number>; set: number; byRun: { min: number; max: number } } {
  const byTask = Map.groupBy(runs, (r) => r.task), byNo = Map.groupBy(runs, (r) => r.run_no);
  const tasks = Object.fromEntries([...byTask].sort().map(([t, rs]) => [t, round(mean(rs.map((r) => +r.passed)))]));
  const sets = [...byNo.values()].map((rs) => mean(rs.map((r) => +r.passed)));
  return { tasks, set: round(mean(Object.values(tasks))), byRun: { min: round(Math.min(...sets, 1)), max: round(Math.max(...sets, 0)) } };
}
