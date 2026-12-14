export interface Issue { rule: string; path: string; message: string }
export type Result<T> = { ok: true; value: T } | { ok: false; issues: Issue[] };

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const fail = (rule: string, path: string, message: string): Result<never> => ({ ok: false, issues: [{ rule, path, message }] });
export const fromIssues = (issues: Issue[]): Result<void> => (issues.length ? { ok: false, issues } : ok(undefined));
