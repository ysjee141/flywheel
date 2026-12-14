// Workflow rules JSON Schema cannot express (plan appendix D.8 rules 1-6, §6.8.3 rule 1, DS-21 5.4).
import type { Issue } from "../result.ts";
import type { Module, Step, Tier, Workflow } from "../types.ts";

type Slot = "make" | "check" | "review" | "approval" | "merge";
const slot = (s: Step): Slot => (s.kind !== "gate" ? s.kind : s.gate === "merge_gate" ? "merge" : "approval");
// D.8 rule 6: which step may follow which. merge_gate is always last.
const NEXT: Record<Slot, Slot[]> = {
  make: ["make", "check"],
  check: ["make", "review", "approval", "merge"],
  review: ["review", "approval", "merge"],
  approval: ["merge"],
  merge: [],
};
const RANK: Record<Tier, number> = { small: 0, standard: 1, frontier: 2 };
const REVIEWER = "platform.reviewer";

const issue = (rule: string, path: string, message: string): Issue => ({ rule, path, message });

function stepIdIssues(w: Workflow): Issue[] {
  const seen = new Set<string>();
  return w.steps.flatMap((s, i) => (seen.has(s.id) ? [issue("WF-STEP-DUP", `/steps/${i}/id`, `step id "${s.id}" appears twice`)] : (seen.add(s.id), [])));
}

function onFailIssues(w: Workflow): Issue[] {
  const index = new Map(w.steps.map((s, i) => [s.id, i] as const));
  return Object.entries(w.on_fail ?? {}).flatMap(([from, to]) => {
    const at = `/on_fail/${from}`;
    if (!index.has(from)) return [issue("WF-ON-FAIL", at, `on_fail names step "${from}", which does not exist`)];
    if (!index.has(to)) return [issue("WF-ON-FAIL", at, `on_fail target "${to}" does not exist`)];
    // D.8 rule 1: on_fail is the only loop, so it goes back to an earlier step.
    return index.get(to)! < index.get(from)! ? [] : [issue("WF-ON-FAIL", at, `on_fail target "${to}" is not before "${from}"`)];
  });
}

function roleIssues(w: Workflow, m: Module): Issue[] {
  const own = new Set((m.agents ?? []).map((a) => a.id));
  const external = new Set(m.roles_external ?? []);
  const deps = new Set(m.depends_on ?? []);
  return w.steps.flatMap((s, i) => {
    const r = s.role;
    if (r === undefined || own.has(r)) return [];
    const at = `/steps/${i}/role`;
    if (r === REVIEWER) return s.kind === "review" ? [] : [issue("WF-ROLE", at, `${REVIEWER} only reviews`)];
    if (r.includes("/") && external.has(r) && deps.has(r.split("/")[0])) return [];
    return [issue("WF-ROLE", at, `role "${r}" is not an agent of ${m.id}, a roles_external entry of a depends_on module, or ${REVIEWER}`)];
  });
}

function selfReviewIssues(w: Workflow): Issue[] {
  const makers = new Set(w.steps.filter((s) => s.kind === "make").map((s) => s.role));
  return w.steps.flatMap((s, i) => (s.kind === "review" && makers.has(s.role)
    ? [issue("WF-SELF-REVIEW", `/steps/${i}/role`, `"${s.role}" reviews what it made (§6.8.3 rule 1)`)]
    : []));
}

function scriptIssues(w: Workflow, m: Module): Issue[] {
  const ids = new Set((m.scripts ?? []).map((s) => s.id));
  return w.steps.flatMap((s, i) => {
    const id = s.run?.startsWith("script:") ? s.run.slice("script:".length) : undefined;
    return id === undefined || ids.has(id) ? [] : [issue("WF-SCRIPT", `/steps/${i}/run`, `script "${id}" is not declared in ${m.id} scripts`)];
  });
}

function tierIssues(w: Workflow, tiers: Record<string, Tier>): Issue[] {
  return w.steps.flatMap((s, i) => {
    const cap = s.role !== undefined && Object.hasOwn(tiers, s.role) ? tiers[s.role] : undefined;
    if (!s.model_tier || !cap || RANK[s.model_tier] <= RANK[cap]) return [];
    return [issue("WF-TIER", `/steps/${i}/model_tier`, `${s.model_tier} is above ${s.role}'s ${cap} (D.8 rule 4)`)];
  });
}

function orderIssues(w: Workflow): Issue[] {
  const slots = w.steps.map(slot);
  const out = slots.slice(1).flatMap((next, i) => (NEXT[slots[i]].includes(next)
    ? []
    : [issue("WF-ORDER", `/steps/${i + 1}`, `${next} cannot follow ${slots[i]} (D.8 rule 6)`)]));
  if (slots.at(-1) !== "merge") out.push(issue("WF-ORDER", `/steps/${slots.length - 1}`, "the last step must be gate: merge_gate"));
  return out;
}

export function workflowIssues(w: Workflow, m: Module, tiers: Record<string, Tier>): Issue[] {
  return [
    ...stepIdIssues(w), ...onFailIssues(w), ...roleIssues(w, m), ...selfReviewIssues(w),
    ...scriptIssues(w, m), ...tierIssues(w, tiers), ...orderIssues(w),
  ];
}
