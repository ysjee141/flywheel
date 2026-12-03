#!/usr/bin/env python3
"""Builds launch.json (DS-01 7.3) from policies/ until fw-core exists (W0-2 design 3).

Usage:
  make-launch.py --task-id ID --repo NAME --sha SHA [--branch main] [--model haiku] [--max-turns 8]
                 [--wall 600] [--memory-mib N] [--processes N] [--tools-allow Read,Bash]
                 [--patch JSON] [--claude-version 2.1.332] [--policies DIR]
  make-launch.py --self-test
--patch merges a JSON object into settings (tests use it to break invariants on purpose).
"""
import argparse, json, pathlib, subprocess, sys

import yaml

ROOT = pathlib.Path(__file__).resolve().parents[3]


def settings(policies: pathlib.Path, allow=None) -> dict:
    base = yaml.safe_load((policies / "base.yaml").read_text())
    net = yaml.safe_load((policies / "network" / f"{base['sandbox']['network_profile']}.yaml").read_text())
    return {
        "permissions": {"defaultMode": "dontAsk", "allow": allow or base["permissions"]["allow"],
                        "deny": base["permissions"]["deny"]},
        "sandbox": {
            "enabled": True, "failIfUnavailable": True, "allowUnsandboxedCommands": False,
            "filesystem": base["sandbox"]["filesystem"],
            "network": {"allowedDomains": net["allowedDomains"], "strictAllowlist": True},
        },
    }


def merge(a: dict, b: dict) -> dict:
    out = dict(a)
    for k, v in b.items():
        out[k] = merge(a[k], v) if isinstance(v, dict) and isinstance(a.get(k), dict) else v
    return out


def policy_hash(policies: pathlib.Path) -> str:
    return subprocess.run([str(ROOT / "tools/install/policy-hash.sh"), str(policies)],
                          check=True, capture_output=True, text=True).stdout.strip()


def launch(a) -> dict:
    policies = pathlib.Path(a.policies)
    base = yaml.safe_load((policies / "base.yaml").read_text())
    s = merge(settings(policies, a.tools_allow.split(",") if a.tools_allow else None), json.loads(a.patch))
    out = {
        "schema": 1, "task_id": a.task_id, "repo": a.repo, "base_branch": a.branch, "base_sha": a.sha,
        "step_seq": 0, "start_ref": a.branch, "start_sha": a.sha, "claude_version": a.claude_version,
        "model_id": a.model, "max_turns": a.max_turns,
        "wall_seconds": min(a.wall, base["limits"]["wall_seconds"]), "policy_hash": policy_hash(policies),
        "settings": s, "prompt_file": "prompt.md", "agents_md_file": "AGENTS.md",
    }
    limits = {k: v for k, v in {"memory_mib": a.memory_mib, "processes": a.processes}.items() if v}
    if limits:
        out["limits"] = limits
    return out


def self_test() -> None:
    p = ROOT / "policies"
    s = settings(p)
    assert s["sandbox"]["failIfUnavailable"] is True and s["sandbox"]["allowUnsandboxedCommands"] is False
    assert s["sandbox"]["network"]["strictAllowlist"] is True and s["permissions"]["defaultMode"] == "dontAsk"
    # permission paths: "//x" absolute, "~/x" home; a single "/x" is project-relative and would protect nothing
    for r in s["permissions"]["deny"]:
        inner = r[r.index("(") + 1:-1]
        assert not (inner.startswith("/") and not inner.startswith("//")), f"single-slash rule: {r}"
    assert merge({"a": {"b": 1, "c": 2}}, {"a": {"b": 3}}) == {"a": {"b": 3, "c": 2}}
    h = policy_hash(p)
    assert len(h) == 64 and h == policy_hash(p)
    print("make-launch self-test ok")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--self-test", action="store_true")
    ap.add_argument("--task-id"); ap.add_argument("--repo"); ap.add_argument("--sha")
    ap.add_argument("--branch", default="main"); ap.add_argument("--model", default="haiku")
    ap.add_argument("--max-turns", type=int, default=8); ap.add_argument("--wall", type=int, default=600)
    ap.add_argument("--memory-mib", type=int); ap.add_argument("--processes", type=int)
    ap.add_argument("--tools-allow"); ap.add_argument("--patch", default="{}")
    ap.add_argument("--claude-version", default="2.1.332")
    ap.add_argument("--policies", default=str(ROOT / "policies"))
    ap.add_argument("--settings-only", action="store_true", help="print only the settings object")
    a = ap.parse_args()
    if a.self_test:
        return self_test()
    if a.settings_only:
        return print(json.dumps(settings(pathlib.Path(a.policies))))
    if not (a.task_id and a.repo and a.sha):
        ap.error("--task-id, --repo and --sha are required")
    print(json.dumps(launch(a), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    sys.exit(main())
