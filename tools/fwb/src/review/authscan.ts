// Auth-value scan for the Codex reviewer's output (BH-14, DS-13 5.3, §9.6.2 rule 5).
// The wrapper lets Codex read its own auth file, so a verdict that carries any piece of it is thrown away.
const FRAGMENT = 12;

export interface AuthEntry { key: string; value: string }

/** Secret strings in a Codex auth.json: keys naming a token, secret or key, or ending in _id (client_id is public). */
export function authEntries(json: unknown): AuthEntry[] {
  const out: AuthEntry[] = [];
  const walk = (v: unknown, key: string) => {
    if (typeof v === "string") {
      if (v.length >= FRAGMENT && key !== "client_id" && /token|secret|key|_id$/i.test(key)) out.push({ key, value: v });
    } else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, Array.isArray(v) ? key : k);
  };
  walk(json, "");
  return out;
}
export const authValues = (json: unknown) => authEntries(json).map((e) => e.value);

export interface Leak { key: string; output: number; kind: "whole" | "piece" }

/** Finds an output holding a value as is, JSON-escaped, base64/base64url, or any 12-character piece of it or of its
 *  base64. Reports only which key, which output and which kind, never the text found. */
export function findAuthLeak(outputs: string[], entries: AuthEntry[]): Leak | null {
  const whole = new Map<string, string>(), pieces = new Map<string, string>();
  const forms = (v: string) => [v, JSON.stringify(v).slice(1, -1), Buffer.from(v, "utf8").toString("base64"), Buffer.from(v, "utf8").toString("base64url")];
  for (const { key, value: v } of entries) {
    for (const f of forms(v)) whole.set(f, key);
    // a JWT's header ({"alg":"RS256","kid":…}) is public and shared by every token, so any JWT in a reviewed file
    // matched it (W0-7, W0-8 false discards). Pieces come from the payload and signature only.
    const secret = /^eyJ[\w-]+\.[\w-]+\.[\w-]*$/.test(v) ? v.slice(v.indexOf(".") + 1) : v;
    for (const f of forms(secret))
      for (let i = 0; i + FRAGMENT <= f.length; i++) if (!pieces.has(f.slice(i, i + FRAGMENT))) pieces.set(f.slice(i, i + FRAGMENT), key);
  }
  for (let n = 0; n < outputs.length; n++) {
    const o = outputs[n];
    for (const [w, key] of whole) if (o.includes(w)) return { key, output: n, kind: "whole" };
    for (let i = 0; i + FRAGMENT <= o.length; i++) {
      const key = pieces.get(o.slice(i, i + FRAGMENT));
      if (key) return { key, output: n, kind: "piece" };
    }
  }
  return null;
}
export const scanAuthLeak = (outputs: string[], values: string[]) =>
  findAuthLeak(outputs, values.map((value) => ({ key: "?", value }))) !== null;
