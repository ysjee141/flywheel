// W1-2 AC-2: the committed types are what the schemas generate.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { KINDS, outFile, typesFor } from "../src/generate.ts";

const root = path.join(import.meta.dirname, "..");

test("AC-2: every schema has generated types", () => {
  assert.deepEqual(readdirSync(root).filter((f) => f.endsWith(".schema.json")).map((f) => f.split(".")[0]).sort(), [...KINDS].sort());
});

for (const kind of KINDS) test(`AC-2: src/generated/${kind}.ts matches ${kind}.schema.json`, async () => {
  assert.equal(readFileSync(outFile(kind), "utf8"), await typesFor(kind), "run: node packages/schemas/src/generate.ts");
});
