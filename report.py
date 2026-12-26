"""Offline report with filters, counterexamples and patch inspection."""
from html import escape
import json
from extra_cases import REPOS


def dashboard(reports, model):
    names = {"ollama": "Ollama", "guard_search": "Guard search", "mutation_search": "Mutation search",
             "unresolved": "Unresolved"}
    counts = dict.fromkeys(names, 0)
    sections = []
    for report in reports:
        issue = report["issue"]
        repo = REPOS.get(issue, "sktime/sktime")
        method = report.get("solved_by", "unresolved")
        counts[method] += 1
        baseline = report["baseline"]
        section = f"""<article data-method="{method}">
        <a href="https://github.com/{repo}/issues/{issue}">{repo} #{issue}</a>
        <h2>{escape(report['title'])}</h2>
        <p><b>{names[method]}</b> · {baseline['failures']:,} original failure{'s' if baseline['failures'] != 1 else ''} in {baseline['total']:,} cases</p>"""
        if site := report.get("site"):
            section += (f'<p>Selected {escape(site["kind"])} on line {site["line"]} · '
                        f'<code>{escape(site["target"])}</code></p>')
        rows = [("Baseline", "", baseline)]
        rows.extend((names[item["origin"]], item["expression"], item["result"])
                    for item in report["attempts"])
        for label, edit, result in rows:
            score = "Skipped or rejected" if "error" in result else f"{result['failures']:,} failure{'s' if result['failures'] != 1 else ''}"
            detail = result.get("error") or json.dumps(result.get("first_failure"), indent=2)
            if detail == "null":
                detail = "All bundled checks passed."
            section += f"""<details><summary>{label} · {score}</summary>
            <code>{escape(edit)}</code><pre>{escape(detail)}</pre></details>"""
        if "patch" in report:
            section += "<h3>Verified diff</h3><pre>"
            for line in report["patch"].splitlines():
                color = "add" if line.startswith("+") else "del" if line.startswith("-") else ""
                section += f'<span class="{color}">{escape(line)}</span>\n'
            section += "</pre>"
        sections.append(section + "</article>")
    filters = {"all": "All tasks", **names}
    counts["all"] = len(reports)
    buttons = "".join(f'<button data-filter="{key}" aria-pressed="{str(key=="all").lower()}">{label} · {counts[key]}</button>'
                      for key, label in filters.items())
    return PAGE.replace("{{buttons}}", buttons).replace("{{model}}", escape(model)).replace("{{tasks}}", "".join(sections))


PAGE = """<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>RepoPilot · Repair results</title>
<style>
body{margin:4vw auto;padding:0 5%;max-width:960px;background:#f4f6fa;color:#142941;font:16px/1.55 system-ui}
header{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap}
article{background:white;padding:clamp(16px,4vw,34px);margin:20px 0;border:1px solid #dde4eb;border-radius:14px}
h2,h3{margin:8px 0}a,b{color:#00685c}nav{display:flex;gap:8px;flex-wrap:wrap}
button{padding:9px 15px;border:1px solid #becbd4;border-radius:30px;background:white;color:inherit;font:inherit;cursor:pointer}
button[aria-pressed=true]{background:#173450;color:white}
summary{cursor:pointer;padding:12px 0;border-top:1px solid #dce3eb}
code,pre{overflow-wrap:anywhere;white-space:pre-wrap;font:14px/1.55 monospace}
pre{background:#14263a;color:#dde9f2;padding:16px;border-radius:8px}
.add{color:#7df1be}.del{color:#ffaaa1}
</style><header><h1>RepoPilot</h1><code>{{model}}</code></header>
<nav aria-label="Filter by repair method">{{buttons}}</nav>
<p id="empty" hidden>No tasks match this filter.</p><main>{{tasks}}</main>
<script type="module">
const buttons = document.querySelectorAll('button');
const tasks = document.querySelectorAll('article');
for (const button of buttons) {
  button.onclick = () => {
    for (const other of buttons) other.setAttribute('aria-pressed', String(other === button));
    const filter = button.dataset.filter;
    for (const task of tasks) task.hidden = filter !== 'all' && task.dataset.method !== filter;
    document.querySelector('#empty').hidden = !!document.querySelector('article:not([hidden])');
  };
}
</script></html>"""
