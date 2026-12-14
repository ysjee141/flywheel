// Shared types of the checkers (DS-05 7). Every checker reports the same shape.
/** `warn`: reported, but does not fail the run (DS-05 13 rule 4: no failing on a metric without a threshold). */
export interface Finding {
  rule: string; file: string; line: number; symbol?: string; measured?: number; fingerprint: string; message: string; warn?: boolean;
}
export interface CheckReport { schema: 1; checker: string; version: string; findings: Finding[]; ok: boolean }
export type Result<T> = { ok: true; value: T } | { ok: false; code: number; message: string };
/** `rules`: the rule IDs this checker owns, so only it judges their waivers. `supports`: the files it looks at. */
export interface Checker {
  id: string; rules: string[]; supports(file: string): boolean; run(files: string[], repoRoot: string): Promise<Result<Finding[]>>;
}
