// The approval page's files under --dir (DS-04 4.1). Everything is read with parseStrict, never JSON.parse.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseStrict, type StoredCredential } from "../../../packages/approval-verify/src/index.ts";

export const ID_RE = /^apr_[A-Za-z0-9]{1,64}$/, TOKEN_RE = /^[A-Za-z0-9_-]{43}$/, CAND_RE = /^[0-9a-f]{16}$/;
export const paths = (dir: string) => ({
  approval: (id: string) => join(dir, "approvals", id),
  payload: (id: string) => join(dir, "approvals", id, "payload.json"),
  assertion: (id: string) => join(dir, "approvals", id, "assertion.json"),
  attempts: (id: string) => join(dir, "approvals", id, "attempts"),
  token: (t: string) => join(dir, "register", "tokens", `${t}.json`),
  candidate: (c: string) => join(dir, "register", `${c}.json`),
  credentials: join(dir, "credentials.json"),
});

/** null when the file is missing; throws on bad JSON so a broken file is never treated as absent */
export function readJson(file: string): unknown {
  let text: string;
  try { text = readFileSync(file, "utf8"); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return null; throw e; }
  const r = parseStrict(text);
  if (!r.ok) throw new Error(`${file}: ${r.message}`);
  return r.value;
}

/** exclusive: fail with EEXIST rather than overwrite (a decision is written once) */
export function writeJson(file: string, value: unknown, exclusive = false) {
  mkdirSync(join(file, ".."), { recursive: true, mode: 0o750 });
  writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { mode: 0o640, flag: exclusive ? "wx" : "w" });
}

export function loadCredentials(dir: string): StoredCredential[] {
  const v = readJson(paths(dir).credentials) as { credentials?: StoredCredential[] } | null;
  return v?.credentials ?? [];
}
