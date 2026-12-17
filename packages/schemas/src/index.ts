// Module manifest, Workflow and task spec validation (DS-05 5.5, 7): structure by JSON Schema, cross rules in semantic/.
import { readFileSync } from "node:fs";
import path from "node:path";
import { Ajv2020, type ErrorObject, type ValidateFunction } from "ajv/dist/2020.js";
import { fromIssues, type Issue, type Result } from "./result.ts";
import { moduleIssues } from "./semantic/module.ts";
import { workflowIssues } from "./semantic/workflow.ts";
import type { Module, SemanticContext, Workflow } from "./types.ts";

export type { Issue, Result } from "./result.ts";
export type { Module, SemanticContext, Step, Task, Tier, Workflow } from "./types.ts";
export { parseStrictYaml } from "./yaml.ts";

export type SchemaKind = "module" | "workflow" | "task";

const root = path.join(import.meta.dirname, "..");
const ajv = new Ajv2020({ strict: true, allErrors: true });
const compiled = new Map<SchemaKind, ValidateFunction>();

function validator(kind: SchemaKind): ValidateFunction {
  let v = compiled.get(kind);
  if (!v) {
    v = ajv.compile(JSON.parse(readFileSync(path.join(root, `${kind}.schema.json`), "utf8")));
    compiled.set(kind, v);
  }
  return v;
}

const toIssue = (e: ErrorObject): Issue => {
  // additionalProperties and required name the field in params; point the path at it.
  const field = (e.params as { additionalProperty?: string; missingProperty?: string }).additionalProperty ??
    (e.params as { missingProperty?: string }).missingProperty;
  return { rule: "SCHEMA", path: field ? `${e.instancePath}/${field}` : e.instancePath, message: e.message ?? e.keyword };
};

/** Structure only. Semantic rules assume this passed. */
export function validate(kind: SchemaKind, value: unknown): Result<void> {
  const v = validator(kind);
  return v(value) ? fromIssues([]) : fromIssues((v.errors ?? []).map(toIssue));
}

/** Cross rules (appendix D.6, D.8 rules 1-6). A workflow needs ctx.module: the manifest that declares it.
 *  A task spec has no cross rule that this package can decide. */
export function validateSemantic(kind: Exclude<SchemaKind, "task">, value: unknown, ctx: SemanticContext = {}): Result<void> {
  if (kind === "module") return fromIssues(moduleIssues(value as Module));
  if (!ctx.module) throw new Error("validateSemantic(workflow) needs ctx.module");
  return fromIssues(workflowIssues(value as Workflow, ctx.module, ctx.roleTiers ?? {}));
}
