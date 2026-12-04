// RFC 8785 (JCS), restricted (DS-04 5.1): strings, safe integers, booleans, null, arrays, objects only.
import { fail, ok, type Result } from "./result.ts";

class CanonError extends Error {}
const bad = (m: string): never => { throw new CanonError(m); };

/** Strict JSON parser. JSON.parse keeps only the last of duplicate keys and turns "1.0" into 1, so it
 *  cannot enforce the restriction; this one refuses duplicates, fractions, exponents and unsafe integers. */
export function parseStrict(text: string): Result<unknown> {
  let i = 0;
  const ws = () => { while (i < text.length && " \t\n\r".includes(text[i])) i++; };
  const value = (): unknown => {
    ws();
    const c = text[i];
    if (c === "{") {
      i++; const o: Record<string, unknown> = Object.create(null); ws();
      if (text[i] === "}") { i++; return o; }
      for (;;) {
        ws(); if (text[i] !== '"') bad(`expected key at ${i}`);
        const k = str();
        if (Object.hasOwn(o, k)) bad(`duplicate key ${JSON.stringify(k)}`);
        ws(); if (text[i++] !== ":") bad(`expected : at ${i - 1}`);
        o[k] = value(); ws();
        if (text[i] === ",") { i++; continue; }
        if (text[i++] === "}") return o;
        bad(`expected , or } at ${i - 1}`);
      }
    }
    if (c === "[") {
      i++; const a: unknown[] = []; ws();
      if (text[i] === "]") { i++; return a; }
      for (;;) {
        a.push(value()); ws();
        if (text[i] === ",") { i++; continue; }
        if (text[i++] === "]") return a;
        bad(`expected , or ] at ${i - 1}`);
      }
    }
    if (c === '"') return str();
    for (const [w, v] of [["true", true], ["false", false], ["null", null]] as const)
      if (text.startsWith(w, i)) { i += w.length; return v; }
    const m = /^-?(0|[1-9][0-9]*)([.eE][-+0-9.eE]*)?/.exec(text.slice(i));
    if (!m) bad(`unexpected character at ${i}`);
    if (m![2]) bad("only integers are allowed");
    const n = Number(m![0]);
    if (!Number.isSafeInteger(n)) bad("integer out of the safe range");
    i += m![0].length; return n;
  };
  const str = (): string => {
    const m = /^"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/.exec(text.slice(i));
    if (!m) bad(`invalid string at ${i}`);
    i += m![0].length;
    const s: string = JSON.parse(m![0]);
    if (!s.isWellFormed()) bad("unpaired surrogate");
    return s;
  };
  try {
    const v = value(); ws();
    if (i !== text.length) bad(`trailing data at ${i}`);
    return ok(v);
  } catch (e) {
    if (e instanceof CanonError) return fail("APV_CANON", e.message);
    throw e;
  }
}

/** Canonical form. Keys sort by UTF-16 code units (JS default sort), strings serialize as in ES JSON. */
export function canonicalize(value: unknown): Result<string> {
  const walk = (v: unknown): string => {
    if (v === null || typeof v === "boolean") return JSON.stringify(v);
    if (typeof v === "string") return v.isWellFormed() ? JSON.stringify(v) : bad("unpaired surrogate");
    if (typeof v === "number") return Number.isSafeInteger(v) ? String(v) : bad("only safe integers are allowed");
    if (Array.isArray(v)) return `[${v.map(walk).join(",")}]`;
    if (typeof v === "object") {
      const o = v as Record<string, unknown>;
      return `{${Object.keys(o).sort().map((k) => `${walk(k)}:${walk(o[k])}`).join(",")}}`;
    }
    return bad(`type ${typeof v} is not allowed`);
  };
  try { return ok(walk(value)); } catch (e) {
    if (e instanceof CanonError) return fail("APV_CANON", e.message);
    throw e;
  }
}
