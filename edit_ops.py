"""Finite source-derived edits. No model text is evaluated as code."""
import ast

REMOVE_FILTER = "remove slice filter"
JOIN_BOUNDARY = "drop final base component even when empty and preserve interior empty entries"


def filter_assignment(stmt):
    """Only consider a standalone slice assignment filtering its own values."""
    if not isinstance(stmt, ast.Assign) or len(stmt.targets) != 1:
        return False
    lhs, rhs = stmt.targets[0], stmt.value
    return (isinstance(lhs, ast.Subscript) and isinstance(lhs.value, ast.Name)
            and isinstance(lhs.slice, ast.Slice) and isinstance(rhs, ast.Call)
            and isinstance(rhs.func, ast.Name) and rhs.func.id == "filter"
            and not rhs.keywords and len(rhs.args) == 2
            and isinstance(rhs.args[0], ast.Constant) and rhs.args[0].value is None
            and ast.unparse(lhs) == ast.unparse(rhs.args[1])
            and not any(isinstance(n, (ast.Call, ast.Attribute)) for n in ast.walk(lhs)))


SWAPS = {ast.Eq: ast.NotEq, ast.NotEq: ast.Eq, ast.In: ast.NotIn,
         ast.NotIn: ast.In, ast.Is: ast.IsNot, ast.IsNot: ast.Is,
         ast.Lt: ast.LtE, ast.LtE: ast.Lt, ast.Gt: ast.GtE, ast.GtE: ast.Gt}


def operations(site):
    if site.get("filter_assignment"):
        return [JOIN_BOUNDARY, REMOVE_FILTER] if site.get("boundary") else [REMOVE_FILTER]
    try:
        node = ast.parse(site["target"], mode="eval").body
    except SyntaxError:
        return []
    # Only reuse existing operands. Never introduce calls or attribute lookups.
    if any(isinstance(x, (ast.Call, ast.NamedExpr, ast.Lambda, ast.comprehension,
                          ast.Await, ast.Yield, ast.YieldFrom)) for x in ast.walk(node)):
        return []
    if isinstance(node, ast.BoolOp):
        edits = []
        # Preserve the other predicates and the order of short-circuit evaluation.
        for child in node.values:
            if not isinstance(child, ast.Compare) or len(child.ops) != 1:
                continue
            original = child.ops[0]
            swap = SWAPS.get(type(original))
            if swap:
                child.ops[0] = swap()
                edits.append(ast.unparse(node))
                child.ops[0] = original
        if len(node.values) == 2:
            edits.extend(ast.unparse(v) for v in node.values)
        return edits
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.Not):
        return [ast.unparse(node.operand)]
    if isinstance(node, ast.IfExp):
        return [ast.unparse(node.body), ast.unparse(node.orelse)]
    if isinstance(node, ast.Tuple) and len(node.elts) == 2 and site.get("block"):
        return [ast.unparse(ast.Tuple(elts=node.elts[::-1], ctx=ast.Load()))]
    if isinstance(node, ast.Compare) and len(node.ops) == 1:
        swap = SWAPS.get(type(node.ops[0]))
        if swap:
            node.ops[0] = swap()
            return [ast.unparse(node)]
    return []


def menu(sites, history):
    tried = {(a.get("site"), a.get("expression")) for a in history
             if isinstance(a.get("expression"), str) and type(a.get("site")) is int}
    choices = [dict(site=s["id"], before=s["target"], after=edit, location=s["key"])
               for s in sites for edit in operations(s) if (s["id"], edit) not in tried]
    if history:
        alternatives = [c for c in choices if c["site"] != history[-1].get("site")]
        if alternatives:
            choices = alternatives
    return choices


def split_boundary(function, stmt):
    """Match a split, guarded tail deletion, concatenation and self-filter."""
    before = [n for n in ast.walk(function) if getattr(n, "lineno", 0) < stmt.lineno]
    dest = stmt.targets[0].value.id
    for add in before:
        if not (isinstance(add, ast.Assign) and len(add.targets) == 1
                and isinstance(add.targets[0], ast.Name) and add.targets[0].id == dest
                and isinstance(add.value, ast.BinOp) and isinstance(add.value.op, ast.Add)
                and isinstance(add.value.left, ast.Name)):
            continue
        name = add.value.left.id
        def delimiter(call):
            if (isinstance(call, ast.Call) and isinstance(call.func, ast.Attribute)
                    and call.func.attr == "split" and len(call.args) == 1 and not call.keywords
                    and isinstance(call.args[0], ast.Constant)
                    and isinstance(call.args[0].value, str)):
                return call.args[0].value
        sep = delimiter(add.value.right)
        if not sep:
            continue
        for guard in function.body:
            if not (isinstance(guard, ast.If) and not guard.orelse and len(guard.body) == 1
                    and guard.lineno < add.lineno and guard.lineno == guard.test.end_lineno
                    and ast.unparse(guard.test) == f"{name}[-1] != ''"
                    and ast.unparse(guard.body[0]) == f"del {name}[-1]"):
                continue
            if any(isinstance(n, ast.Assign) and n.lineno < guard.lineno
                   and len(n.targets) == 1 and ast.unparse(n.targets[0]) == name
                   and delimiter(n.value) == sep for n in function.body):
                return dict(line=guard.lineno, name=name, test=ast.unparse(guard.test))
