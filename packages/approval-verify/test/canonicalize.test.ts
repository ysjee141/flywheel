import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalize, checkPayload, parseStrict, payloadHash } from "../src/index.ts";
import { samplePayload } from "./sample.ts";

const canonText = (t: string) => { const p = parseStrict(t); assert.ok(p.ok, JSON.stringify(p)); const c = canonicalize(p.value); assert.ok(c.ok); return c.value; };

test("RFC 8785 3.2.3: keys sort by UTF-16 code units, strings serialize as ES JSON", () => {
  const input = String.raw`{"€":"Euro Sign","\r":"Carriage Return","דּ":"Hebrew Letter Dalet With Dagesh","1":"One","😀":"Emoji: Grinning Face","\u0080":"Control","ö":"Latin Small Letter O With Diaeresis"}`;
  // read the order from the text: Object.keys would move the integer-like key "1" first
  const out = canonText(input);
  const at = ["\\r", "1", "\u0080", "ö", "€", "😀", "דּ"].map((k) => out.indexOf(`"${k}":`));
  assert.ok(at.every((v, i) => v >= 0 && (i === 0 || v > at[i - 1])), out);
  assert.equal(canonText(`{ "b" : [ true , null , -0 , "\\u0041\\n" ] , "a":{} }`), `{"a":{},"b":[true,null,0,"A\\n"]}`);
});

test("AP-01: key order does not change the hash", () => {
  const a = samplePayload();
  const b = Object.fromEntries(Object.entries(a).reverse());
  const ha = payloadHash(a), hb = payloadHash(b);
  assert.ok(ha.ok && hb.ok); assert.equal(ha.value, hb.value); assert.match(ha.value, /^[0-9a-f]{64}$/);
});

test("extra-1: fractions, 2^53, unpaired surrogates and duplicate keys are APV_CANON", () => {
  for (const t of ['{"a":1.5}', '{"a":1.0}', '{"a":1e3}', '{"a":9007199254740992}', '{"a":"\\ud800"}', '{"a":1,"a":2}',
    '{"a":{"b":1,"b":1}}', '[1,]', '{"a":1} x', "{'a':1}", '{"a":01}'])
    assert.equal((parseStrict(t) as { code?: string }).code, "APV_CANON", t);
  for (const v of [1.5, 2 ** 53, "\ud800", undefined, () => 1])
    assert.equal((canonicalize({ v }) as { code?: string }).code, "APV_CANON", String(v));
  assert.ok(parseStrict('{"a":9007199254740991,"b":-9007199254740991}').ok);
});

test("payload shape: required fields, formats, no undefined fields (APV_SCHEMA)", () => {
  assert.ok(checkPayload(samplePayload()).ok);
  const cases: Record<string, unknown>[] = [
    { extra: 1 }, { schema: 2 }, { approval_id: "x_1" }, { artifact_sha256: "ABC" }, { nonce: "short" },
    { expires_at: 1.5 }, { params: [] }, { commit_sha: "zz" }, { max_spend_micro_usd: -1 },
  ];
  for (const c of cases) assert.equal((checkPayload({ ...samplePayload(), ...c }) as { code?: string }).code, "APV_SCHEMA", JSON.stringify(c));
  const { target: _, ...noTarget } = samplePayload();
  assert.equal((payloadHash(noTarget) as { code?: string }).code, "APV_SCHEMA");
});
