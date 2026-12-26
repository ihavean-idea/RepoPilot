"""Run the same issue examples in three repair modes with per-case checkpoints."""
import argparse
from hashlib import sha256
from html import escape
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import platform
import sysconfig
from tempfile import TemporaryDirectory
import time

os.environ.setdefault("REPOPILOT_MODEL", "qwen2.5-coder:7b")
import benchmark
from comparison_cases import CASES, CHECKS, normalized
from repo_agent import MODEL, propose

MODES = ("search", "ai", "hybrid")
ROOT = Path(__file__).resolve().parent


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def config():
    files = ["edit_ops", "benchmark", "comparison_cases", "compare", "repo_agent", "regression",
             "repo_worker", "repair_lab", "block_edits", "ollama_model", "repopilot"]
    return dict(python=platform.python_version(), platform=platform.system(), model=MODEL,
                code={f: digest(ROOT / (f+".py")) for f in files},
                sources={m: digest(Path(sysconfig.get_path("stdlib")) / (m+".py"))
                         for m in sorted({c[1] for c in CASES})})


def atomic(path, content):
    temp = path.with_suffix(path.suffix+".tmp")
    temp.write_text(content, encoding="utf-8")
    temp.replace(path)


def check_model():
    if MODEL not in {"qwen2.5-coder:3b", "qwen2.5-coder:7b", "qwen3.5:9b"}:
        raise ValueError("Choose an approved local model")
    conn = HTTPConnection("127.0.0.1", 11434, timeout=8)
    try:
        conn.request("GET", "/api/tags")
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError("Cannot list local models")
        for item in json.load(response)["models"]:
            if item["name"] == MODEL:
                return item["digest"]
        raise ValueError(f"Local model {MODEL} is missing")
    finally:
        conn.close()


def run_case(case, mode, folder):
    number = case[0]
    start = time.monotonic()
    with TemporaryDirectory(dir=folder) as tmp:
        row = benchmark.evaluate(normalized(case), Path(tmp), None if mode == "search" else propose,
                                 retries=2, budget=12, allow_search=mode != "ai")
        if row.get("error"):
            row.update(status="setup error", repaired=False, origin=None)
        row["seconds"] = round(time.monotonic()-start, 3)
        row.setdefault("model_calls", 0)
        result = Path(tmp)/str(number)
        if not result.exists():
            result.mkdir()
        (result/"row.json").write_text(json.dumps(row, indent=2))
        result.rename(folder/str(number))
    return row


def metrics(rows):
    reproduced = sum(r["reproduced"] for r in rows)
    passed = sum(r["repaired"] for r in rows)
    return dict(completed=len(rows), reproduced=reproduced, passed=passed,
                rate=round(passed/reproduced, 4) if reproduced else None,
                seconds=round(sum(r["seconds"] for r in rows), 3),
                model_calls=sum(r["model_calls"] for r in rows),
                model_errors=sum(bool(r.get("model_error")) for r in rows),
                setup_errors=sum(bool(r.get("error")) for r in rows),
                model_repairs=sum(r.get("origin") == "ollama" and r["repaired"] for r in rows))


def summarize(out, metadata):
    runs = {}
    page = ['<!doctype html><meta charset="utf-8"><title>RepoPilot comparison</title>',
            '<style>body{font:16px system-ui;margin:6% auto;max-width:1050px;padding:16px;color:#18352b}table{width:100%;border-collapse:collapse}td,th{padding:12px;text-align:left;border-bottom:1px solid #ddd}a{color:#08634b}</style>',
            '<h1>RepoPilot · CPython comparison</h1>',
            f'<p>Python {metadata["python"]} · {metadata["platform"]} · {len(CASES)} issue examples</p>',
            '<p>Pass rate uses reproduced cases. Already passing examples earn no repair credit. See each run for errors and test results.</p>',
            '<table><tr><th>Mode<th>Done<th>Reproduced<th>Passed<th>Rate<th>Seconds<th>Calls<th>Model errors<th>Setup errors']
    for mode in MODES:
        paths = [out/mode/str(c[0])/"row.json" for c in CASES]
        rows = [json.loads(p.read_text()) for p in paths if p.exists()]
        if not rows:
            page.append(f'<tr><td>{mode}<td colspan="8">Not run')
            continue
        m = metrics(rows)
        runs[mode] = dict(metrics=m, rows=rows)
        rate = f'{m["rate"]:.1%}' if m["rate"] is not None else "—"
        page.append(f'<tr><td><a href="{mode}/index.html">{mode}</a>')
        for v in [len(rows),m["reproduced"],m["passed"],rate,m["seconds"],m["model_calls"],m["model_errors"],m["setup_errors"]]:
            page.append(f'<td>{v}')
    atomic(out/"comparison.json", json.dumps(dict(config=metadata, runs=runs), indent=2))
    atomic(out/"index.html", "".join(page)+'</table><p>Configured local model · '+escape(MODEL)+'</p>')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--mode", choices=(*MODES,"all"), default="all")
    parser.add_argument("--issue", type=int, action="append", choices=[c[0] for c in CASES],
                        help="Run selected issues first. Omit this flag later to complete the set.")
    args = parser.parse_args()
    out = args.out
    out.mkdir(parents=True, exist_ok=True)
    meta = out/"config.json"
    current = config()
    if meta.exists():
        previous = json.loads(meta.read_text())
        if {k:v for k,v in previous.items() if k != "model_digest"} != current:
            parser.error("Code, runtime or source changed. Choose a fresh --out.")
        current = previous
    elif any(out.iterdir()):
        parser.error("Use an empty directory for the first run")
    atomic(meta, json.dumps(current, indent=2))
    benchmark.CONTROLS.update(CHECKS)
    for mode in MODES if args.mode == "all" else [args.mode]:
        folder = out/mode
        folder.mkdir(exist_ok=True)
        rows = []
        checked = False
        selected = [case for case in CASES if not args.issue or case[0] in args.issue]
        for i, case in enumerate(selected, 1):
            path = folder/str(case[0])/"row.json"
            if path.exists():
                row = json.loads(path.read_text())
            else:
                if mode != "search" and not checked:
                    try:
                        model_id = check_model()
                    except (OSError, ValueError) as exc:
                        parser.error(f"{exc}. Start Ollama and rerun to resume.")
                    if current.setdefault("model_digest", model_id) != model_id:
                        parser.error("Model changed. Choose a new output folder.")
                    atomic(meta, json.dumps(current, indent=2))
                    checked = True
                print(f"{mode} [{i}/{len(selected)}] #{case[0]}", flush=True)
                row = run_case(case, mode, folder)
                print(row["status"], row.get("error",""),row.get("model_error") or "",flush=True)
            if i == len(selected) or not (folder/str(selected[i][0])/"row.json").exists():
                files = [folder/str(c[0])/"row.json" for c in CASES]
                rows = [json.loads(f.read_text()) for f in files if f.exists()]
                benchmark.render(folder, rows, mode)
                summarize(out, current)
    print(out/"index.html")


if __name__ == "__main__":
    main()
