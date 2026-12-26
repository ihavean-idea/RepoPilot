"""Twenty manually normalized CPython reports against the running interpreter's Lib."""
import argparse
from hashlib import sha256
from html import escape
import json
from pathlib import Path
import platform
import shutil
import sysconfig
from tempfile import TemporaryDirectory
import time

from regression import install
from repo_agent import solve, propose, publish

# ID, stdlib module, symptom, primary expectation, independent ordinary-input control.
CASES = [
    (161259, "statistics", "Rescaled proportional inputs",
     "correlation([1e-100,2e-100,3e-100],[1e-62,2e-62,3e-62]) == 1.0",
     "correlation([1,2,3],[3,2,1]) == -1.0"),
    (162743, "statistics", "Correlation after adding a timestamp offset",
     "correlation([1700000000000000256,1700000000000000512,1700000000000000768],"
     "[1700000000000001280,1700000000000001536,1700000000000001792]) == 1.0",
     "correlation([1,2,3],[3,2,1]) == -1.0"),
    (158753, "statistics", "Median at large magnitude", "median([1e308,1e308]) == 1e308",
     "median([2,4]) == 3.0"),
    (158752, "statistics", "Very small self-correlation",
     "correlation([-1e-200,1e-200],[-1e-200,1e-200]) == 1.0",
     "correlation([1,2,3],[3,2,1]) == -1.0"),
    (158755, "statistics", "Harmonic mean of identical subnormals",
     "harmonic_mean([1e-320,1e-320]) == 1e-320", "harmonic_mean([2,6]) == 3.0"),
    (158759, "statistics", "Finite quartiles from opposite extremes",
     "quantiles([-6e307,6e307], n=4) == [-9e307,0.0,9e307]",
     "quantiles([1,2,3], n=2) == [2.0]"),
    (158751, "statistics", "Tiny regression inputs",
     "linear_regression([0.0,1e-200],[0.0,1e-200]) == (1.0,0.0)",
     "linear_regression([1,2],[3,5]) == (2.0,1.0)"),
    (158760, "statistics", "Covariance overflow",
     "covariance([-7e153,-7e153,7e153,7e153],[-7e153,-7e153,7e153,7e153]) == 6.533333333333333e307",
     "covariance([1,2,3],[3,2,1]) == -1.0"),
    (158756, "statistics", "Finite mean after an overflowing sum",
     "fmean([1e308,1e308]) == 1e308", "fmean([1,3]) == 2.0"),
    (158754, "statistics", "Standard deviation with known mean",
     "pstdev([-1e160,1e160], mu=0.0) == 1e160", "pstdev([1,5], mu=3.0) == 2.0"),
    (69364, "statistics", "Large equal values in mean", "mean([1e308,1e308]) == 1e308",
     "mean([2,4]) == 3.0"),
    (71100, "statistics", "Boolean sample average", "mean([True,False]) == 0.5",
     "mean([1,3]) == 2.0"),
    (163030, "statistics", "Upper bound for near-collinear inputs",
     "correlation([-96.58825002910613,-33.41758764126037,80.88757048749329,24.053051499453687],"
     "[-243.97798201783226,-86.05132604821785,199.7115692736663,57.62527180356729]) <= 1.0",
     "correlation([1,2,3],[3,2,1]) == -1.0"),
    (160633, "textwrap", "Retain a prefix when shortening a long word",
     "shorten('xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',width=10) == 'xxxx [...]'",
     "shorten('a b',width=10) == 'a b'"),
    (139065, "textwrap", "Avoid trailing blanks before a long word",
     """wrap('Did you say "supercalifragilisticexpialidocious?"',12) == ['Did you say','"supercalifr','agilisticexp','ialidocious?','"']""",
     "wrap('abc def',3) == ['abc','def']"),
    (87684, "textwrap", "Truncate at a word boundary",
     "shorten('hello world!!!!!!', width=7, placeholder='') == 'hello'",
     "shorten('hello world!', width=7, placeholder='') == 'hello'"),
    (59250, "textwrap", "Proposed dedent behavior for blank CRLF lines",
     r"dedent('  hello\r\n\r\n  world\r\n') == 'hello\r\n\r\nworld\r\n'",
     r"dedent('  a\n  b') == 'a\nb'"),
    (117201, "posixpath", "Common prefix with two leading slashes",
     "commonpath(['//foo/bar','//foo/baz']) == '//foo'",
     "commonpath(['/a/b','/a/c']) == '/a'"),
    (117338, "posixpath", "Real path with two leading slashes",
     "realpath('//foo') == '//foo'", "realpath('/') == '/'"),
    (106498, "colorsys", "HLS conversion near white",
     "rgb_to_hls(1,1,0.9999999999999999) == (0.16666666666666666,1.0,1.0)",
     "rgb_to_hls(1,0,0) == (0.0,0.5,1.0)"),
]


# Additional checks introduced after initial manual review. Never passed to solve().
CONTROLS = {
    "textwrap": [
        "wrap('abc def',width=5) == ['abc','def']",
        "wrap('abc def',width=7) == ['abc def']",
        "shorten('one two three',width=9) == 'one [...]'",
        r"dedent('  line\n') == 'line\n'"],
    "statistics": [
        "median([1,4,5]) == 4", "median([-5,9]) == 2.0",
        "median([5e-324,5e-324]) == 5e-324", "median([-1e308,1e308]) == 0.0", "pstdev([1,2,3]) == 0.816496580927726",
        "fmean([1,2,3]) == 2.0", "covariance([1,2,3],[1,2,3]) == 1.0",
        "quantiles([1,2,3,4,5]) == [1.5,3.0,4.5]",
        "linear_regression([0,1,2],[2,4,6]) == (2.0,2.0)",
        "harmonic_mean([1,2]) == 1.3333333333333333",
        "correlation([1,2,3],[1,0,1]) == 0.0", "mean([1,2,3]) == 2.0"],
    "colorsys": ["rgb_to_hls(0,0,0) == (0.0,0.0,0.0)"],
    "posixpath": ["commonpath(['a/b','a/c']) == 'a'", "realpath('/a/../') == '/'",
                  "realpath('/foo') == '/foo'", "realpath('/a/b') == '/a/b'",
                  "realpath('///foo') == '/foo'", "realpath('/a/../b') == '/b'",
                  "realpath(b'/foo') == b'/foo'"],
}


def validate_candidate(base, module, report):
    """Run additional tests on both input and patched copies before publication."""
    from repo_agent import apply, run_suite
    import subprocess
    last = report["attempts"][-1]
    site = report["sites"][last["site"]]
    _, candidate = apply(base, site, last["expression"])
    code = "import subject, unittest\nclass Controls(unittest.TestCase):\n"
    for i, line in enumerate(CONTROLS[module]):
        call, value = line.split(" == ")
        code += f"    def test_{i}(self): self.assertEqual(subject.{call}, {value})\n"
    (base / "test_extra.py").write_text(code)
    report["additional_checks"] = {"count": len(CONTROLS[module])}
    try:
        original = run_suite(base, 2)
        modified = run_suite(base, 2, (site["path"], candidate))
        controls = [t for t in original["tests"] if t.startswith("test_extra.")]
        if (len(controls) == len(CONTROLS[module]) and
                not set(controls).intersection(original["failures"]) and
                original["tests"] == modified["tests"] and modified["ok"] and
                not modified["skipped"] and not modified["expected"]):
            report["additional_checks"]["passed"] = True
            return
        report["additional_checks"]["failures"] = modified["failures"]
    except (RuntimeError, subprocess.TimeoutExpired) as exc:
        report["additional_checks"]["error"] = str(exc)
    report["status"] = "withheld after additional checks"
    report.pop("patch")
    report.pop("solved_by")


def extra_validator(module):
    def verify(base, report, attempt):
        trial = dict(status="passed", sites=report["sites"], attempts=[attempt],
                     patch="", solved_by=attempt["origin"])
        with TemporaryDirectory() as tmp:
            copy = Path(tmp) / "validation"
            shutil.copytree(base, copy)
            validate_candidate(copy, module, trial)
        return trial["additional_checks"]
    return verify


def evaluate(case, out, model, retries=3, budget=12, team=False, allow_search=True):
    number, module, title, example, control = case
    url = f"https://github.com/python/cpython/issues/{number}"
    issue = dict(title=title, body=f"assert {example}\nassert {control}", url=url)
    row = dict(number=number, title=title, module=module, url=url, reproduced=False,
               repaired=False, attempts=0, status="setup error")
    start = time.monotonic()
    try:
        source = (Path(sysconfig.get_path("stdlib")) / (module + ".py")).read_bytes()
        row["sha256"] = sha256(source).hexdigest()
        with TemporaryDirectory() as tmp:
            base = Path(tmp) / "source"
            base.mkdir()
            (base / "subject.py").write_bytes(source)
            generated = install(base, issue, "subject." + example.split("(")[0])
            calls = []
            def counted(context):
                calls.append(1)
                row["model_calls"] = len(calls)
                return model(context)
            report = solve(base, issue, Path(tmp)/"memory", model=counted if model else None, timeout=2,
                           generated=generated, retries=retries, budget=budget,
                           extra_check=extra_validator(module), team=team, allow_search=allow_search)
            row["candidate"] = any("additional_checks" in a for a in report["attempts"])
            row["withheld"] = sum(a.get("phase") == "additional" for a in report["attempts"])
            report["seconds"] = round(time.monotonic() - start, 3)
            baseline = report["baseline"]
            primary = "test_repopilot_generated.Generated.test_case_0"
            control_id = "test_repopilot_generated.Generated.test_case_1"
            valid = (set(baseline["tests"]) == {primary, control_id}
                     and not baseline["skipped"] and not baseline["expected"]
                     and report["status"] != "generated test did not reach target"
                     and control_id not in baseline["failures"])
            if valid:
                row.update(reproduced=primary in baseline["failures"], status=report["status"],
                           repaired=report["status"] == "passed", attempts=len(report["attempts"]))
            else:
                row["status"] = "invalid control or discovery"
            row["timeouts"] = sum("timed out" in a.get("error", "") for a in report["attempts"])
            row["model_error"] = report.get("model_error")
            if model:
                row["model"] = report["model"]
                row["model_trials"] = model_trials(report)
            if team:
                row["model_calls"] = report.get("model_calls", 0)
                row["roles"] = [e["role"] for e in report["workflow"]]
                row["review_rejections"] = sum(a.get("phase") == "review" for a in report["attempts"])
            row["seconds"] = report["seconds"]
            row["origin"] = report.get("solved_by")
            publish(report, out / str(number))
    except Exception as exc:
        row["error"] = str(exc)
    return row


def model_trials(report):
    trials = []
    for attempt in report["attempts"]:
        if attempt["origin"] not in {"ollama", "guided_search"}:
            continue
        trial = {key: attempt.get(key) for key in
                 ("origin", "site", "location", "phase", "outcome", "error")}
        if "objection_test" in attempt:
            trial["objection_test"] = attempt["objection_test"]["status"]
        trial["multiline"] = "\n" in str(attempt.get("expression", ""))
        trials.append(trial)
    return trials


def render(out, rows, mode):
    data = dict(python=platform.python_version(), platform=platform.system(), mode=mode,
                total=len(rows), reproduced=sum(r["reproduced"] for r in rows),
                candidates=sum(bool(r.get("candidate")) for r in rows),
                repaired=sum(r["repaired"] for r in rows),
                timed_out_attempts=sum(r.get("timeouts", 0) for r in rows), rows=rows)
    (out / "summary.json").write_text(json.dumps(data, indent=2))
    html = """<!doctype html><meta charset="utf-8"><title>RepoPilot | CPython evaluation</title>
    <style>body{max-width:960px;margin:5% auto;padding:1em;font:16px/1.6 system-ui;color:#152c40}
    table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:10px;border-bottom:1px solid #ccd}
    a{color:#006858}</style><h1>RepoPilot · CPython reports</h1>"""
    html += (f"<p>Python {data['python']} · {mode} · {len(rows)} cases · "
             f"{data['reproduced']} reproduced · {data['repaired']} passed additional checks · {data['timed_out_attempts']} timed-out attempts</p>"
             "<p>Curated examples against local modules, with one control per issue and additional tests for passing candidates.</p>"
             "<table><tr><th>Issue</th><th>Module</th><th>Example</th><th>Run</th></tr>")
    for r in rows:
        n = r["number"]
        link = f'<a href="{n}/index.html">{escape(r["status"])}</a>' if (out/str(n)).exists() else escape(r["status"])
        html += f'<tr><td><a href="{r["url"]}">#{n}</a></td><td>{r["module"]}</td><td>{escape(r["title"])}</td><td>{link}</td></tr>'
    (out/"index.html").write_text(html + "</table>", encoding="utf-8")
    print(data["total"], "cases,", data["reproduced"], "reproduced,", data["repaired"], "candidate repairs")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--out", type=Path)
    target.add_argument("--diagnose", type=Path, help="Print saved model attempts without running tests")
    parser.add_argument("--ollama", action="store_true")
    parser.add_argument("--team", action="store_true", help="Use local Ollama planning and review")
    parser.add_argument("--issue", action="append", type=int, choices=[c[0] for c in CASES],
                        help="Repeat to select a subset of reports")
    parser.add_argument("--retries", type=int, default=3)
    parser.add_argument("--budget", type=int, default=12)
    args = parser.parse_args()
    if args.diagnose:
        files = sorted(args.diagnose.glob("*/results.json"))
        if not files:
            parser.error("Expected a benchmark directory with per-issue results.json files")
        for path in files:
            report = json.loads(path.read_text(encoding="utf-8"))
            print(json.dumps(dict(issue=path.parent.name, model_error=report.get("model_error"),
                                  trials=model_trials(report)), indent=2))
        parser.exit()
    if args.retries < 0 or args.budget < 1:
        parser.error("Use nonnegative retries and a positive budget")
    args.out.mkdir(parents=True, exist_ok=False)
    mode = "Ollama team + search" if args.team else "Ollama + search" if args.ollama else "offline"
    rows = []
    selected = [c for c in CASES if not args.issue or c[0] in args.issue]
    for i, case in enumerate(selected, 1):
        print(f"[{i}/{len(selected)}] Testing #{case[0]} · {case[2]}", flush=True)
        row = evaluate(case, args.out, propose if args.ollama or args.team else None, args.retries, args.budget, args.team)
        if row.get("model_error"):
            print("Local model error:", row["model_error"], flush=True)
        print(row["number"], row["status"], row.get("origin") or row.get("error", ""), flush=True)
        rows.append(row)
        render(args.out, rows, mode)
