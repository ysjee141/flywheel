// TypeScript / JavaScript: function ranges from the compiler API, code lines from its scanner (DS-05 5.2).
import ts from "typescript";
import type { FnRange, Parsed } from "./count.ts";

const lineOf = (sf: ts.SourceFile, pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;

function nameOf(node: ts.Node): string | undefined {
  const n = (node as { name?: ts.Node }).name;
  if (n && (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isPrivateIdentifier(n) || ts.isNumericLiteral(n))) return n.text;
  if (ts.isConstructorDeclaration(node)) return "constructor";
  const p = node.parent;
  if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
  if (p && ts.isPropertyAssignment(p) && ts.isIdentifier(p.name)) return p.name.text;
  if (p && ts.isPropertyDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
  // a callback such as test("C-05: ...", () => ...) is named by its call, so adding a test above keeps the name
  if (p && ts.isCallExpression(p) && p.arguments.includes(node as ts.Expression)) {
    const label = p.arguments.find((a) => ts.isStringLiteralLike(a)) as ts.StringLiteralLike | undefined;
    if (label) return `${p.expression.getText().slice(0, 40)}(${JSON.stringify(label.text.slice(0, 60))})`;
  }
  return undefined;
}

/** Every function-like node with a body, named "Outer.inner"; anonymous ones get "outer>arrow#n". */
function ranges(sf: ts.SourceFile): FnRange[] {
  const out: FnRange[] = [];
  const visit = (node: ts.Node, scope: string, counter: { n: number }) => {
    let inner = scope, next = counter;
    if (ts.isClassLike(node)) inner = scope ? `${scope}.${node.name?.text ?? "class"}` : node.name?.text ?? "class";
    if (ts.isFunctionLike(node) && (node as { body?: ts.Node }).body) {
      const accessor = ts.isGetAccessor(node) ? "get " : ts.isSetAccessor(node) ? "set " : "";
      const name = accessor + (nameOf(node) ?? `${ts.isArrowFunction(node) ? "arrow" : "function"}#${++counter.n}`);
      inner = scope ? (nameOf(node) ? `${scope}.${name}` : `${scope}>${name}`) : name;
      // decorators sit outside the range, as in Python, so LOC-EXCEPTION goes right above the signature
      const deco = ts.canHaveDecorators(node) ? ts.getDecorators(node)?.at(-1) : undefined;
      // skipTrivia is exported at run time but missing from the typings
      const start = deco ? (ts as unknown as { skipTrivia(text: string, pos: number): number }).skipTrivia(sf.text, deco.end) : node.getStart(sf);
      out.push({ symbol: inner, startLine: lineOf(sf, start), endLine: lineOf(sf, node.end) });
      next = { n: 0 };
    }
    ts.forEachChild(node, (c) => visit(c, inner, next));
  };
  visit(sf, "", { n: 0 });
  return out;
}

/** Lines any token touches. Comments are trivia, not tokens, so comment-only lines stay out; JSDoc nodes are skipped. */
function codeLines(sf: ts.SourceFile): Set<number> {
  const lines = new Set<number>();
  const walk = (n: ts.Node) => {
    if (n.kind >= ts.SyntaxKind.FirstJSDocNode && n.kind <= ts.SyntaxKind.LastJSDocNode) return;
    // {/* comment */} in JSX is a comment line; whitespace-only JSX text between elements is layout, not code
    if ((ts.isJsxExpression(n) && !n.expression) || (ts.isJsxText(n) && n.containsOnlyTriviaWhiteSpaces)) return;
    const kids = n.getChildren(sf);
    if (kids.length) return kids.forEach(walk);
    if (n.kind === ts.SyntaxKind.EndOfFileToken) return;
    // multi-line JSX text: only its lines with visible characters are code. n.text starts at n.pos, not at the first
    // visible character (getStart), so lines are numbered from n.pos
    if (ts.isJsxText(n)) return n.text.split(/\r\n|[\n\r\u2028\u2029]/).forEach((t, i) => t.trim() && lines.add(lineOf(sf, n.pos) + i));
    const from = lineOf(sf, n.getStart(sf));
    for (let l = from, to = lineOf(sf, n.end); l <= to; l++) lines.add(l);
  };
  walk(sf);
  return lines;
}

/** Source lines cut where the compiler starts them (it also breaks at CR, U+2028, U+2029), so line N here is line N in ranges. */
function byLine(sf: ts.SourceFile): string[] {
  const starts = sf.getLineStarts();
  return starts.map((s, i) => sf.text.slice(s, starts[i + 1] ?? sf.text.length));
}

export function parseTs(file: string, text: string): Parsed | { error: string } {
  const kind = /\.(tsx|jsx)$/.test(file) ? ts.ScriptKind.TSX : /\.[mc]?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const diag = (sf as unknown as { parseDiagnostics: ts.Diagnostic[] }).parseDiagnostics;
  if (diag.length) return { error: `${lineOf(sf, diag[0].start ?? 0)}: ${ts.flattenDiagnosticMessageText(diag[0].messageText, " ")}` };
  return { ranges: ranges(sf), codeLines: codeLines(sf), lines: byLine(sf) };
}
