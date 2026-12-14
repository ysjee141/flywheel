// Manifest rules JSON Schema cannot express (plan §7.1, appendix D.6, §6.8.3 rule 1).
import type { Issue } from "../result.ts";
import type { Module } from "../types.ts";

const dupIssues = (list: { id: string }[] | undefined, field: string): Issue[] => {
  const seen = new Set<string>();
  return (list ?? []).flatMap((x, i) => {
    if (!seen.has(x.id)) return seen.add(x.id), [];
    return [{ rule: "MOD-DUP", path: `/${field}/${i}/id`, message: `${field} id "${x.id}" appears twice` }];
  });
};

export function moduleIssues(m: Module): Issue[] {
  const reviewers = new Set(m.reviewers ?? []);
  const self = (m.makers ?? []).flatMap((a, i) => reviewers.has(a)
    ? [{ rule: "MOD-SELF-REVIEW", path: `/makers/${i}`, message: `"${a}" both makes and reviews (§6.8.3 rule 1)` }]
    : []);
  const deps = new Set(m.depends_on ?? []);
  const external = (m.roles_external ?? []).flatMap((r, i) => deps.has(r.split("/")[0])
    ? []
    : [{ rule: "MOD-EXTERNAL", path: `/roles_external/${i}`, message: `"${r}": module ${r.split("/")[0]} is not in depends_on` }]);
  return [...dupIssues(m.agents, "agents"), ...dupIssues(m.scripts, "scripts"), ...self, ...external];
}
