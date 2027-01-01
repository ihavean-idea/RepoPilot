"""Optional second pass over executed expression roots. No tests or solutions as input."""
import ast
import json


def variants(stmt, expr, function, next_stmt):
    """Suggest only expression substitutions, ordered by structural evidence."""
    def recursive(node):
        return (function and isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
                and node.func.id == function.name)

    def replace(node, field, value):
        old = getattr(node, field)
        try:
            setattr(node, field, value)
            return ast.unparse(expr)
        finally:
            setattr(node, field, old)

    # An unconditional worklist loop can exhaust the collection at its first read.
    if isinstance(stmt, ast.While) and isinstance(expr, ast.Constant) and expr.value is True:
        match stmt.body[0]:
            case ast.Assign(value=ast.Call(func=ast.Attribute(value=ast.Name(id=q),
                            attr="pop" | "popleft"), args=[], keywords=[])):
                yield q, "Stop when the worklist is empty"

    if isinstance(stmt, ast.If) and len(stmt.body) == 1 and isinstance(stmt.body[0], ast.Return):
        match next_stmt:
            case ast.Assign(targets=[ast.Tuple(elts=items)], value=ast.Name(id=seq)):
                if len(items) >= 2 and any(isinstance(a, ast.Starred) for a in items):
                    yield f"({ast.unparse(expr)}) or not {seq}", "Guard empty input before unpacking"

    if isinstance(stmt, ast.Assign) and len(stmt.targets) == 1 and isinstance(stmt.targets[0], ast.Name):
        name = stmt.targets[0].id
        if (isinstance(expr, ast.BinOp) and isinstance(expr.op, ast.Add)
                and isinstance(expr.left, ast.Name) and function
                and any(isinstance(s, ast.Assign) and len(s.targets) == 1
                        and isinstance(s.targets[0], ast.Name) and s.targets[0].id == name
                        and isinstance(s.value, ast.Constant) and s.value.value == 0
                        and s.lineno < stmt.lineno for s in function.body)):
            floor = "0" if expr.left.id == name else name
            yield f"max({floor}, {ast.unparse(expr)})", "Preserve the accumulator lower bound"

    if isinstance(expr, ast.BinOp) and isinstance(expr.op, ast.Add):
        if recursive(expr.right) and isinstance(expr.left, ast.Constant) and expr.left.value == 1:
            yield ast.unparse(expr.right), "Remove a unit charge from a recursive branch"
        if (isinstance(expr.left, ast.Name) and isinstance(expr.right, ast.Subscript)
                and isinstance(stmt, ast.Assign)):
            yield f"({ast.unparse(expr.right)}) + {expr.left.id}", "Prepend instead of appending"

    for node in list(ast.walk(expr)):
        match node:
            case ast.Call(func=ast.Name(id="all" | "any" as op), args=[ast.GeneratorExp()]):
                name = "any" if op == "all" else "all"
                yield replace(node, "func", ast.Name(id=name)), "Switch generator quantifier"

            case ast.Compare(left=ast.Attribute(value=ast.Name(id=obj)), ops=[ast.Is()],
                             comparators=[ast.Constant(value=None)]) if node is expr:
                yield f"{obj} is None or {ast.unparse(expr)}", "Check the receiver before the attribute"

            case ast.Compare(left=ast.Call(func=ast.Name(id="len"), args=[ast.Name(id=seq)]),
                             ops=[ast.Eq()], comparators=[ast.Constant(value=0)]) if node is expr:
                if function and any(recursive(t) for t in ast.walk(function)):
                    yield f"len({seq}) <= 1", "Treat singleton inputs as a recursion base case"

            case ast.Compare(left=ast.Subscript(value=ast.Name(id=a)), ops=[op],
                             comparators=[ast.Subscript(value=ast.Name(id=b))]) if a == b:
                reverse = {ast.Lt: ast.Gt, ast.Gt: ast.Lt, ast.LtE: ast.GtE, ast.GtE: ast.LtE}
                if type(op) in reverse:
                    yield replace(node, "ops", [reverse[type(op)]()]), "Reverse ordering of indexed values"

            case ast.Subscript(slice=ast.Tuple(elts=[first, second]) as key):
                if isinstance(first, ast.Name) and isinstance(second, ast.Name) and first.id != second.id:
                    yield replace(key, "elts", [second, first]), "Transpose paired indices"
                if (isinstance(first, ast.BinOp) and isinstance(first.op, ast.Sub)
                        and isinstance(first.right, ast.Constant) and first.right.value == 1
                        and isinstance(second, ast.Name)):
                    prior = ast.BinOp(left=second, op=ast.Sub(), right=ast.Constant(value=1))
                    yield replace(key, "elts", [first, prior]), "Read the previous diagonal cell"

            case ast.Call(args=args) if recursive(node) and len(args) == 2 and not node.keywords:
                if isinstance(args[0], ast.BinOp) and isinstance(args[0].op, ast.Mod):
                    yield replace(node, "args", [args[1], args[0]]), "Rotate recursive remainder operands"
                for i, arg in enumerate(args):
                    if not isinstance(arg, ast.Name):
                        continue
                    step = ast.BinOp(left=arg, op=ast.Add(), right=ast.Constant(value=1))
                    yield replace(node, "args", args[:i]+[step]+args[i+1:]), "Advance a recursive boundary"
                    if isinstance(args[1-i], ast.Subscript) and isinstance(args[1-i].slice, ast.Slice):
                        shifted = ast.Subscript(value=arg, slice=args[1-i].slice)
                        yield replace(node, "args", args[:i]+[shifted]+args[i+1:]), "Advance both recursive slices"


def propose(source, sites, limit=8):
    if not 1 <= limit <= 8:
        raise ValueError("Expected one to eight attempts")
    tree = ast.parse(source)
    parents = {child: n for n in ast.walk(tree) for child in ast.iter_child_nodes(n)}
    reached = {(s["line"], s["column"], s["kind"]): s for s in sites if s.get("failing")}
    groups = []
    for stmt in ast.walk(tree):
        if not isinstance(stmt, (ast.If, ast.While, ast.Assign, ast.Return)):
            continue
        expr = stmt.test if hasattr(stmt, "test") else stmt.value
        if expr is None:
            continue
        site = reached.get((expr.lineno, expr.col_offset, type(stmt).__name__))
        if site is None or ast.get_source_segment(source, expr) != site["original"]:
            continue
        parent = parents[stmt]
        following = None
        for _, body in ast.iter_fields(parent):
            if isinstance(body, list) and stmt in body and body.index(stmt)+1 < len(body):
                following = body[body.index(stmt)+1]
        while parent and not isinstance(parent, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            parent = parents.get(parent)
        fn = None if isinstance(parent, ast.ClassDef) else parent
        groups.append((int(site["id"]), variants(stmt, expr, fn, following)))

    seen, out = set(), []
    # Round-robin across sites in the existing coverage ranking.
    while groups and len(out) < limit:
        remaining = []
        for index, stream in sorted(groups):
            for text, reason in stream:
                if len(text) > 800 or "\n" in text or (index, text) in seen:
                    continue
                seen.add((index, text))
                out.append(dict(site=str(index), expression=text, reason=reason))
                remaining.append((index, stream))
                break
            if len(out) == limit:
                break
        groups = remaining
    return out
