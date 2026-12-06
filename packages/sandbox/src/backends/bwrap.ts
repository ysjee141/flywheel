// bwrap backend for Linux and WSL2 (DS-01 5.6). Each run is a transient systemd user service, so memory,
// task and time limits come from the cgroup and systemd reports why it stopped (oom-kill, timeout).
import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { translatePolicy } from "../policy/translate.ts";
import { err, type HostKind, type ProbeResult, type Result, type RunOutcome, type RunSpec, type SandboxBackend } from "../types.ts";

const BWRAP = "/usr/bin/bwrap", SYSTEMD_RUN = "/usr/bin/systemd-run", SYSTEMCTL = "/usr/bin/systemctl";
// shortcut: no record of passed SB tests yet, so auto-merge stays off; wire it to the results file in W0-9
const PASSED: string[] = [];

/** Environment systemd-run needs to reach the caller's user manager. Nothing else is passed on. */
function busEnv(): Record<string, string> | undefined {
  const dir = process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.()}`;
  return spawnSync("test", ["-S", `${dir}/bus`]).status === 0
    ? { PATH: "/usr/bin:/bin", XDG_RUNTIME_DIR: dir, DBUS_SESSION_BUS_ADDRESS: `unix:path=${dir}/bus` } : undefined;
}

export function unitArgs(spec: RunSpec, unit: string, box: string[]): string[] {
  const l = spec.limits;
  return ["--user", "--wait", "--pipe", "--collect", `--unit=${unit}`,
    ...[`MemoryMax=${l.memoryMiB}M`, "MemorySwapMax=0", `TasksMax=${l.processes}`, `RuntimeMaxSec=${l.wallSeconds}`,
      "TimeoutStopSec=5", "KillMode=control-group"].map((p) => `--property=${p}`),
    "--", BWRAP, ...box, "--", ...spec.argv];
}

/** systemd "Finished with result" -> limitHit. */
export function limitFrom(result: string | undefined): RunOutcome["limitHit"] {
  return result === "oom-kill" ? "memory" : result === "timeout" ? "wall" : undefined;
}

export class BwrapBackend implements SandboxBackend {
  host: HostKind;
  constructor(host: HostKind = "linux") { this.host = host; }

  async probe(): Promise<Result<ProbeResult>> {
    const v = spawnSync(BWRAP, ["--version"], { encoding: "utf8" });
    if (v.status !== 0) return err("FW-E-SANDBOX", "bwrap is not installed");
    const t = spawnSync(BWRAP, ["--unshare-all", "--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin",
      "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64", "--", "/usr/bin/true"], { encoding: "utf8" });
    if (t.status !== 0) return err("FW-E-SANDBOX", `bwrap cannot create namespaces: ${t.stderr.trim()}`);
    if (!busEnv()) return err("FW-E-SANDBOX", "no systemd user manager (needed for resource limits)");
    return { ok: true, value: { backend: "bwrap", host: this.host, version: v.stdout.trim(), passedTests: PASSED, autoMergeAllowed: false } };
  }

  async run(spec: RunSpec, signal: AbortSignal): Promise<Result<RunOutcome>> {
    const box = translatePolicy(spec, "bwrap");
    if (!box.ok) return box;
    const env = busEnv();
    if (!env) return err("FW-E-SANDBOX", "no systemd user manager", true);
    const dir = mkdtempSync(path.join(os.tmpdir(), "fw-sbx-"));
    const out = { stdoutPath: path.join(dir, "stdout"), stderrPath: path.join(dir, "stderr") };
    const unit = `fw-sbx-${spec.taskId.replace(/[^A-Za-z0-9_-]/g, "")}-${process.pid}-${Date.now()}`;
    const child = spawn(SYSTEMD_RUN, unitArgs(spec, unit, box.value), { env, stdio: ["ignore", "pipe", "pipe"] });
    const state = { bytes: 0, limitHit: undefined as RunOutcome["limitHit"], result: undefined as string | undefined };
    let wanted = false;
    // keep killing until the command exits: a kill that lands after the unit exists but before bwrap starts
    // succeeds and kills nothing, and stopping there let an aborted command run to its wall limit (W0-9 CI)
    const kill = () => { if (wanted) spawnSync(SYSTEMCTL, ["--user", "kill", "--signal=KILL", unit], { env, stdio: "ignore", timeout: 5000 }); };
    // the first stop kills at once; later calls (each output chunk past the limit) leave it to the interval
    const stop = (why?: RunOutcome["limitHit"]) => { state.limitHit ??= why; if (!wanted) { wanted = true; kill(); } };
    // before the unit exists, kill fails with "Unit not loaded"; either way it repeats until the command ends
    const retry = setInterval(kill, 200);
    // the caller owns the output folder (dirname of stdoutPath) and removes it after reading
    const written = [collect(child.stdout, out.stdoutPath, spec.limits.outputMiB, state, stop),
      collectErr(child.stderr, out.stderrPath, spec.limits.outputMiB, state, stop)];
    const onAbort = () => stop();
    signal.addEventListener("abort", onAbort);
    if (signal.aborted) onAbort();
    const code: number = await new Promise((r) => child.on("close", (c) => r(c ?? 1)));
    clearInterval(retry);
    signal.removeEventListener("abort", onAbort);
    await Promise.all(written); // files are complete before the caller reads them
    const limitHit = state.limitHit ?? limitFrom(state.result);
    return { ok: true, value: { exitCode: code, ...(limitHit ? { limitHit } : {}), ...out } };
  }
}

type State = { bytes: number; limitHit: RunOutcome["limitHit"]; result: string | undefined };

const finished = (w: NodeJS.WritableStream) => new Promise<void>((r) => w.on("finish", () => r()));

function collect(src: NodeJS.ReadableStream, file: string, maxMiB: number, st: State, stop: (w: RunOutcome["limitHit"]) => void) {
  const w = createWriteStream(file);
  src.on("data", (d: Buffer) => {
    st.bytes += d.length;
    if (st.bytes > maxMiB * 1048576) return stop("output");
    w.write(d);
  });
  src.on("end", () => w.end());
  return finished(w);
}

/** stderr carries both the command's stderr and systemd-run's summary; keep only the result line from the latter. */
function collectErr(src: NodeJS.ReadableStream, file: string, maxMiB: number, st: State, stop: (w: RunOutcome["limitHit"]) => void) {
  const w = createWriteStream(file);
  let buf = "";
  src.on("data", (d: Buffer) => {
    st.bytes += d.length;
    if (st.bytes > maxMiB * 1048576) return stop("output");
    buf += d.toString();
    const lines = buf.split("\n"); buf = lines.pop()!;
    for (const line of lines) {
      const m = /^\s*Finished with result: (\S+)/.exec(line);
      if (m) st.result = m[1];
      else if (!/^(Running as unit:|\s*(Main processes terminated|Service runtime|CPU time consumed|Memory peak|IO bytes|IP traffic))/.test(line)) w.write(line + "\n");
    }
  });
  src.on("end", () => { if (buf) w.write(buf); w.end(); });
  return finished(w);
}
