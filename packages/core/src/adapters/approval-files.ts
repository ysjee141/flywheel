// The files an approval is exchanged through (DS-04 4.1): approvals/<id>/payload.json out, assertion.json or denial.json in.
// The approval page (fw-approve) can write in approvals/<id>/, so nothing there is trusted: no link is followed.
import { chmodSync, chownSync, closeSync, constants, fstatSync, mkdirSync, openSync, readSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

export const MAX_FILE = 64 * 1024;

function folder(dir: string, mode: number, gid: number | undefined) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (gid !== undefined) chownSync(dir, process.getuid!(), gid);
  chmodSync(dir, gid === undefined ? 0o700 : mode);
}

/** Writes payload.json whole or not at all; the rename is the last step. With gid (fw-approval) the group reads the file
 *  and may add its own; the sticky bit keeps it from removing or replacing this one. */
export function writePayload(root: string, id: string, text: string, gid?: number) {
  const dir = path.join(root, id), tmp = path.join(dir, ".payload.json.tmp");
  folder(root, 0o2750, gid);
  folder(dir, 0o3770, gid);
  rmSync(tmp, { recursive: true, force: true });
  writeFileSync(tmp, text, { mode: 0o600, flag: "wx" });
  if (gid !== undefined) { chownSync(tmp, process.getuid!(), gid); chmodSync(tmp, 0o640); }
  renameSync(tmp, path.join(dir, "payload.json"));
}

/** null when there is no such file; throws for anything but a regular file of at most 64 KiB of UTF-8. */
export function readShared(root: string, id: string, name: string): string | null {
  let fd: number;
  try { fd = openSync(path.join(root, id, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
  try {
    if (!fstatSync(fd).isFile()) throw new Error("not a regular file");
    const buf = Buffer.alloc(MAX_FILE + 1);
    let n = 0;
    for (let r; n < buf.length && (r = readSync(fd, buf, n, buf.length - n, null)) > 0;) n += r;
    if (n > MAX_FILE) throw new Error("larger than 64 KiB");
    return new TextDecoder("utf-8", { fatal: true }).decode(buf.subarray(0, n));
  } finally { closeSync(fd); }
}
