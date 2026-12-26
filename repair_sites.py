"""Find expression sites in reviewed, single-function Python fixtures."""
import ast
from dataclasses import dataclass
from itertools import combinations


@dataclass(frozen=True)
class Site:
    kind: str
    line: int
    start: int
    end: int
    target: str
    names: tuple[str, ...]

    def replace(self, source, edit):
        # Python AST columns are UTF-8 byte offsets.
        raw = source.encode()
        if raw[self.start:self.end].decode() != self.target:
            raise ValueError("Stale edit site")
        return (raw[:self.start] + f"({edit})".encode() + raw[self.end:]).decode()


def locate(source, fault_line=None):
    """Prefer guarded comparisons and branches over plain arithmetic."""
    functions = [n for n in ast.parse(source).body if isinstance(n, ast.FunctionDef)]
    if len(functions) != 1:
        raise ValueError("Expected one reviewed function")
    function, = functions
    params = [a.arg for a in function.args.args]
    lines = source.encode().splitlines(keepends=True)
    candidates = []

    def add(priority, kind, node, extra=()):
        names = [n.id for n in ast.walk(node) if isinstance(n, ast.Name)
                 and n.id not in ('abs', 'max')]
        start = sum(map(len, lines[:node.lineno-1])) + node.col_offset
        end = sum(map(len, lines[:node.end_lineno-1])) + node.end_col_offset
        site = Site(kind, node.lineno, start, end, ast.get_source_segment(source, node),
                    tuple(dict.fromkeys([*extra, *names])))
        candidates.append((priority, site))

    for node in ast.walk(function):
        if isinstance(node, ast.While):
            test = node.test
            # Keep the leading bounds checks and loop updates outside the edit.
            if isinstance(test, ast.BoolOp) and isinstance(test.op, ast.And):
                last = test.values[-1]
                if isinstance(last, ast.Compare) and any(
                        isinstance(x, ast.Subscript) for x in ast.walk(last)):
                    add(4, "guarded comparison", last)
        elif isinstance(node, ast.If):
            add(3, "branch condition", node.test)
        elif isinstance(node, ast.Return) and isinstance(node.value, ast.Name):
            add(2, "returned value", node.value, params)
        elif isinstance(node, ast.BinOp) and isinstance(node.op, ast.Div):
            add(1 if isinstance(node.right, ast.BinOp) else 0, "divisor", node.right)
    if not candidates:
        raise ValueError("No supported expression site")
    return max(candidates, key=lambda pair: (pair[1].line == fault_line, pair[0]))[1]


def alternatives(site, failure):
    """Bounded mutations derived from structure and the first failing input."""
    node = ast.parse(site.target, mode="eval").body
    if site.kind == "divisor" and failure.get("actual") == "ZeroDivisionError":
        yield f"({site.target}) or 1"
    if site.kind == "branch condition" and isinstance(node, ast.BoolOp):
        # Try uniform comparison operators on conjunctions of scalar tests.
        if isinstance(node.op, ast.And) and all(
                isinstance(x, ast.Compare) and len(x.ops) == 1 for x in node.values):
            for op in (ast.Eq, ast.NotEq, ast.Lt, ast.Gt):
                for comparison in node.values:
                    comparison.ops = [op()]
                yield ast.unparse(node)
    if site.kind == "returned value":
        values = list(zip(site.names, failure.get("inputs", [])))
        for (a, x), (b, y) in combinations(values, 2):
            if x == y == failure.get("expected"):
                yield f"{a} if {a} == {b} else {site.target}"
