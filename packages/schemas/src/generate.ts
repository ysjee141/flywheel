// Writes src/generated/<kind>.ts from <kind>.schema.json: node packages/schemas/src/generate.ts
// test/generate.test.ts fails when a committed file differs from this output.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { compile } from "json-schema-to-typescript";

const root = path.join(import.meta.dirname, "..");
export const KINDS = ["module", "workflow", "task"] as const;
export const outFile = (kind: string) => path.join(root, "src", "generated", `${kind}.ts`);

export async function typesFor(kind: string): Promise<string> {
  const schema = JSON.parse(readFileSync(path.join(root, `${kind}.schema.json`), "utf8"));
  // the title becomes the type's name
  schema.title = kind[0].toUpperCase() + kind.slice(1);
  // if/then rules have no TypeScript form; left in, they repeat every field in an intersection
  for (const s of [schema, ...Object.values<{ allOf?: unknown }>(schema.$defs)]) delete s.allOf;
  return compile(schema, schema.title, { bannerComment: `// Generated from ${kind}.schema.json by src/generate.ts. Do not edit.`, ignoreMinAndMaxItems: true });
}

if (import.meta.main) for (const kind of KINDS) writeFileSync(outFile(kind), await typesFor(kind));
