// Auth-value scan for the Codex reviewer's output (BH-14, DS-13 5.3, §9.6.2 rule 5).
// The wrapper lets Codex read its own auth file, so a verdict that carries any piece of it is thrown away.
const FRAGMENT = 12;

/** Secret strings in a Codex auth.json: keys naming a token, secret or key, or ending in _id (client_id is public). */
export function authValues(json: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown, key: string) => {
    if (typeof v === "string") {
      if (v.length >= FRAGMENT && key !== "client_id" && /token|secret|key|_id$/i.test(key)) out.push(v);
    } else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, Array.isArray(v) ? key : k);
  };
  walk(json, "");
  return out;
}

/** True when any output holds a value as is, JSON-escaped, base64/base64url, or any 12-character piece of it
 *  or of its base64. Never returns or prints what it found. */
export function scanAuthLeak(outputs: string[], values: string[]): boolean {
  const whole = new Set<string>(), pieces = new Set<string>();
  for (const v of values) {
    const b64 = Buffer.from(v, "utf8").toString("base64"), b64u = Buffer.from(v, "utf8").toString("base64url");
    for (const f of [v, JSON.stringify(v).slice(1, -1), b64, b64u]) {
      whole.add(f);
      for (let i = 0; i + FRAGMENT <= f.length; i++) pieces.add(f.slice(i, i + FRAGMENT));
    }
  }
  for (const o of outputs) {
    for (const w of whole) if (o.includes(w)) return true;
    for (let i = 0; i + FRAGMENT <= o.length; i++) if (pieces.has(o.slice(i, i + FRAGMENT))) return true;
  }
  return false;
}
