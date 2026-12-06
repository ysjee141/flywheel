// RunSpec -> sandbox-exec profile for macOS (DS-01 5.6). Not run on a Mac yet (W0-9 has no macOS host), so the
// backend is not registered; only the translation and its text are tested.
// shortcut: system read paths are a first guess; confirm them with V-01~05 on a Mac before registering the backend.
import { realpathSync } from "node:fs";
import { err, type Result, type RunSpec } from "../types.ts";

const SYSTEM_READ = ["/usr", "/bin", "/sbin", "/System", "/Library", "/private/etc", "/private/var/db/dyld", "/dev"];

// a path goes into the profile as a quoted string: a quote, backslash or control character could end it early
const BAD = /["\\\u0000-\u001f\u007f]/;
// Seatbelt matches resolved paths (macOS /var/folders is really /private/var/folders)
const resolve = (p: string) => { try { return realpathSync(p); } catch { return p; } };
const q = (p: string) => `"${p}"`;

export function seatbeltProfile(s: RunSpec): Result<string[]> {
  // check what goes into the profile: a link with a plain name can resolve to a name with a quote
  const ro = s.readOnly.map(resolve), rw = s.writable.map(resolve);
  const bad = [...s.readOnly, ...s.writable, s.cwd, ...ro, ...rw].find((p) => BAD.test(p));
  if (bad !== undefined) return err("FW-E-INPUT", `path has a quote, backslash or control character: ${JSON.stringify(bad)}`);
  const lines = [
    "(version 1)",
    "(deny default)",
    "(allow process-exec process-fork)",
    "(allow signal (target self))",
    "(allow sysctl-read)",
    // many programs write to /dev/null; nothing else under /dev is writable
    '(allow file-write* (literal "/dev/null"))',
    `(allow file-read* ${SYSTEM_READ.map((p) => `(subpath ${q(p)})`).join(" ")})`,
    ...ro.map((p) => `(allow file-read* (subpath ${q(p)}))`),
    ...rw.map((p) => `(allow file-read* file-write* (subpath ${q(p)}))`),
    // no network rule: (deny default) covers network*; proxySock comes with DS-12
  ];
  return { ok: true, value: ["-p", lines.join("\n")] };
}
