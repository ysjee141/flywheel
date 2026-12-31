// Listening on a core socket (DS-10 5.8), shared by agent.sock and control.sock.
import { lstatSync, unlinkSync } from "node:fs";
import net from "node:net";

/** A socket left by a crash is removed. A socket that may still have a server, or any other file, is refused. */
export async function removeStaleSocket(path: string) {
  let st;
  try { st = lstatSync(path); } catch { return; }
  if (!st.isSocket()) throw new Error(`${path} exists and is not a socket`);
  // only a refused connection proves no server; any other error (EACCES) or no answer in 1 second is taken as in use
  const dead = await new Promise<boolean>((res) => {
    const c = net.connect(path).once("connect", () => { c.destroy(); res(false); })
      .once("error", (e: NodeJS.ErrnoException) => res(e.code === "ECONNREFUSED"));
    c.setTimeout(1000, () => { c.destroy(); res(false); });
  });
  if (!dead) throw new Error(`${path} is in use`);
  unlinkSync(path);
}

/** Binds with umask 0177, so the file is 0600 from the moment it exists. The bind is synchronous inside listen(). */
export function listenPrivate(server: net.Server, path: string) {
  return new Promise<void>((res, rej) => {
    const old = process.umask(0o177);
    try { server.once("error", rej).listen(path, () => res()); } finally { process.umask(old); }
  });
}
