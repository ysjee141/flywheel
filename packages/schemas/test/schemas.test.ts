// W0-14 AC-1..6: every example under examples/ and PL-10 (schema part), extra-7 (DS-05 10).
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type * as Api from "../src/index.ts";

const root = path.join(import.meta.dirname, "..");
const noDeps = !existsSync(path.join(root, "node_modules"));
const skip = noDeps && "needs packages/schemas/node_modules (not in fwb verify's clean clone)";
const api = (noDeps ? {} : await import("../src/index.ts")) as typeof Api;

const ex = (...p: string[]) => path.join(root, "examples", ...p);
const files = (dir: string) => readdirSync(ex(dir)).filter((f) => f.endsWith(".yaml")).sort();
const TIERS = { developer: "standard" } as const;

function context(): Api.Module {
  const r = api.parseStrictYaml(readFileSync(ex("workflow", "context.module.yaml"), "utf8"));
  assert.ok(r.ok);
  return r.value as Api.Module;
}

/** Same order the Registry uses (DS-17 5.1): YAML, structure, then cross rules. */
function check(kind: Api.SchemaKind, file: string): Api.Issue[] {
  const parsed = api.parseStrictYaml(readFileSync(file, "utf8"));
  if (!parsed.ok) return parsed.issues;
  const shape = api.validate(kind, parsed.value);
  if (!shape.ok) return shape.issues;
  if (kind === "task") return [];
  const sem = api.validateSemantic(kind, parsed.value, kind === "workflow" ? { module: context(), roleTiers: TIERS } : {});
  return sem.ok ? [] : sem.issues;
}

for (const kind of ["module", "workflow", "task"] as const) {
  test(`AC-1, AC-6: valid ${kind} examples pass`, { skip }, () => {
    assert.ok(files(`${kind}/valid`).length >= 2);
    for (const f of files(`${kind}/valid`)) assert.deepEqual(check(kind, ex(kind, "valid", f)), [], f);
  });

  test(`AC-2..5, AC-6: invalid ${kind} examples fail only with the rule in their file name`, { skip }, () => {
    for (const f of files(`${kind}/invalid`)) {
      const want = f.split("--")[0].toUpperCase();
      const rules = [...new Set(check(kind, ex(kind, "invalid", f)).map((i) => i.rule))];
      assert.deepEqual(rules, [want], f);
    }
  });
}

test("AC-1: the workflow context manifest is itself valid", { skip }, () => {
  assert.deepEqual(check("module", ex("workflow", "context.module.yaml")), []);
});

const WHERE: [Api.SchemaKind, string, string][] = [
  ["module", "schema--unknown-field", "/owner"],
  ["module", "schema--missing-schema", "/schema"],
  ["module", "schema--bad-layer", "/layer"],
  ["module", "schema--bad-version", "/version"],
  ["module", "schema--makers-outside-company", "/makers"],
  ["module", "schema--company-without-scopes", "/scopes"],
  ["workflow", "schema--unknown-field", "/steps/0/timeout"],
  ["workflow", "schema--check-with-role", "/steps/1/role"],
  ["workflow", "schema--make-without-role", "/steps/0/role"],
  ["workflow", "schema--gate-with-model-tier", "/steps/3/model_tier"],
  ["workflow", "schema--bad-run", "/steps/1/run"],
  ["workflow", "schema--make-with-run", "/steps/0/run"],
  ["workflow", "schema--bad-gate", "/steps/3/gate"],
  ["task", "schema--missing-schema", "/schema"],
  ["task", "schema--unknown-field", "/owner"],
  ["task", "schema--r1-without-change-scope", "/change_scope"],
  ["task", "schema--short-goal", "/goal"],
  ["task", "schema--absolute-path", "/paths/0"],
  ["task", "schema--parent-path", "/change_scope/modify/0"],
  ["task", "schema--no-acceptance", "/acceptance"],
  ["task", "schema--bad-acceptance-id", "/acceptance/0/id"],
  ["task", "schema--bad-workflow", "/workflow"],
  ["task", "schema--zero-budget", "/budget_micro_usd"],
  ["task", "schema--bad-plan-id", "/plan_id"],
  ["task", "schema--fractional-token-budget", "/token_budget"],
];

test("AC-2: schema issues point at the field", { skip }, () => {
  for (const [kind, name, at] of WHERE) {
    const paths = check(kind, ex(kind, "invalid", `${name}.yaml`)).map((i) => i.path);
    assert.ok(paths.includes(at), `${kind}/${name}: ${paths.join(", ")}`);
  }
});

test("AC-3: PL-10 cases each fail", { skip }, () => {
  const rules = (kind: Api.SchemaKind, name: string) => check(kind, ex(kind, "invalid", `${name}.yaml`)).map((i) => i.rule);
  assert.ok(rules("workflow", "wf-on-fail--unknown-target").includes("WF-ON-FAIL"));
  assert.ok(rules("workflow", "wf-on-fail--forward-target").includes("WF-ON-FAIL"));
  assert.ok(rules("workflow", "wf-self-review--make-and-review").includes("WF-SELF-REVIEW"));
  assert.ok(rules("module", "mod-self-review--maker-reviews").includes("MOD-SELF-REVIEW"));
  assert.ok(rules("module", "schema--unknown-field").includes("SCHEMA"));
});

test("AC-4: a role missing from the tier table skips WF-TIER; the table caps the rest", { skip }, () => {
  const wf = (tier: string) => ({
    schema: 1, id: "t", applies_to: { kinds: ["feature"], max_risk: "R1" },
    steps: [
      { id: "a", kind: "make", role: "tester", model_tier: tier },
      { id: "b", kind: "check", run: "checks" },
      { id: "c", kind: "gate", gate: "merge_gate" },
    ],
  });
  assert.ok(api.validate("workflow", wf("frontier")).ok);
  assert.ok(api.validateSemantic("workflow", wf("frontier"), { module: context(), roleTiers: TIERS }).ok);
  const capped = api.validateSemantic("workflow", wf("frontier"), { module: context(), roleTiers: { tester: "small" } });
  assert.deepEqual(capped.ok ? [] : capped.issues.map((i) => `${i.rule} ${i.path}`), ["WF-TIER /steps/0/model_tier"]);
  assert.ok(api.validateSemantic("workflow", wf("small"), { module: context(), roleTiers: { tester: "small" } }).ok);
  // Only the table's own keys count: a role named like an Object.prototype member is still "not in the table".
  const proto: Api.Module = { schema: 1, id: "project.p", version: "1.0.0", layer: "project", title: "P", agents: [{ id: "constructor", prompt: "a.md" }, { id: "tostring", prompt: "b.md" }] };
  const named = { ...wf("frontier"), steps: [{ ...wf("frontier").steps[0], role: "constructor" }, ...wf("frontier").steps.slice(1)] };
  assert.ok(api.validateSemantic("workflow", named, { module: proto, roleTiers: TIERS }).ok);
});

test("AC-4: each order violation is reported at the step that breaks it", { skip }, () => {
  const at = (name: string) => check("workflow", ex("workflow", "invalid", `${name}.yaml`)).map((i) => i.path);
  assert.deepEqual(at("wf-order--make-then-review"), ["/steps/1"]);
  assert.deepEqual(at("wf-order--review-then-check"), ["/steps/3"]);
  assert.deepEqual(at("wf-order--approval-then-review"), ["/steps/3"]);
  assert.deepEqual(at("wf-order--last-not-merge"), ["/steps/2"]);
  assert.deepEqual(at("wf-order--step-after-merge"), ["/steps/4", "/steps/4"]);
});

test("AC-5: anchors, aliases, tags and syntax errors are YAML issues", { skip }, () => {
  for (const text of ["a: &x 1\nb: *x\n", "a: &x 1\n", "a: !!js/function 'f'\n", "a: !!str 1\n", "a: [1\n", "a: 1\na: 2\n"]) {
    const r = api.parseStrictYaml(text);
    assert.deepEqual(r.ok ? "ok" : r.issues.map((i) => i.rule), ["YAML"], text);
  }
  assert.deepEqual(api.parseStrictYaml("a: [1, 2]\n"), { ok: true, value: { a: [1, 2] } });
});

test("validateSemantic(workflow) without the manifest is a caller error", { skip }, () => {
  assert.throws(() => api.validateSemantic("workflow", {}), /ctx\.module/);
});
