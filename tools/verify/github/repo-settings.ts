// Repository settings check (DS-06 5.1-5.3). Compares one snapshot of the GitHub settings with the
// expected values and prints every difference.
//   node tools/verify/github/repo-settings.ts [--repo owner/name] [--save FILE | --from FILE]
// Exit 0: no differences. 1: differences. 2: could not read the settings.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

export const GITHUB_ACTIONS_APP = 15368;

type Obj = Record<string, any>;
export interface Snapshot {
  repo: Obj; actions: Obj; workflow: Obj; vulnerabilityAlerts: boolean; automatedFixes: Obj;
  privateReporting: Obj; rulesets: Obj[]; secrets: number; environments: number;
}

const rule = (rs: Obj, type: string) => (rs.rules ?? []).find((r: Obj) => r.type === type);
const noBypass = (rs: Obj, name: string, p: string[]) => { if ((rs.bypass_actors ?? []).length) p.push(`${name}: has bypass actors`); };
// an exclude pattern can take the protected ref out of the ruleset while include still names it
const noExclude = (rs: Obj, name: string, p: string[]) => { if ((rs.conditions?.ref_name?.exclude ?? []).length) p.push(`${name}: has exclude patterns`); };

export function settingsProblems(s: Snapshot): string[] {
  const p: string[] = [];
  const want = (where: string, got: unknown, exp: unknown) => { if (got !== exp) p.push(`${where} is ${JSON.stringify(got)}, want ${JSON.stringify(exp)}`); };
  const r = s.repo;
  want("visibility", r.visibility, "public");
  want("allow_merge_commit", r.allow_merge_commit, false);
  want("allow_rebase_merge", r.allow_rebase_merge, false);
  want("allow_squash_merge", r.allow_squash_merge, true);
  want("allow_auto_merge", r.allow_auto_merge, false);
  want("delete_branch_on_merge", r.delete_branch_on_merge, true);
  want("has_wiki", r.has_wiki, false);
  want("has_projects", r.has_projects, false);
  want("has_issues", r.has_issues, true);
  want("secret_scanning", r.security_and_analysis?.secret_scanning?.status, "enabled");
  want("secret_scanning_push_protection", r.security_and_analysis?.secret_scanning_push_protection?.status, "enabled");
  want("vulnerability alerts", s.vulnerabilityAlerts, true);
  want("automated security fixes", s.automatedFixes.enabled, false);
  want("private vulnerability reporting", s.privateReporting.enabled, true);
  want("actions enabled", s.actions.enabled, true);
  want("allowed_actions", s.actions.allowed_actions, "all");   // DS-06: any Action, but pinned to a SHA   // off: checks never runs, so nothing could merge
  want("actions sha_pinning_required", s.actions.sha_pinning_required, true);
  want("default_workflow_permissions", s.workflow.default_workflow_permissions, "read");
  want("can_approve_pull_request_reviews", s.workflow.can_approve_pull_request_reviews, false);
  want("repository secrets", s.secrets, 0);
  want("environments", s.environments, 0);

  const main = s.rulesets.find((x) => x.target === "branch" && x.conditions?.ref_name?.include?.includes("~DEFAULT_BRANCH"));
  if (!main) p.push("no ruleset for the default branch");
  else {
    want("main ruleset enforcement", main.enforcement, "active");
    noBypass(main, "main ruleset", p);
    noExclude(main, "main ruleset", p);
    for (const t of ["deletion", "non_fast_forward", "required_linear_history"]) if (!rule(main, t)) p.push(`main ruleset: no ${t} rule`);
    const pr = rule(main, "pull_request");
    if (!pr) p.push("main ruleset: no pull_request rule");
    else want("main ruleset merge methods", JSON.stringify(pr.parameters?.allowed_merge_methods), '["squash"]');
    const sc = rule(main, "required_status_checks")?.parameters;
    if (!sc) p.push("main ruleset: no required_status_checks rule");
    else {
      want("main ruleset strict status checks", sc.strict_required_status_checks_policy, true);
      want("main ruleset do_not_enforce_on_create", sc.do_not_enforce_on_create, false);
      if (!(sc.required_status_checks ?? []).some((c: Obj) => c.context === "checks" && c.integration_id === GITHUB_ACTIONS_APP))
        p.push(`main ruleset: required check "checks" from GitHub Actions (app ${GITHUB_ACTIONS_APP}) is missing`);
    }
  }
  const tag = s.rulesets.find((x) => x.target === "tag" && x.conditions?.ref_name?.include?.includes("refs/tags/rel/**"));
  if (!tag) p.push("no ruleset for rel/** tags");
  else {
    want("tag ruleset enforcement", tag.enforcement, "active");
    noBypass(tag, "tag ruleset", p);
    noExclude(tag, "tag ruleset", p);
    for (const t of ["update", "deletion"]) if (!rule(tag, t)) p.push(`tag ruleset: no ${t} rule`);
  }
  return p;
}

function api(path: string): Obj { return JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8" })); }
function status(path: string): boolean {   // 204 = on, 404 = off
  try { execFileSync("gh", ["api", path], { stdio: "ignore" }); return true; } catch { return false; }
}

export function snapshot(repo: string): Snapshot {
  const b = `repos/${repo}`;
  return {
    repo: api(b), actions: api(`${b}/actions/permissions`), workflow: api(`${b}/actions/permissions/workflow`),
    vulnerabilityAlerts: status(`${b}/vulnerability-alerts`), automatedFixes: api(`${b}/automated-security-fixes`),
    privateReporting: api(`${b}/private-vulnerability-reporting`),
    rulesets: (api(`${b}/rulesets`) as unknown as Obj[]).map((x) => api(`${b}/rulesets/${x.id}`)),
    secrets: api(`${b}/actions/secrets`).total_count, environments: api(`${b}/environments`).total_count,
  };
}

if (import.meta.main) {
  const { values: o } = parseArgs({ options: { repo: { type: "string" }, save: { type: "string" }, from: { type: "string" } } });
  let s: Snapshot;
  try {
    s = o.from ? JSON.parse(readFileSync(o.from, "utf8"))
      : snapshot(o.repo ?? execFileSync("gh", ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"], { encoding: "utf8" }).trim());
  } catch (e) { console.error(`repo-settings: cannot read settings: ${e instanceof Error ? e.message : e}`); process.exit(2); }
  if (o.save) writeFileSync(o.save, JSON.stringify(s, null, 2) + "\n");
  const p = settingsProblems(s);
  console.log(p.length ? p.map((x) => `- ${x}`).join("\n") : "repository settings match DS-06");
  process.exit(p.length ? 1 : 0);
}
