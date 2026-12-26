"""Local expression repair with execution feedback on bounded fixtures."""
import argparse
import ast
import difflib
import hashlib
import json
import math
from pathlib import Path
from itertools import combinations, islice
import subprocess
import sys

if __name__ == "__main__" and sys.argv[1:] == ["--worker"]:
    # Isolated Python omits the script directory. Import the reviewed harness only.
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from repair_demo import CONDITION, DIGEST, EXAMPLES, TARGET, evaluate

from extra_cases import SOURCES, check_extra
from report import dashboard

DENOMINATOR = "n - 1"
SCALAR = """def pseudo_value(errors, i):
    n = len(errors)
    total = sum(errors)
    rmsle = sqrt(total / n)
    leave_out = (total - errors[i]) / (n - 1)
    return n * rmsle - (n - 1) * sqrt(leave_out)
"""
TASKS = {
    "26965": ("F1 score · reduced example", "binary_f1.py",
              "tp == 0 and fp > 0 and fn > 0",
              "Return the zero_division value 1 only when the denominator is zero. "
              "Use the standard F1 score otherwise. Edit only the condition.",
              {"tp", "fp", "fn"}),
    "150318": ("Exclusive quantiles · reduced example", "quantile.py", "weighted",
               "Edit the returned expression for a two-point exclusive quantile. "
               "Identical endpoints must be reproduced exactly. Preserve weighted "
               "interpolation for unequal endpoints.", {"left", "right", "weighted"}),
    "12377": ("Closest event · original helper", TARGET, CONDITION,
              "Sorted reference events can repeat. Return the nearest value, "
              "preferring the first value for equal distances. Only replace the "
              "distance comparison. The bounds guard stays in place.",
              {"a", "b", "i", "j"}),
    "12416": ("RMSLE · reduced scalar example", "scalar_rmsle.py", DENOMINATOR,
              "The inputs are squared logarithmic errors. A singleton should "
              "return its root mean squared logarithmic error. Preserve ordinary "
              "leave-one-out results for all larger samples. Edit only the divisor.",
              {"n"}),
}


def original_source(task):
    if task in SOURCES:
        return SOURCES[task]
    if task == "12416":
        return SCALAR
    source = (EXAMPLES / "snapshot" / TARGET).read_text(encoding="utf-8")
    if hashlib.sha256(source.encode()).hexdigest() != DIGEST:
        raise ValueError("Snapshot has changed")
    return source


def expression(text, names):
    """Canonicalize a small expression grammar over numeric inputs."""
    if not isinstance(text, str) or len(text) > 300:
        raise ValueError("Expected a short expression")
    tree = ast.parse(text.strip(), mode="eval")
    nodes = list(ast.walk(tree))
    if sum(not isinstance(node, ast.Load) for node in nodes) > 80:
        raise ValueError("Simplify the expression to at most 80 AST nodes excluding Load contexts")
    allowed = (ast.Expression, ast.BoolOp, ast.Compare, ast.IfExp, ast.Subscript,
               ast.Load, ast.Name, ast.Constant, ast.BinOp, ast.Add, ast.Sub,
               ast.And, ast.Or, ast.Eq, ast.NotEq, ast.Lt, ast.LtE, ast.Gt,
               ast.GtE, ast.Call)
    for node in nodes:
        if not isinstance(node, allowed):
            raise ValueError("Use comparisons, indexing, +, -, and/or, if/else, abs or max")
        if isinstance(node, ast.Constant) and (type(node.value) is not int or node.value not in (0, 1)):
            raise ValueError("Only integer constants 0 and 1 are supported")
        if isinstance(node, ast.Name) and node.id not in names | {"abs", "max"}:
            raise ValueError("Unknown name")
        if isinstance(node, ast.Call):
            if not isinstance(node.func, ast.Name) or node.func.id not in {"abs", "max"}:
                raise ValueError("Unsupported call")
        for child in ast.iter_child_nodes(node):
            if isinstance(child, ast.Name) and child.id in {"a", "b"}:
                if not isinstance(node, ast.Subscript) or node.value is not child:
                    raise ValueError("Index arrays before use")
    return ast.unparse(tree.body)


def check_scalar(source):
    namespace = {"sqrt": math.sqrt}
    exec(compile(source, "scalar_rmsle.py", "exec"), namespace)
    failures, first, total = 0, None, 0
    for size in range(1, 17):
        errors = [math.log((i + 4) / (i + 3)) ** 2 for i in range(size)]
        for index in range(size):
            total += 1
            remaining = errors[:index] + errors[index+1:]
            expected = size * math.sqrt(sum(errors) / size)
            if remaining:
                expected -= len(remaining) * math.sqrt(sum(remaining) / len(remaining))
            try:
                actual = namespace["pseudo_value"](errors, index)
                passed = math.isclose(actual, expected, abs_tol=1e-12)
            except ArithmeticError as exc:
                actual, passed = type(exc).__name__, False
            if not passed:
                failures += 1
                if first is None:
                    first = dict(n=size, index=index, expected=expected, actual=actual)
    return dict(total=total, failures=failures, first_failure=first)


def build(task, edit):
    source = original_source(task)
    if edit is None:
        return source
    _, _, target, _, names = TASKS[task]
    replacement = "(" + expression(edit, names) + ")"
    if task == "12416":
        return source.replace("/ (" + target + ")", "/ " + replacement, 1)
    if task == "150318":
        return source.replace("return weighted", "return " + replacement)
    return source.replace(target, replacement, 1)


def verify(task, edit):
    run = subprocess.run([sys.executable, "-I", str(Path(__file__).resolve()), "--worker"],
                         input=json.dumps([task, edit]), text=True,
                         capture_output=True, check=True, timeout=10)
    return json.loads(run.stdout)


def guard_edits(target):
    """Try equality guards between distinct reads of the same sequence."""
    tree = ast.parse(target, mode="eval")
    if not isinstance(tree.body, ast.Compare):
        return
    reads = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Subscript):
            reads.setdefault(ast.unparse(node.value), {})[ast.unparse(node)] = None
    for operands in reads.values():
        for left, right in combinations(operands, 2):
            for operator in ("==", "!="):
                for join in ("and", "or"):
                    yield f"{left} {operator} {right} {join} ({target})"


def proposals(task, propose, report):
    _, _, target, requirement, _ = TASKS[task]
    for _ in range(3):
        yield "ollama", propose(dict(source=original_source(task), replace=target,
                                     requirement=requirement, baseline=report["baseline"],
                                     attempts=report["attempts"]))
    for edit in islice(guard_edits(target), 12):
        yield "guard_search", edit


def repair(task, propose):
    title, path, target, requirement, _ = TASKS[task]
    baseline = verify(task, None)
    if not baseline.get("failures"):
        raise RuntimeError("Expected a failing baseline")
    report = dict(title=title, issue=task, baseline=baseline, attempts=[], status="unresolved")
    seen = set()
    for origin, edit in proposals(task, propose, report):
        if not isinstance(edit, str):
            edit = ""
        try:
            normalized = expression(edit, TASKS[task][-1])
            if normalized in seen:
                outcome = {"error": "Repeated edit. Propose a different condition using the previous counterexample."}
            else:
                seen.add(normalized)
                outcome = verify(task, normalized)
        except (ValueError, SyntaxError) as exc:
            outcome = {"error": str(exc)}
        except subprocess.TimeoutExpired:
            outcome = {"error": "Time limit exceeded"}
        report["attempts"].append(dict(origin=origin, expression=edit, result=outcome))
        if outcome.get("total") == baseline["total"] and outcome.get("failures") == 0:
            report["status"] = "passed"
            report["solved_by"] = origin
            report["patch"] = "".join(difflib.unified_diff(
                original_source(task).splitlines(True), build(task, edit).splitlines(True),
                fromfile="a/" + path, tofile="b/" + path))
            break
    return report


def propose_local(data):
    from ollama_model import request_json
    schema = {"type": "object", "properties": {"expression": {"type": "string"}},
              "required": ["expression"], "additionalProperties": False}
    prompt = """Generate one Python expression replacing exactly the marked expression.
Use variables in scope, indexing, abs, max, comparisons, +, -, and/or, if/else,
and constants 0 or 1. Use failures from prior attempts to revise the edit.
On retries trace the first failing input before choosing a different expression.
Preserve any ordering and tie rules from the requirement. Never repeat an edit.
Return only a JSON object with an expression field."""
    return request_json(prompt, data, schema=schema).get("expression")


if __name__ == "__main__":
    if sys.argv[1:] == ["--worker"]:
        task, edit = json.load(sys.stdin)
        try:
            source = build(task, edit)
            if task in SOURCES:
                outcome = check_extra(task, source)
            else:
                outcome = evaluate(source) if task == "12377" else check_scalar(source)
            print(json.dumps(outcome))
        except (ValueError, SyntaxError, TypeError, IndexError, ArithmeticError) as exc:
            print(json.dumps({"error": str(exc)}))
    else:
        from ollama_model import MODEL
        parser = argparse.ArgumentParser(description=__doc__)
        parser.add_argument("--out", type=Path, required=True)
        parser.add_argument("--issue", choices=TASKS, help="Run one bundled issue")
        args = parser.parse_args()
        args.out.mkdir(parents=True, exist_ok=False)
        reports = []
        tasks = [args.issue] if args.issue else TASKS
        for task in tasks:
            print(f"Testing #{task}", flush=True)
            reports.append(repair(task, propose_local))
            (args.out / "results.json").write_text(json.dumps(dict(model=MODEL, runs=reports), indent=2))
            (args.out / "index.html").write_text(dashboard(reports, MODEL), encoding="utf-8")
            print(reports[-1]["status"], flush=True)
