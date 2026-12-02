// RunSpec -> backend arguments (DS-01 7.1). Signature differs from DS-01: the policy is in RunSpec until DS-05.
import path from "node:path";
import { err, type BackendId, type Result, type RunSpec } from "../types.ts";

const SYSTEM = ["--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin", "--symlink", "usr/sbin", "/sbin",
  "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64",
  // only the /etc entries programs need to start (design 4); -try: some PCs lack some of them
  ...["passwd", "group", "nsswitch.conf", "hosts", "ld.so.cache", "ld.so.conf", "ld.so.conf.d", "alternatives",
    "ssl", "ca-certificates", "localtime", "mime.types"].flatMap((e) => ["--ro-bind-try", `/etc/${e}`, `/etc/${e}`]),
  "--proc", "/proc", "--dev", "/dev"];
// new namespaces for everything (net, pid, ipc, uts, user, cgroup); new session blocks TIOCSTI
const ISOLATE = ["--unshare-all", "--new-session", "--die-with-parent", "--clearenv", "--cap-drop", "ALL"];
// a bind may not be one of these, inside one, or above one (binding "/var" would bring "/var/run")
const FORBIDDEN = ["/proc", "/dev", "/sys", "/run", "/var/run", "/etc", "/usr", "/home", "/mnt", "/root", "/boot"];

/** Absolute, normalized, not a system root, no "..". */
export function pathProblem(p: string): string | undefined {
  if (!path.isAbsolute(p) || p.includes("\0")) return `not an absolute path: ${p}`;
  if (path.normalize(p) !== p) return `not normalized: ${p}`;
  if (p === "/" || FORBIDDEN.some((f) => inside(p, f) || inside(f, p))) return `system path cannot be bound: ${p}`;
}

const inside = (p: string, dir: string) => p === dir || p.startsWith(dir.endsWith("/") ? dir : dir + "/");

export function specProblems(s: RunSpec): string[] {
  const p = [...s.readOnly, ...s.writable, s.cwd].map(pathProblem).filter((x): x is string => !!x);
  if (!s.argv.length) p.push("argv is empty");
  if (!s.writable.some((w) => inside(s.cwd, w))) p.push(`cwd ${s.cwd} is not inside a writable path`);
  for (const k of Object.keys(s.env)) if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) p.push(`bad env name: ${k}`);
  const l = s.limits;
  for (const [k, v] of Object.entries(l)) if (!Number.isInteger(v) || v <= 0) p.push(`limit ${k} must be a positive integer`);
  if (s.network !== "none") p.push("network through proxySock is not available until the DS-12 relay exists");
  return p;
}

/** bwrap arguments up to (not including) "--" and the command. */
export function translatePolicy(s: RunSpec, backend: BackendId): Result<string[]> {
  if (backend !== "bwrap") return err("FW-E-SANDBOX", `${backend} backend comes with W0-9`);
  const p = specProblems(s);
  if (p.length) return err("FW-E-INPUT", p.join("; "));
  return { ok: true, value: [
    ...ISOLATE, ...SYSTEM,
    "--size", String(s.limits.tmpMiB * 1048576), "--tmpfs", "/tmp",
    ...s.readOnly.flatMap((d) => ["--ro-bind", d, d]),
    ...s.writable.flatMap((d) => ["--bind", d, d]),
    ...Object.entries(s.env).flatMap(([k, v]) => ["--setenv", k, v]),
    "--chdir", s.cwd,
  ] };
}
