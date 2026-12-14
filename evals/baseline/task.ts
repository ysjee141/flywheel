// Task files (DS-17 5.5 format). The schema file comes with W1-19; here only the required fields are checked.
import { parseStrictYaml } from "../../packages/schemas/src/yaml.ts";

export interface EvalTask {
  schema: 1; id: string; target: { kind: string; ref: string }; input: { files: string[]; prompt: string };
  checks: { kind: "command"; cmd: string[] }[]; runs: number; budget_tokens: number;
}
export type TaskResult = { ok: true; value: EvalTask } | { ok: false; message: string };

const isStr = (v: unknown) => typeof v === "string" && v.length > 0;
const posInt = (v: unknown) => Number.isInteger(v) && (v as number) > 0;

export function readTask(text: string): TaskResult {
  const y = parseStrictYaml(text);
  if (!y.ok) return { ok: false, message: y.issues.map((i) => i.message).join("; ") };
  const t = y.value as any, bad: string[] = [];
  if (t?.schema !== 1) bad.push("schema must be 1");
  if (!isStr(t?.id) || !/^[a-z0-9-]+$/.test(t.id)) bad.push("id");
  if (!isStr(t?.target?.kind) || !isStr(t?.target?.ref)) bad.push("target.kind and target.ref");
  if (!isStr(t?.input?.prompt) || !Array.isArray(t?.input?.files) || !t.input.files.every(isStr)) bad.push("input.prompt and input.files");
  if (!Array.isArray(t?.checks) || !t.checks.length
    || !t.checks.every((c: any) => c?.kind === "command" && Array.isArray(c.cmd) && c.cmd.length && c.cmd.every(isStr))) bad.push("checks");
  if (!posInt(t?.runs)) bad.push("runs");
  if (!posInt(t?.budget_tokens)) bad.push("budget_tokens");
  return bad.length ? { ok: false, message: `bad or missing: ${bad.join(", ")}` } : { ok: true, value: t };
}
