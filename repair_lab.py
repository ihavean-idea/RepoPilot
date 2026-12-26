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
import traceback

if __name__ == "__main__" and sys.argv[1:] == ["--worker"]:
    # Isolated Python omits the script directory. Import the reviewed harness only.
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from repair_demo import CONDITION, DIGEST, EXAMPLES, TARGET, evaluate

from extra_cases import SOURCES, check_extra
from report import dashboard
from repair_sites import alternatives, locate

SCALAR = """def pseudo_value(errors, i):
    n = len(errors)
    total = sum(errors)
    rmsle = sqrt(total / n)
    leave_out = (total - errors[i]) / (n - 1)
    return n * rmsle - (n - 1) * sqrt(leave_out)
"""
TASKS = {
    "26965": ("F1 score · reduced example", "binary_f1.py",
              "Return the zero_division value 1 only when the denominator is zero. "
              "Use the standard F1 score otherwise."),
    "150318": ("Exclusive quantiles · reduced example", "quantile.py",
               "Compute a two-point exclusive quantile. "
               "Identical endpoints must be reproduced exactly. Preserve weighted "
               "interpolation for unequal endpoints."),
    "12377": ("Closest event · original helper", TARGET,
              "Sorted reference events can repeat. Return the nearest value, "
              "preferring the first value for equal distances."),
    "12416": ("RMSLE · reduced scalar example", "scalar_rmsle.py",
              "The inputs are squared logarithmic errors. A singleton should "
              "return its root mean squared logarithmic error. Preserve ordinary "
              "leave-one-out results for all larger samples."),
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
            raise ValueError(f"Unknown name {node.id!r}. Allowed variables: {sorted(names)}")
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
            fault_line = None
            try:
                actual = namespace["pseudo_value"](errors, index)
                passed = math.isclose(actual, expected, abs_tol=1e-12)
            except ArithmeticError as exc:
                actual, passed = type(exc).__name__, False
                fault_line = traceback.extract_tb(exc.__traceback__)[-1].lineno
            if not passed:
                failures += 1
                if first is None:
                    first = dict(n=size, index=index, expected=expected, actual=actual, fault_line=fault_line)
    return dict(total=total, failures=failures, first_failure=first)


def build(task, edit, fault_line=None):
    source = original_source(task)
    if edit is None:
        return source
    site = locate(source, fault_line)
    return site.replace(source, expression(edit, set(site.names)))


def verify(task, edit, fault_line=None):
    run = subprocess.run([sys.executable, "-I", str(Path(__file__).resolve()), "--worker"],
                         input=json.dumps([task, edit, fault_line]), text=True,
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


def proposals(task, propose, report, site):
    failure = report["baseline"]["first_failure"] or {}
    if propose is not None:
        for turn in range(3):
            history = report["attempts"]
            strategy = "Trace the failing input and preserve passing cases."
            if history:
                last = history[-1]["result"]
                if "error" in last:
                    strategy = "Discard rejected edits. Rebuild using only allowed_variables."
                else:
                    strategy = "Trace the new counterexample. Try a different boundary or guard."
            yield "ollama", propose(dict(
                source=original_source(task), replace=site.target, line=site.line,
                allowed_variables=site.names, strategy=strategy, attempt=turn + 1,
                requirement=TASKS[task][2], baseline=report["baseline"],
                attempts=history.copy()))
    for edit in islice(guard_edits(site.target), 12):
        yield "guard_search", edit
    for edit in islice(alternatives(site, failure), 12):
        yield "mutation_search", edit


def repair(task, propose):
    title, path, requirement = TASKS[task]
    baseline = verify(task, None)
    if not baseline.get("failures"):
        raise RuntimeError("Expected a failing baseline")
    fault_line = (baseline.get("first_failure") or {}).get("fault_line")
    site = locate(original_source(task), fault_line)
    report = dict(title=title, issue=task, baseline=baseline, attempts=[], status="unresolved")
    report["site"] = dict(kind=site.kind, line=site.line, target=site.target,
                          allowed_variables=site.names)
    seen = {ast.unparse(ast.parse(site.target, mode="eval").body)}
    rejected = {}
    for origin, edit in proposals(task, propose, report, site):
        if not isinstance(edit, str):
            edit = ""
        try:
            if edit.strip() in rejected:
                raise ValueError("Repeated rejected edit. " + rejected[edit.strip()])
            normalized = expression(edit, set(site.names))
            if normalized in seen:
                outcome = {"error": "Repeated edit. Propose a different condition using the previous counterexample."}
            else:
                seen.add(normalized)
                outcome = verify(task, normalized, fault_line)
        except (ValueError, SyntaxError) as exc:
            rejected.setdefault(edit.strip(), str(exc))
            outcome = {"error": str(exc)}
        except subprocess.TimeoutExpired:
            outcome = {"error": "Time limit exceeded"}
        report["attempts"].append(dict(origin=origin, expression=edit, result=outcome))
        if outcome.get("total") == baseline["total"] and outcome.get("failures") == 0:
            report["status"] = "passed"
            report["solved_by"] = origin
            report["patch"] = "".join(difflib.unified_diff(
                original_source(task).splitlines(True), build(task, edit, fault_line).splitlines(True),
                fromfile="a/" + path, tofile="b/" + path))
            break
    return report


def propose_local(data):
    from ollama_model import request_json
    schema = {"type": "object", "properties": {"expression": {"type": "string"}},
              "required": ["expression"], "additionalProperties": False}
    prompt = """Generate one Python expression replacing exactly the marked expression.
Follow strategy. Use only allowed_variables, indexing, abs, max, comparisons, +, -, and/or, if/else,
and constants 0 or 1. Use failures from prior attempts to revise the edit.
On retries trace the first failing input before choosing a different expression.
Preserve any ordering and tie rules from the requirement. Never repeat an edit.
Return only a JSON object with an expression field."""
    return request_json(prompt, data, schema=schema).get("expression")


if __name__ == "__main__":
    if sys.argv[1:] == ["--worker"]:
        task, edit, fault_line = json.load(sys.stdin)
        try:
            source = build(task, edit, fault_line)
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
        parser.add_argument("--offline", action="store_true", help="Only run deterministic searches")
        parser.add_argument("--out", type=Path, required=True)
        parser.add_argument("--issue", choices=TASKS, help="Run one bundled issue")
        args = parser.parse_args()
        args.out.mkdir(parents=True, exist_ok=False)
        model = "Offline search" if args.offline else MODEL
        reports = []
        tasks = [args.issue] if args.issue else TASKS
        for task in tasks:
            print(f"Testing #{task}", flush=True)
            reports.append(repair(task, None if args.offline else propose_local))
            (args.out / "results.json").write_text(json.dumps(dict(model=model, runs=reports), indent=2))
            (args.out / "index.html").write_text(dashboard(reports, model), encoding="utf-8")
            print(reports[-1]["status"], flush=True)
