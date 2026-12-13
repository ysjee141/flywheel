# Python function ranges (ast) and code lines (tokenize) for the LOC checker (DS-05 5.2). Reads source on stdin,
# prints JSON. Run with python3 -I so nothing from the checked repository is imported.
import ast, io, json, sys, tokenize

SKIP = {tokenize.COMMENT, tokenize.NL, tokenize.NEWLINE, tokenize.INDENT, tokenize.DEDENT, tokenize.ENDMARKER, tokenize.ENCODING}

def ranges(tree):
    out = []
    def visit(node, scope, counter):
        for child in ast.iter_child_nodes(node):
            inner = scope
            if isinstance(child, ast.ClassDef):
                inner = f"{scope}.{child.name}" if scope else child.name
            if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
                if isinstance(child, ast.Lambda):
                    counter[0] += 1
                name = getattr(child, "name", None) or f"lambda#{counter[0]}"
                inner = f"{scope}.{name}" if scope and hasattr(child, "name") else f"{scope}>{name}" if scope else name
                out.append({"symbol": inner, "startLine": child.lineno, "endLine": child.end_lineno})
                visit(child, inner, [0])
            else:
                visit(child, inner, counter)
    visit(tree, "", [0])
    return out

def code_lines(src):
    lines = set()
    for tok in tokenize.generate_tokens(io.StringIO(src).readline):
        if tok.type not in SKIP:
            lines.update(range(tok.start[0], tok.end[0] + 1))
    return sorted(lines)

src = sys.stdin.read()
sys.setrecursionlimit(20000)   # deeply nested but valid code must not crash the walk
try:
    print(json.dumps({"ranges": ranges(ast.parse(src)), "codeLines": code_lines(src)}))
except RecursionError:
    print(json.dumps({"error": "1: nesting too deep to analyse"}))
except (SyntaxError, tokenize.TokenError) as e:
    print(json.dumps({"error": f"{getattr(e, 'lineno', '?')}: {e.msg if hasattr(e, 'msg') else e}"}))
