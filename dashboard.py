"""Local RepoPilot dashboard. Run python3 dashboard.py from the checkout."""
import argparse
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from threading import Lock, Thread
import time
from uuid import uuid4
import webbrowser

if __name__ == "__main__":
    os.environ.setdefault("REPOPILOT_MODEL", "qwen2.5-coder:7b")
from activity import listener, emit
from issue_input import load_issue
from repo_agent import MODEL, propose, publish, snapshot, solve

ROOT = Path(__file__).resolve().parent
DEMO = ROOT / "examples/snapshot"
SAMPLE = "https://github.com/sktime/sktime/issues/12377"
ASSETS = {"/": ("text/html", "web/index.html"),
          "/app.js": ("text/javascript", "web/app.js"),
          "/style.css": ("text/css", "web/style.css"),
          "/benchmark": ("application/json", "benchmarks/multiline-3.12.16.json"),
          "/example": ("application/json", "web/example.json")}


class Workspace:
    def __init__(self, root, repo, home):
        self.root, self.repo, self.home = root.resolve(), repo, home.resolve()
        if self.home.is_relative_to(self.root):
            raise ValueError("Dashboard reports must be outside the target checkout")
        self.lock = Lock()
        self.job = None
        self.history = []
        self.home.mkdir(parents=True, exist_ok=True, mode=0o700)
        for path in sorted(self.home.glob("*/results.json"), key=lambda p: p.stat().st_mtime, reverse=True):
            try:
                self.history.append(self.describe(json.loads(path.read_text()), path.parent.name))
            except (ValueError, KeyError, OSError, TypeError):
                continue
            if len(self.history) == 30:
                break

    @staticmethod
    def describe(result, key):
        return dict(id=key, title=result["issue"]["title"], status=result["status"],
                    seconds=result["seconds"], date=result["date"])

    def state(self):
        with self.lock:
            return dict(repo=self.repo, model=MODEL, demo=self.root == DEMO,
                        job=dict(self.job, events=self.job["events"][:]) if self.job else None,
                        history=self.history[:])

    def start(self, url, mode):
        if mode not in ("offline", "team"):
            raise ValueError("Unknown mode")
        if not isinstance(url, str) or not re.fullmatch(
                rf"https://github\.com/{re.escape(self.repo)}/issues/[1-9][0-9]{{0,15}}/?", url, re.I):
            raise ValueError(f"Choose a public GitHub issue for {self.repo}. Change checkouts in Terminal.")
        if self.root == DEMO and url.rstrip("/").lower() != SAMPLE:
            raise ValueError("The bundled snapshot covers only #12377. Start with --checkout to use another project.")
        with self.lock:
            if self.job and self.job["running"]:
                raise ValueError("A run is already active")
            key = uuid4().hex
            self.job = dict(id=key, running=True, events=[], url=url, start=time.time(), mode=mode)
        Thread(target=self.run, args=(key, url, mode), daemon=True).start()
        return key

    def run(self, key, url, mode):
        start = time.monotonic()
        def log(stage, message):
            with self.lock:
                self.job["events"].append(dict(stage=stage, message=message,
                                               seconds=round(time.monotonic()-start, 2)))
        token = listener.set(log)
        try:
            emit("Issue", "Reading saved issue" if self.root == DEMO else "Loading public GitHub issue")
            issue = load_issue(ROOT / "examples/issue.json" if self.root == DEMO else url)
            issue["url"] = url
            with TemporaryDirectory() as temp:
                base = Path(temp) / "checkout"
                if base.resolve().is_relative_to(self.root):
                    raise ValueError("Temporary folder must be outside checkout")
                emit("Snapshot", "Copying trusted project into a temporary directory")
                snapshot(self.root, base)
                report = solve(base, issue, self.home / "memory", propose if mode == "team" else None,
                               retries=2, team=mode == "team", audit_veto=True)
            emit("Finished", report["status"])
            report.update(seconds=round(time.monotonic()-start, 2), date=int(time.time()),
                          events=self.state()["job"]["events"])
            publish(report, self.home / key)
            with self.lock:
                self.history = [self.describe(report, key), *self.history[:29]]
        except Exception as exc:
            with self.lock:
                self.job["error"] = str(exc) or type(exc).__name__
        finally:
            listener.reset(token)
            with self.lock:
                self.job["running"] = False


class Handler(BaseHTTPRequestHandler):
    def respond(self, data, kind="application/json", code=200):
        body = data if isinstance(data, bytes) else json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Type", kind + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(body)

    def allowed(self):
        return self.headers.get("Host") == f"127.0.0.1:{self.server.server_port}"

    def do_GET(self):
        if not self.allowed():
            return self.respond({}, code=403)
        app = self.server.workspace
        if self.path in ASSETS:
            kind, file = ASSETS[self.path]
            return self.respond((ROOT/file).read_bytes(), kind)
        if self.path == "/state":
            return self.respond(app.state())
        if re.fullmatch("/runs/[a-f0-9]{32}", self.path):
            file = app.home / self.path[6:] / "results.json"
            if file.is_file():
                return self.respond(file.read_bytes())
        self.respond({}, code=404)

    def do_POST(self):
        if (not self.allowed() or self.path != "/run" or
                self.headers.get("Origin") != "http://" + self.headers["Host"] or
                self.headers.get_content_type() != "application/json"):
            return self.respond({}, code=403)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 2048:
                raise ValueError("Invalid request size")
            body = json.loads(self.rfile.read(size))
            if not isinstance(body, dict):
                raise ValueError("Expected an issue URL and mode")
            self.respond(dict(id=self.server.workspace.start(body.get("url"), body.get("mode"))))
        except ValueError as exc:
            self.respond(dict(error=str(exc)), code=400)

    def log_message(self, *args):
        pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkout", type=Path)
    parser.add_argument("--repo", help="owner/repository")
    parser.add_argument("--trusted-local", action="store_true")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--no-open", action="store_true")
    args = parser.parse_args()
    if args.checkout or args.repo:
        if not (args.trusted_local and args.checkout and args.checkout.is_dir() and
                args.repo and re.fullmatch(r"[\w.-]+/[\w.-]+", args.repo)):
            parser.error("Custom runs need --checkout PATH --repo OWNER/NAME --trusted-local")
    root = (args.checkout or DEMO).resolve()
    repo = args.repo or "sktime/sktime"
    key = sha256(f"{root}:{repo}".encode()).hexdigest()[:20]
    app = Workspace(root, repo, Path.home()/".repopilot"/"dashboard"/key)
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        server.workspace = app
        url = f"http://127.0.0.1:{server.server_port}"
        print(f"RepoPilot · {url} · {repo} · Ctrl+C to stop", flush=True)
        if not args.no_open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
