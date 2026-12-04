// Unit tests for fw-agent-launch's pure checks (W0-2 AC-2). Host checks run on the leader PC (launch-check.sh).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  checkArgs, claudeEnv, envFileText, finalSettings, launchProblems, LaunchError, managerVarNames, memoryMiB,
  missingTools, resultExit, settingsProblems, STALE_MS, staleEnvFiles, systemdArgs, type Launch,
} from "../fw-agent-launch.ts";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const ID = "tsk_01abcdefghijklmnopqrstuvwx";
const policySettings = () => JSON.parse(execFileSync("python3", [path.join(ROOT, "tools/verify/isolation/make-launch.py"), "--settings-only"], { encoding: "utf8" }));
const launch = (over: Partial<Launch> = {}): Launch => ({
  schema: 1, task_id: ID, repo: "flywheel", base_branch: "main", base_sha: "a".repeat(40), step_seq: 0,
  start_ref: "main", start_sha: "a".repeat(40), claude_version: "2.1.332", model_id: "haiku",
  max_turns: 8, wall_seconds: 600, policy_hash: "b".repeat(64), settings: policySettings(),
  prompt_file: "prompt.md", agents_md_file: "AGENTS.md", ...over,
});
const code = (f: () => unknown) => { try { f(); } catch (e) { if (e instanceof LaunchError) return e.code; throw e; } return 0; };

test("arguments: one lowercase task id, no modes, no shell strings", () => {
  assert.equal(checkArgs([ID]), ID);
  for (const a of [[], [ID, ID], ["--stop"], ["--stop", ID], ["bad-id"], [ID.toUpperCase()], [`${ID};id`]]) assert.equal(code(() => checkArgs(a)), 2, a.join(" "));
});

test("launch.json schema: unknown, missing and malformed fields", () => {
  assert.deepEqual(launchProblems(launch(), ID), []);
  assert.deepEqual(launchProblems(launch({ limits: { memory_mib: 256, processes: 64 } }), ID), []);
  const bad: [Partial<Launch> | Record<string, unknown>, RegExp][] = [
    [{ repo: "../etc" }, /repo/], [{ start_ref: "a/../b" }, /start_ref/], [{ base_sha: "xyz" }, /base_sha/],
    [{ prompt_file: "../token" }, /prompt_file/], [{ wall_seconds: 7200 }, /wall_seconds/], [{ extra: 1 }, /unknown field/],
    [{ limits: { processes: 5000 } }, /limits/], [{ task_id: "tsk_" + "z".repeat(26) }, /does not match/],
  ];
  for (const [over, re] of bad) assert.match(launchProblems({ ...launch(), ...over }, ID).join(";"), re);
  const { model_id, ...missing } = launch();
  assert.match(launchProblems(missing, ID).join(";"), /missing field: model_id/);
});

test("settings from policies/ pass; each broken invariant is refused", () => {
  const s = policySettings();
  assert.deepEqual(settingsProblems(s), []);
  const breaks: [(x: any) => void, RegExp][] = [
    [(x) => (x.sandbox.enabled = false), /enabled/],
    [(x) => (x.sandbox.failIfUnavailable = false), /failIfUnavailable/],
    [(x) => (x.sandbox.allowUnsandboxedCommands = true), /allowUnsandboxedCommands/],
    [(x) => (x.sandbox.network.strictAllowlist = false), /strictAllowlist/],
    [(x) => (x.sandbox.network.allowAllUnixSockets = true), /allowAllUnixSockets/],
    [(x) => (x.sandbox.filesystem.disabled = true), /disabled/],
    [(x) => (x.sandbox.excludedCommands = ["curl"]), /excludedCommands/],
    [(x) => (x.sandbox.credentials = { files: [] }), /credentials/],
    [(x) => (x.permissions.defaultMode = "bypassPermissions"), /defaultMode/],
    [(x) => x.permissions.allow.push("mcp__x"), /allow rule/],
    [(x) => (x.disableAllHooks = true), /disableAllHooks/],
    [(x) => (x.env = { ANTHROPIC_BASE_URL: "http://x" }), /env/],
    [(x) => (x.apiKeyHelper = "cat key"), /apiKeyHelper/],
  ];
  for (const [f, re] of breaks) { const x = structuredClone(s); f(x); assert.match(settingsProblems(x).join(";"), re); }
});

test("final settings hide the tokens with the 2.1.332 credentials shape and absolute deny rules", () => {
  const f = finalSettings(policySettings(), ID, true);
  assert.deepEqual(f.sandbox.credentials.envVars, [{ name: "CLAUDE_CODE_OAUTH_TOKEN", mode: "deny" }, { name: "FW_TASK_TOKEN", mode: "deny" }]);
  assert.ok(f.sandbox.credentials.files.every((x: { path: string; mode: string }) => x.path.startsWith("/") && x.mode === "deny"));
  assert.ok(f.permissions.deny.includes("Read(//var/lib/fw-agent/.config/fw/oauth-token)"));
  assert.ok(f.permissions.deny.includes(`Read(//var/lib/fw-agent/work/${ID}/launch.env)`));
  assert.equal(finalSettings(policySettings(), ID, false).sandbox.credentials.files.length, 2);
});

test("memory limit: default is half of RAM, more than half is refused", () => {
  const gib = 1024 ** 3;
  assert.equal(memoryMiB(launch(), 16 * gib), 8192);
  assert.equal(memoryMiB(launch({ limits: { memory_mib: 256 } }), 16 * gib), 256);
  assert.equal(code(() => memoryMiB(launch({ limits: { memory_mib: 9000 } }), 16 * gib)), 3);
});

test("the token goes to the environment file, never to argv", () => {
  const env = claudeEnv(launch(), "/t", "sk-ant-oat01-SECRET", "task-secret");
  const text = envFileText(env);
  assert.match(text, /^CLAUDE_CODE_OAUTH_TOKEN="sk-ant-oat01-SECRET"$/m);
  assert.equal(code(() => envFileText({ A: "x\ny" })), 2);
  assert.equal(envFileText({ A: 'q"\\' }), 'A="q\\"\\\\"\n');
  const argv = systemdArgs(launch({ limits: { memory_mib: 256, processes: 64 } }), 256, "/r", "/t/launch.env", finalSettings(policySettings(), ID, true));
  assert.ok(!argv.join(" ").includes("SECRET"));
  for (const p of ["MemoryMax=256M", "MemorySwapMax=0", "TasksMax=64", "RuntimeMaxSec=600", "EnvironmentFile=/t/launch.env"])
    assert.ok(argv.includes(`--property=${p}`), p);
  assert.deepEqual(argv.slice(argv.indexOf("--setting-sources"), argv.indexOf("--setting-sources") + 2), ["--setting-sources", ""]);
  for (const f of ["--bare", "--dangerously-skip-permissions", "--add-dir"]) assert.ok(!argv.includes(f), f);
});

test("systemd result -> exit code", () => {
  assert.deepEqual(resultExit("success"), { code: 0 });
  assert.deepEqual(resultExit("exit-code"), { code: 0 });
  assert.deepEqual(resultExit("oom-kill"), { code: 6, message: "FW-E-SANDBOX limit:memory" });
  assert.deepEqual(resultExit("timeout"), { code: 6, message: "FW-E-SANDBOX limit:wall" });
  assert.equal(resultExit("signal").code, 6);
});

test("sandbox tools are looked up only in the fixed PATH", () => {
  assert.deepEqual(missingTools(["sh"], ["/bin", "/usr/bin"]), []);
  assert.deepEqual(missingTools(["socat"], ["/nonexistent"]), ["socat"]);
});

test("manager variables are unset by name, including the per-service ones", () => {
  const names = managerVarNames("HOME=/var/lib/fw-agent\nSSH_AUTH_SOCK=/run/user/999/ssh\nXDG_DATA_DIRS=/usr/share\nbad line\n");
  for (const n of ["SSH_AUTH_SOCK", "XDG_DATA_DIRS", "INVOCATION_ID", "MEMORY_PRESSURE_WRITE", "MANAGERPID"]) assert.ok(names.includes(n), n);
  assert.ok(!names.includes("bad line"));
  const argv = systemdArgs(launch(), 256, "/r", "/e", {}, ["SSH_AUTH_SOCK", "XDG_DATA_DIRS"]);
  assert.ok(argv.includes("--property=UnsetEnvironment=SSH_AUTH_SOCK XDG_DATA_DIRS"));
});

test("launch.env signals: SIGINT, SIGTERM and SIGHUP remove the file and exit 128+n", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "fw-launch-sig-"));
  const mod = path.join(ROOT, "tools/launch/fw-agent-launch.ts");
  try {
    for (const [sig, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]] as const) {
      const f = path.join(dir, `launch-${sig}.env`);
      const child = spawn(process.execPath, ["--input-type=module", "-e", `
        import { writeFileSync } from "node:fs";
        import { guardSecret } from ${JSON.stringify(mod)};
        // the guard under test stays on; a second, decoy guard is put on and taken off to check that
        // taking a guard off removes only its own handlers
        guardSecret(process.argv[1]); writeFileSync(process.argv[1], "TOKEN=x");
        const takeOffDecoy = guardSecret("/nonexistent");
        if (process.listenerCount("SIGTERM") !== 2) process.exit(9);
        takeOffDecoy();
        if (process.listenerCount("SIGTERM") !== 1) process.exit(9);
        console.log("ready"); setInterval(() => {}, 1000);`, f], { stdio: ["ignore", "pipe", "inherit"] });
      await new Promise<void>((res) => child.stdout.once("data", () => res()));
      assert.ok(existsSync(f), `${sig}: file written`);
      const exit = new Promise<number | null>((res) => child.on("exit", (c) => res(c)));
      child.kill(sig);
      assert.equal(await exit, code, sig);
      assert.ok(!existsSync(f), `${sig}: file removed`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("stale launch.env: only launch.env files and links older than 5 minutes are picked", () => {
  const work = mkdtempSync(path.join(os.tmpdir(), "fw-launch-stale-"));
  try {
    const now = Date.now(), old = (now - STALE_MS - 60000) / 1000, fresh = (now - 60000) / 1000;
    const put = (task: string, name: string, at: number) => {
      mkdirSync(path.join(work, task), { recursive: true });
      const f = path.join(work, task, name); writeFileSync(f, "x"); utimesSync(f, at, at); return f;
    };
    const oldFile = put("tsk_a", "launch.env", old);
    put("tsk_b", "launch.env", fresh);
    put("tsk_c", "other.env", old);
    const target = put("tsk_d", "keep.txt", old);
    const link = path.join(work, "tsk_d", "launch.env");
    symlinkSync(target, link);
    execFileSync("touch", ["-h", "-d", `@${Math.floor(old)}`, link]);
    assert.deepEqual(staleEnvFiles(work, now).sort(), [oldFile, link].sort());
    for (const f of staleEnvFiles(work, now)) rmSync(f, { force: true });
    assert.ok(existsSync(target), "a link's target stays");
    assert.deepEqual(staleEnvFiles(path.join(work, "missing"), now), []);
  } finally { rmSync(work, { recursive: true, force: true }); }
});
