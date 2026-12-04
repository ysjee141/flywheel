import assert from "node:assert/strict";
import { test } from "node:test";
import { GITHUB_ACTIONS_APP, settingsProblems, type Snapshot } from "../repo-settings.ts";

function good(): Snapshot {
  return {
    repo: { visibility: "public", allow_merge_commit: false, allow_rebase_merge: false, allow_squash_merge: true,
      allow_auto_merge: false, delete_branch_on_merge: true, has_wiki: false, has_projects: false, has_issues: true,
      security_and_analysis: { secret_scanning: { status: "enabled" }, secret_scanning_push_protection: { status: "enabled" } } },
    actions: { enabled: true, allowed_actions: "all", sha_pinning_required: true },
    workflow: { default_workflow_permissions: "read", can_approve_pull_request_reviews: false },
    vulnerabilityAlerts: true, automatedFixes: { enabled: false }, privateReporting: { enabled: true },
    rulesets: [
      { target: "branch", enforcement: "active", bypass_actors: [], conditions: { ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] } },
        rules: [{ type: "deletion" }, { type: "non_fast_forward" }, { type: "required_linear_history" },
          { type: "pull_request", parameters: { allowed_merge_methods: ["squash"] } },
          { type: "required_status_checks", parameters: { strict_required_status_checks_policy: true, do_not_enforce_on_create: false,
            required_status_checks: [{ context: "checks", integration_id: GITHUB_ACTIONS_APP }] } }] },
      { target: "tag", enforcement: "active", bypass_actors: [], conditions: { ref_name: { include: ["refs/tags/rel/**"], exclude: [] } },
        rules: [{ type: "update" }, { type: "deletion" }] },
    ],
    secrets: 0, environments: 0,
  };
}

test("the expected settings have no problems", () => assert.deepEqual(settingsProblems(good()), []));

test("each drift is reported (DS-06 test 추가-3)", () => {
  const cases: [string, (s: Snapshot) => void, RegExp][] = [
    ["ruleset set to evaluate", (s) => { s.rulesets[0].enforcement = "evaluate"; }, /main ruleset enforcement/],
    ["bypass actor added", (s) => { s.rulesets[0].bypass_actors = [{ actor_type: "RepositoryRole" }]; }, /main ruleset: has bypass/],
    ["check from any app", (s) => { s.rulesets[0].rules[4].parameters.required_status_checks = [{ context: "checks" }]; }, /required check "checks"/],
    ["not strict", (s) => { s.rulesets[0].rules[4].parameters.strict_required_status_checks_policy = false; }, /strict status checks/],
    ["merge methods widened", (s) => { s.rulesets[0].rules[3].parameters.allowed_merge_methods = ["squash", "merge"]; }, /merge methods/],
    ["force push allowed", (s) => { s.rulesets[0].rules.splice(1, 1); }, /no non_fast_forward/],
    ["no tag ruleset", (s) => { s.rulesets.pop(); }, /no ruleset for rel/],
    ["tag deletion allowed", (s) => { s.rulesets[1].rules.pop(); }, /tag ruleset: no deletion/],
    ["a secret", (s) => { s.secrets = 1; }, /repository secrets/],
    ["merge commits on", (s) => { s.repo.allow_merge_commit = true; }, /allow_merge_commit/],
    ["write token", (s) => { s.workflow.default_workflow_permissions = "write"; }, /default_workflow_permissions/],
    ["tags allowed for actions", (s) => { s.actions.sha_pinning_required = false; }, /sha_pinning_required/],
    ["main excluded", (s) => { s.rulesets[0].conditions.ref_name.exclude = ["refs/heads/main"]; }, /main ruleset: has exclude/],
    ["tag excluded", (s) => { s.rulesets[1].conditions.ref_name.exclude = ["refs/tags/rel/x"]; }, /tag ruleset: has exclude/],
    ["checks skipped on create", (s) => { s.rulesets[0].rules[4].parameters.do_not_enforce_on_create = true; }, /do_not_enforce_on_create/],
    ["actions policy changed", (s) => { s.actions.allowed_actions = "selected"; }, /allowed_actions/],
    ["actions off", (s) => { s.actions.enabled = false; }, /actions enabled/],
    ["push protection off", (s) => { s.repo.security_and_analysis.secret_scanning_push_protection.status = "disabled"; }, /push_protection/],
  ];
  for (const [name, change, expect] of cases) {
    const s = good(); change(s);
    const p = settingsProblems(s);
    assert.equal(p.length, 1, `${name}: ${p.join("; ")}`);
    assert.match(p[0], expect, name);
  }
});
