// RunSpec -> backend arguments (DS-01 7.1). Signature differs from DS-01: the policy is in RunSpec until DS-05.
import { existsSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { seatbeltProfile } from "./seatbelt.ts";
import { err, type BackendId, type Result, type RunSpec } from "../types.ts";

const SYSTEM = ["--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin", "--symlink", "usr/sbin", "/sbin",
  "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64",
  // only the /etc entries programs need to start (design 4); -try: some PCs lack some of them
  ...["passwd", "group", "nsswitch.conf", "hosts", "ld.so.cache", "ld.so.conf", "ld.so.conf.d", "alternatives",
    "ssl", "ca-certificates", "localtime", "mime.types"].flatMap((e) => ["--ro-bind-try", `/etc/${e}`, `/etc/${e}`]),
  "--proc", "/proc", "--dev", "/dev"];
// new namespaces for everything (net, pid, ipc, uts, user, cgroup); new session blocks TIOCSTI
const ISOLATE = ["--unshare-all", "--new-session", "--die-with-parent", "--clearenv", "--cap-drop", "ALL"];
// Allow list (DS-01 6.1): a bind must sit below one of these roots, never be a root itself. Linux and macOS values
// are both listed; a root that does not exist on this host matches nothing. W0-2 used a deny list, which let
// /opt, /srv or /var/x through.
const AGENT_WORK = ["/var/lib/fw-agent/work", "/var/fw-agent/work"];
const MIRRORS = ["/var/lib/fw/mirrors", "/usr/local/var/fw/mirrors"];
const FW_LIB = ["/usr/local/lib/fw"];
export type Access = "read" | "write";
/** os.tmpdir() follows TMPDIR; a temp root of "/", the home folder or anything above it would open everything. */
function tmpRoot(): string[] {
  const t = os.tmpdir(), home = os.homedir();
  return t === "/" || !path.isAbsolute(t) || inside(home, t) || inside(t, home) ? [] : [t];
}
export function rootsFor(access: Access): string[] {
  const write = [...tmpRoot(), ...AGENT_WORK];
  return access === "write" ? write : [...write, ...MIRRORS, ...FW_LIB];
}

const below = (p: string, roots: string[]) => roots.some((r) => p.startsWith(r.endsWith("/") ? r : r + "/"));
const real = (p: string) => { try { return realpathSync(p); } catch { return p; } };
/** Where a path really points, even when it does not exist yet: resolve the deepest existing ancestor. */
function resolved(p: string): string {
  let head = p;
  const rest: string[] = [];
  while (!existsSync(head) && head !== "/") { rest.unshift(path.basename(head)); head = path.dirname(head); }
  return path.join(realpathSync(head), ...rest);
}

/** Absolute, normalized, below an allowed root, and judged again by where it really points (existing or not). */
export function pathProblem(p: string, access: Access = "read"): string | undefined {
  if (!path.isAbsolute(p) || p.includes("\0")) return `not an absolute path: ${p}`;
  if (path.normalize(p) !== p || (p.length > 1 && p.endsWith("/"))) return `not normalized: ${p}`;
  const roots = rootsFor(access);
  if (!below(p, roots)) return `not below an allowed ${access} root (${roots.join(", ")}): ${p}`;
  const r = resolved(p);
  if (!below(r, roots.map(real))) return `${p} resolves outside the allowed ${access} roots: ${r}`;
}

const inside = (p: string, dir: string) => p === dir || p.startsWith(dir.endsWith("/") ? dir : dir + "/");

export function specProblems(s: RunSpec): string[] {
  const p = [...s.readOnly.map((d) => pathProblem(d, "read")), ...[...s.writable, s.cwd].map((d) => pathProblem(d, "write"))]
    .filter((x): x is string => !!x);
  if (!s.argv.length) p.push("argv is empty");
  if (!s.writable.some((w) => inside(s.cwd, w))) p.push(`cwd ${s.cwd} is not inside a writable path`);
  for (const k of Object.keys(s.env)) if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) p.push(`bad env name: ${k}`);
  const l = s.limits;
  for (const [k, v] of Object.entries(l)) if (!Number.isInteger(v) || v <= 0) p.push(`limit ${k} must be a positive integer`);
  if (s.network !== "none") p.push("network through proxySock is not available until the DS-12 relay exists");
  return p;
}

/** Backend arguments up to (not including) the command: bwrap's up to "--", sandbox-exec's "-p <profile>". */
export function translatePolicy(s: RunSpec, backend: BackendId): Result<string[]> {
  if (backend === "docker") return err("FW-E-SANDBOX", "the docker backend is not built yet");
  const p = specProblems(s);
  if (p.length) return err("FW-E-INPUT", p.join("; "));
  if (backend === "seatbelt") return seatbeltProfile(s);
  return { ok: true, value: [
    ...ISOLATE, ...SYSTEM,
    "--size", String(s.limits.tmpMiB * 1048576), "--tmpfs", "/tmp",
    ...s.readOnly.flatMap((d) => ["--ro-bind", d, d]),
    ...s.writable.flatMap((d) => ["--bind", d, d]),
    ...Object.entries(s.env).flatMap(([k, v]) => ["--setenv", k, v]),
    "--chdir", s.cwd,
  ] };
}
