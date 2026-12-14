// Strict YAML reading for module files (DS-05 5.5, extra-7): no anchors, aliases or tags.
// Same rule as tools/checks/src/baseline.ts; packages must not import tools (W0-14 leader decision 4).
import YAML from "yaml";
import { fail, ok, type Result } from "./result.ts";

export function parseStrictYaml(text: string): Result<unknown> {
  const doc = YAML.parseDocument(text, { customTags: [], merge: false, maxAliasCount: 0, uniqueKeys: true });
  let bad = doc.errors[0]?.message;
  if (!bad) YAML.visit(doc, (_k, n) => {
    if (YAML.isAlias(n) || ((YAML.isScalar(n) || YAML.isCollection(n)) && (n.anchor || n.tag))) {
      bad = "anchors, aliases and tags are not allowed";
      return YAML.visit.BREAK;
    }
  });
  return bad ? fail("YAML", "", bad) : ok(doc.toJS());
}
