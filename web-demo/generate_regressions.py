"""Generate unittest cases from nearby inputs to approved, pure Python functions.

Only use with trusted modules. The tests are parsed, never imported. The chosen
reference or baseline is executed in-process, including any approved factories.
"""
import ast
import itertools
import types

CONVERTERS = {"int": int, "str": str, "bool": bool, "float": float}


def seeds(tests, functions):
    tree = ast.parse(tests)
    aliases = {a.asname or a.name for node in tree.body if isinstance(node, ast.Import)
               for a in node.names if a.name == "subject"}
    for call in ast.walk(tree):
        if not isinstance(call, ast.Call) or call.keywords:
            continue
        fn, args = call.func, call.args
        if isinstance(fn, ast.Attribute) and fn.attr == "assertRaises" and len(args) >= 2:
            fn, args = args[1], args[2:]
        if (isinstance(fn, ast.Attribute) and isinstance(fn.value, ast.Name)
                and fn.value.id in aliases and fn.attr in functions):
            yield fn.attr, args, aliases


def neighbors(value, peers):
    if type(value) is bool:
        yield not value
    elif type(value) is int:
        yield from (value - 1, value + 1, 0, 1, -1)
    elif isinstance(value, (list, tuple, bytes, str)):
        yield from (value[:0], value[1:], value[:-1], value + value)
        if not isinstance(value, str):
            return
        yield from (" " + value, value + " ", value.strip(), value.swapcase())
        for newline in ("\r", "\n", "\r\n"):
            yield value.replace("\r\n", "\n").replace("\r", "\n").replace("\n", newline)
        for i, char in enumerate(value[:32]):
            if char == "*":
                for peer in peers:
                    if isinstance(peer, str) and i < len(peer):
                        yield value[:i] + peer[i] + value[i+1:]
            if char.isalpha():
                yield value[:i] + "?" + value[i+1:]
    elif isinstance(value, dict):
        yield {}
        for key in value:
            yield {k: v for k, v in value.items() if k != key}


def literal(node):
    try:
        return ast.literal_eval(node)
    except (ValueError, TypeError):
        return None


def variants(node, aliases, factories, peers):
    """Return the original argument expression followed by single mutations."""
    if isinstance(node, ast.Name) and node.id in CONVERTERS:
        return [node.id]
    if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name):
        if node.value.id in aliases and node.attr.isupper() and not node.attr.startswith("_"):
            name = "s." + node.attr
            return [name, f"_copy_string({name})"]
    if (isinstance(node, ast.Call) and not node.keywords
            and isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Name)
            and node.func.value.id in aliases and node.func.attr in factories):
        parts = [variants(n, aliases, (), ()) for n in node.args]
        if all(parts):
            return list(expressions("s." + node.func.attr, parts))
    try:
        value = ast.literal_eval(node)
    except (ValueError, TypeError):
        return []
    if any(isinstance(n, ast.Set) for n in ast.walk(node)):
        return []
    return list(dict.fromkeys(map(repr, itertools.chain([value], neighbors(value, peers)))))


def expressions(name, parts):
    base = [part[0] for part in parts]
    yield f"{name}({', '.join(base)})"
    for i, part in enumerate(parts):
        for replacement in part[1:]:
            args = base.copy()
            args[i] = replacement
            yield f"{name}({', '.join(args)})"


def inputs(source, tests, functions, factories=(), limit=64):
    if not 1 <= limit <= 256:
        raise ValueError("limit must be between 1 and 256")
    definitions = {n.name: n for n in ast.parse(source).body if isinstance(n, ast.FunctionDef)}
    if not set(functions) <= definitions.keys():
        raise ValueError("Only top-level functions defined in subject are supported")
    originals, mutations = set(), {}
    for fn, args, aliases in seeds(tests, functions):
        peers = [literal(a) for a in args]
        parts = [variants(a, aliases, factories, peers) for a in args]
        if not all(parts):
            continue
        calls = expressions("s." + fn, parts)
        originals.add(next(calls))
        mutations.update(dict.fromkeys(calls))
        # A descriptor predicate can distinguish all subsets of these methods.
        checks = {n.args[1].value for n in ast.walk(definitions[fn])
                  if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
                  and n.func.id == "hasattr" and len(n.args) == 2
                  and isinstance(n.args[1], ast.Constant)}
        if len(args) == 1 and "__get__" in checks:
            for mask in range(8):
                mutations[f"s.{fn}(_descriptor({mask}))"] = None
    return [call for call in mutations if call not in originals][:limit]


# Embed the same observation logic in the standalone test file.
HELPERS = '''
def _copy_string(value):
    if type(value) is not str:
        raise TypeError("expected a string constant")
    return value.encode().decode()


def _descriptor(mask):
    names = ("__get__", "__set__", "__delete__")
    methods = {name: lambda *args: None for i, name in enumerate(names) if mask & (1 << i)}
    return type("Descriptor", (), methods)()


def _observe(fn, *args):
    try:
        result = fn(*args)
    except Exception as exc:
        return ("raises", type(exc).__module__, type(exc).__qualname__, getattr(exc, "pos", None))
    return ("returns", type(result).__module__, type(result).__qualname__, repr(result))
'''


def argument(node, env, factories):
    """Resolve only the small argument grammar emitted by inputs()."""
    if isinstance(node, ast.Name) and node.id in CONVERTERS:
        return CONVERTERS[node.id]
    if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name):
        if node.value.id == "s" and node.attr.isupper() and not node.attr.startswith("_"):
            return getattr(env["s"], node.attr)
    if isinstance(node, ast.Call) and not node.keywords:
        fn = node.func
        if isinstance(fn, ast.Name) and fn.id in ("_descriptor", "_copy_string"):
            factory = env[fn.id]
        elif (isinstance(fn, ast.Attribute) and isinstance(fn.value, ast.Name)
              and fn.value.id == "s" and fn.attr in factories):
            factory = getattr(env["s"], fn.attr)
        else:
            raise ValueError("unsupported factory")
        return factory(*(argument(a, env, factories) for a in node.args))
    return ast.literal_eval(node)


def generate(source, tests, functions, factories=(), limit=64, *, reference=None):
    calls = inputs(source, tests, functions, factories, limit)
    mode = "baseline" if reference is None else "reference"
    trusted = source if reference is None else reference
    subject = types.ModuleType("subject")
    exec(compile(trusted, "subject.py", "exec"), vars(subject))
    env = {"s": subject}
    exec(HELPERS, env)
    lines = [f"# Generated from {mode} behavior. Review expectations before adoption.",
             "import unittest", "import subject as s", HELPERS,
             "class GeneratedRegression(unittest.TestCase):"]
    accepted = []
    for call in calls:
        node = ast.parse(call, mode="eval").body
        try:
            args = [argument(a, env, factories) for a in node.args]
        except Exception:
            continue
        fn = getattr(subject, node.func.attr)
        expected = env["_observe"](fn, *args)
        if expected[0] == "returns" and " at 0x" in expected[-1]:
            continue
        actual = ", ".join([ast.unparse(node.func), *(ast.unparse(a) for a in node.args)])
        lines.extend([f"    def test_{len(accepted):03d}(self):",
                      f"        self.assertEqual(_observe({actual}), {expected!r})", ""])
        accepted.append(call)
    return {"tests": "\n".join(lines) if accepted else "", "calls": accepted}


def main():
    import argparse
    from pathlib import Path
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="original subject.py")
    parser.add_argument("tests", type=Path)
    parser.add_argument("--function", action="append", required=True)
    parser.add_argument("--factory", action="append", default=[])
    parser.add_argument("--limit", type=int, default=64)
    parser.add_argument("--output", required=True, type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--reference", type=Path, help="trusted known-good implementation")
    mode.add_argument("--baseline", action="store_true", help="flag changes for review only")
    options = parser.parse_args()
    source = options.source.read_text(encoding="utf8")
    reference = None if options.baseline else options.reference.read_text(encoding="utf8")
    result = generate(source, options.tests.read_text(encoding="utf8"), options.function,
                      options.factory, options.limit, reference=reference)
    if not result["calls"]:
        parser.error("inconclusive: no supported mutations")
    try:
        with options.output.open("x", encoding="utf8") as out:
            out.write(result["tests"])
    except FileExistsError:
        parser.error(f"output already exists: {options.output}")
    print(f"Generated {len(result['calls'])} checks in {options.output}")


if __name__ == "__main__":
    main()
