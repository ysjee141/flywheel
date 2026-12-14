// Baseline and waivers (DS-05 5.1, 6). A malformed file stops the whole check (exit 2), it is never ignored.
import { existsSync, readFileSync } from "node:fs";
import YAML from "yaml";

export class InputError extends Error {}

export function readBaseline(file: string, checker: string): Set<string> {
  if (!existsSync(file)) return new Set();
  let b: unknown;
  try { b = JSON.parse(readFileSync(file, "utf8")); } catch (e) { throw new InputError(`${file}: ${(e as Error).message}`); }
  const o = b as { schema?: unknown; checker?: unknown; fingerprints?: unknown };
  if (o?.schema !== 1 || o.checker !== checker || !Array.isArray(o.fingerprints) || !o.fingerprints.every((f) => typeof f === "string" && /^[0-9a-f]{16}$/.test(f)))
    throw new InputError(`${file}: expected {"schema":1,"checker":"${checker}","fingerprints":[16 hex, ...]}`);
  return new Set(o.fingerprints as string[]);
}

export interface Waiver { rule: string; path: string; symbol?: string; reason: string; expires: string }

const isWaiver = (w: Record<string, unknown>) =>
  typeof w.rule === "string" && typeof w.path === "string" && (w.symbol === undefined || typeof w.symbol === "string") &&
  typeof w.reason === "string" && w.reason.trim().length >= 10 && typeof w.expires === "string" && /^\d{4}-\d{2}-\d{2}$/.test(w.expires) && new Date(`${w.expires}T00:00:00Z`).toJSON()?.startsWith(w.expires) === true &&
  Object.keys(w).every((k) => ["rule", "path", "symbol", "reason", "expires"].includes(k));

/** YAML without anchors, aliases or custom tags (DS-05 5.5, 9.2). */
export function readStrictYaml(file: string): unknown {
  const doc = YAML.parseDocument(readFileSync(file, "utf8"), { customTags: [], merge: false, maxAliasCount: 0 });
  let bad = doc.errors[0]?.message;
  YAML.visit(doc, (_k, n) => {
    if (YAML.isAlias(n) || ((YAML.isScalar(n) || YAML.isCollection(n)) && (n.anchor || n.tag))) { bad = "anchors, aliases and tags are not allowed"; return YAML.visit.BREAK; }
  });
  if (bad) throw new InputError(`${file}: ${bad}`);
  return doc.toJS();
}

export function readWaivers(file: string): Waiver[] {
  if (!existsSync(file)) return [];
  const list = readStrictYaml(file) ?? [];
  if (!Array.isArray(list) || !list.every((w) => w && typeof w === "object" && isWaiver(w)))
    throw new InputError(`${file}: each waiver needs rule, path, reason (10+ characters), expires (YYYY-MM-DD), and optional symbol`);
  return list as Waiver[];
}
