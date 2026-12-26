"""Constrained replacements for a single return statement in a trusted function."""
import ast
import textwrap


def normalize_block(edit, site):
    if not isinstance(edit, str) or len(edit) > 800:
        raise ValueError("Expected a short return block")
    tree = ast.parse(textwrap.dedent(edit).strip())
    if not tree.body or not isinstance(tree.body[-1], ast.Return):
        raise ValueError("Finish the block with a return")
    if len(tree.body) > 6 or len(list(ast.walk(tree))) > 130:
        raise ValueError("Simplify the block")
    names = set(site["names"])
    reserved = set(site["reserved"])

    def validate(node):
        if isinstance(node, ast.Name):
            if node.id not in names:
                raise ValueError(f"Unavailable name: {node.id}")
        elif isinstance(node, ast.Constant):
            if type(node.value) not in (int, float) or node.value not in (0, 1, 2):
                raise ValueError("Only numbers 0, 1 and 2 are supported")
        elif isinstance(node, ast.Call):
            if node.keywords:
                raise ValueError("No keyword calls")
            if isinstance(node.func, ast.Name) and node.func.id in {"abs", "min", "max", "len"}:
                for arg in node.args:
                    validate(arg)
            elif (site["math"] and isinstance(node.func, ast.Attribute)
                  and isinstance(node.func.value, ast.Name) and node.func.value.id == "math"
                  and node.func.attr in {"isinf", "isfinite"} and len(node.args) == 1):
                validate(node.args[0])
            elif (isinstance(node.func, ast.Name) and node.func.id == "isinstance"
                  and len(node.args) == 2 and isinstance(node.args[1], ast.Name)
                  and node.args[1].id == "float"):
                validate(node.args[0])
            else:
                raise ValueError("Unsupported call in return block")
        elif isinstance(node, (ast.BinOp, ast.Add, ast.Sub, ast.Mult, ast.Div, ast.FloorDiv,
                               ast.UnaryOp, ast.USub, ast.Not, ast.IfExp, ast.Compare,
                               ast.Eq, ast.NotEq, ast.Gt, ast.Lt, ast.GtE, ast.LtE,
                               ast.BoolOp, ast.And, ast.Or, ast.Subscript, ast.Load)):
            for child in ast.iter_child_nodes(node):
                validate(child)
        else:
            raise ValueError(f"Unsupported syntax: {type(node).__name__}")

    for stmt in tree.body[:-1]:
        if (isinstance(stmt, ast.Assign) and len(stmt.targets) == 1
                and isinstance(stmt.targets[0], ast.Name)):
            var = stmt.targets[0].id
            if not var.startswith("rp_") or var in reserved or var in names:
                raise ValueError("Assign only to fresh rp_ variables")
            validate(stmt.value)
            names.add(var)
        elif (isinstance(stmt, ast.If) and not stmt.orelse and len(stmt.body) == 1
              and isinstance(stmt.body[0], ast.Return)):
            validate(stmt.test)
            validate(stmt.body[0].value)
        else:
            raise ValueError("Use local assignments, if-return guards and one final return")
    validate(tree.body[-1].value)
    return ast.unparse(tree)


def midpoint(site):
    """Distribute division over a sum only when the intermediate float overflows."""
    if not site.get("block") or not site["math"]:
        return
    node = ast.parse(site["target"], mode="eval").body
    if (isinstance(node, ast.BinOp) and isinstance(node.op, ast.Div)
            and isinstance(node.right, ast.Constant) and node.right.value == 2
            and isinstance(node.left, ast.BinOp) and isinstance(node.left.op, ast.Add)):
        left, right = map(ast.unparse, (node.left.left, node.left.right))
        yield (f"rp_left = {left}\nrp_right = {right}\nrp_sum = rp_left + rp_right\n"
               "if isinstance(rp_sum, float) and math.isinf(rp_sum):\n"
               "    return rp_left / 2 + rp_right / 2\nreturn rp_sum / 2")
