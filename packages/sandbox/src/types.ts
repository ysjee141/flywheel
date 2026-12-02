// Sandbox backend interface (DS-01 7.1). BasePolicy comes with DS-05; until then RunSpec carries the policy.
export type HostKind = "linux" | "wsl2" | "macos";
export type BackendId = "bwrap" | "seatbelt" | "docker";
export type SandboxErrorCode = "FW-E-SANDBOX" | "FW-E-INPUT";

export interface ProbeResult {
  backend: BackendId;
  host: HostKind;
  version: string;
  passedTests: string[];     // test IDs that last passed on this host (e.g. "SB-07")
  autoMergeAllowed: boolean; // §5.5.6 rule 2: true only when every required test passed
}

export interface Limits { wallSeconds: number; memoryMiB: number; processes: number; tmpMiB: number; outputMiB: number }

export interface RunSpec {
  taskId: string;
  argv: string[];                 // never a shell string
  cwd: string;                    // must be inside a writable path
  readOnly: string[];             // visible read-only
  writable: string[];             // writable (task folder, task tmp)
  network: "none" | { proxySock: string };
  limits: Limits;
  env: Record<string, string>;    // only these; the host environment is never passed
}

export interface RunOutcome {
  exitCode: number;
  signal?: string;
  limitHit?: "wall" | "memory" | "processes" | "disk" | "output";
  stdoutPath: string;
  stderrPath: string;
}

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; code: SandboxErrorCode; retryable: boolean; message: string };

export interface SandboxBackend {
  probe(): Promise<Result<ProbeResult>>;
  run(spec: RunSpec, signal: AbortSignal): Promise<Result<RunOutcome>>;
}

export const err = (code: SandboxErrorCode, message: string, retryable = false): { ok: false; code: SandboxErrorCode; retryable: boolean; message: string } =>
  ({ ok: false, code, retryable, message });
