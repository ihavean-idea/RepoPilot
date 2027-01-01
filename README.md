# RepoPilot

**A local Python repair agent that tests its own patches.** Give RepoPilot a bug report and a trusted checkout. It traces failing tests, ranks the code they reach, and tries small edits in temporary copies. You get a diff to review and a record of why other attempts failed.

**[Open the live demo](https://repopilot-aii.vercel.app)** · [Try a fix](https://repopilot-aii.vercel.app/#lab) · [Explore 20 cases](https://repopilot-aii.vercel.app/#bench) · [Live Hybrid v3 & v4 results](benchmarks/HYBRID-V3-AND-V4.md) · [Web demo source](web-demo/)

[Quick start](#local-dashboard) · [Architecture](#how-a-repair-works) · [Benchmark results](#benchmark-results) · [User guide](docs/guide.md)

## Local dashboard

The bundled example runs offline with Python 3.10+ on macOS or Linux. It needs only the standard library.

```bash
git clone https://github.com/ihavean-idea/RepoPilot.git
cd RepoPilot
python3 dashboard.py
```

The dashboard opens at [127.0.0.1:8765](http://127.0.0.1:8765). Choose **Offline search** and click **Run repair** to start a fresh investigation. The first view can show a saved run.

In [sktime #12377](https://github.com/sktime/sktime/issues/12377), a nearest-event search gets stuck at the first duplicate. For a query of `9` against `[1, 1, 9]`, it returns `1`. The candidate advances past equal neighbors while preserving the original tie rule for distinct values. Two tests fail initially. All three bundled tests pass after the edit, including a grid of 3,765 input combinations.

To try the planner, coder and reviewer roles, start Ollama locally, run `ollama pull qwen2.5-coder:7b` and select **Ollama team**. The roles use separate contexts with the same model.

> **Run only trusted projects.** Temporary copies protect the working tree from direct edits. Test code still runs with your user permissions and can access files or the network. Review candidate patches before applying them.

## Repair replay

[Replay the passing patch](https://repopilot-aii.vercel.app/#replay/84774/1) or [inspect the withheld edit](https://repopilot-aii.vercel.app/#replay/51860/4). Both replays work without installing anything. In the [browser workspace](https://repopilot-aii.vercel.app/#workspace), you can inspect a patch and run Python checks on the bundled example. The [model comparison](https://repopilot-aii.vercel.app/#bench) uses Ollama on your computer. Each model gets up to three attempts on the same cases, with repair history and rule-based fallbacks disabled. Use the local dashboard to investigate a trusted checkout.

The screenshot shows a recorded walkthrough of [CPython #84774](https://github.com/python/cpython/issues/84774). Joining a base URL with `this//double/path` loses the empty segment between the slashes.

<p align="center">
  <img src="docs/assets/repair-replay.webp" width="680" alt="RepoPilot repair replay comparing the actual collapsed URL with the expected double slash, alongside a second case withheld after testing.">
</p>

**Why withhold a patch?** In [CPython #51860](https://github.com/python/cpython/issues/51860), one edit kept the hash in `foo#bar` as requested, but it also stopped `a # b` from treating the suffix as a comment. The additional checks caught the regression.

Replay both examples with local search and open `replay/index.html`. Use a fresh output directory for a new run.

```bash
python3 compare.py --mode search --issue 84774 --issue 51860 --out replay
```

## How a repair works

```mermaid
flowchart TD
    A["Issue and trusted Python checkout"] --> B["Copy project and run unittest"]
    B --> C{"Failure reproduced?"}
    C -->|No| D["Report evidence and stop"]
    C -->|Yes| E["Rank functions using call traces and issue text"]
    E --> F["Find editable expressions in the syntax tree"]
    F --> G["Local model or deterministic search"]
    G --> H["Validate the edit and run focused tests"]
    H -->|Pass| I["Run the full suite and available controls"]
    H -->|Reject or fail| J{"Attempts left?"}
    I -->|Fail| J
    J -->|Yes| G
    J -->|No| K["Save unresolved report"]
    I -->|Pass| L["Show candidate and evidence for human review"]
```

- [Localization](repo_agent.py) uses test coverage and calls named in the reproducer to prioritize up to five functions and 20 edit sites.
- [Edit selection](edit_ops.py) derives operations from existing source. For example, RepoPilot can change one comparison inside an `and` expression while preserving the other conditions.
- [Regression tests](regression.py) turn literal examples into executable checks for an approved function. The dashboard flags automatically inferred expectations for human review.
- [Verification](repo_worker.py) records test outcomes and traces for both `unittest` and [`pytest`](pytest_worker.py) (`--runner {unittest,pytest,auto}`). RepoPilot checks the test inventory and keeps model-written, model-selected and search-generated edits separate.

The agent targets small Python changes in projects using `unittest` or standard `pytest` functions. It does not handle complex multi-file repairs. It never pushes a proposed fix to the target repository.

## Benchmark results

### Web demo · v4 release candidate

The [v4 report](benchmarks/HYBRID-V3-AND-V4.md) separates rule repairs from model contributions. Each denominator counts only cases that failed before repair.

| Suite | Reproduced | Passed with rules | Already passing |
| --- | ---: | ---: | ---: |
| Development | 17 of 20 | 14/17 (82.4%) | 3 |
| Held out | 7 of 10 | 5/7 | 3 |

On the development set, Qwen fixed **0 of the 3** cases left after rules. The held-out run used rules alone. Five of its seven reproduced failures were variants of familiar problems. The two remaining cases tested new shapes, and one passed.

Run `cd web-demo && npm ci && npm run heldout` to repeat the held-out evaluation.
### Frozen evaluation · v4 through v5.2

On [50 reduced CPython issues](benchmarks/V5-SOURCES.md), the v5.2 offline rules passed the supplied tests on 10 cases. **Eight passed additional checks**, up from four in v5.1. Six also matched the reference syntax trees. The two known false positives remain withheld. The new rules were developed on this set.

[Latest results and replay instructions](benchmarks/V5-RUN-03.md) · [v5.1](benchmarks/V5-RUN-02.md) · [First v5 run](benchmarks/V5-RUN-01.md) · [v4 baseline](benchmarks/V5-BASELINE.md) · [Protocol](benchmarks/V5.md)

### External evaluation on QuixBugs

The v5.1 and v5.2 offline rules each repaired **3 of 40 Python programs**. All three patches passed 25,285 additional inputs. Both versions tried the same 113 edits. None used the new multi-statement rules. The comparison included 263 upstream tests after two default skips and 13 exclusions for execution cost.

[Paired results, limitations and reproduction](benchmarks/QUIXBUGS.md) · [Raw trials](benchmarks/quixbugs-v52.json)

### Optional expression search

After inspecting the QuixBugs misses, we added an [experimental second pass](benchmarks/QUIXBUGS-FALLBACKS.md). It produced 15 more repairs that passed 19,277 additional checks, taking the development total to 18/40. It proposed no edits on the 40 remaining CPython cases. The original 3/40 external result still stands.

On the same 37 misses, [local Qwen3.5 9B](benchmarks/QUIXBUGS-FALLBACKS.md#local-qwen35-9b) repaired four programs that passed 9,731 additional checks. Two overlapped with the extra rules. The model and extra rules ran independently.

### HumanEvalPack transfer check

On [164 Python tasks](benchmarks/HUMANEVALPACK.md), the frozen v5.2 rules produced 13 patches that passed the full tests. **12 passed independent review.** One patch and the upstream reference shared a mixed-case dictionary bug. The extra rules added no repairs and remain opt-in.

### Live local models on the v5.1 baseline

Qwen3.5 9B added **four reviewed repairs** beyond the four verified rule fixes. The combined run passed the supplied tests on 12/50 cases and additional checks on 8/50. Qwen2.5-Coder 3B and 7B each added two reviewed repairs, for 6/50 with rules. This comparison used the local benchmark runner. The browser demo has its own protocol.

[Paired results and reproduction](benchmarks/V5-MODELS.md) · [Detailed review](benchmarks/model-review.json) · [Earlier 3B experiment](benchmarks/V5-LOCAL.md)

### Generated regression tests

An offline [test generator and replay](benchmarks/V5-REGRESSIONS.md) produced 400 checks across 15 cases. With reference implementations, the checks flagged all six distinct edits withheld in earlier review and none of the ten accepted edits. The known failures informed the generator design. Testing on unseen issues remains open.

### Earlier local Python comparison

The local runner used different fixtures and checks. Its results are separate from the web demo scores.

On 20 issue-derived CPython examples, **13 failures reproduced** and seven examples already passed. With constrained selection, 22 of 24 AI proposals reached testing. Two passed all available checks.

![AI proposals reaching tests increased from 0 of 26 to 22 of 24. Total AI-mode runtime fell from 673 to 344 seconds.](docs/assets/benchmark.svg)

| Updated mode | Passing cases | Model calls | Total runtime |
| --- | ---: | ---: | ---: |
| Deterministic search | 2/13 | 0 | 22.2 s |
| AI selection without automatic fallback | 2/13 | 24 | 344.5 s |
| Hybrid | 2/13 | 24 | 347.9 s |

Search alone matched both model modes and finished fastest. The two passing cases involved the same URL-joining behavior. The model selected a built-in edit developed after those failures were observed. These results measure a development set and do not establish repair accuracy on unfamiliar repositories.

[Method and limitations](benchmarks/COMPARISON.md) · [Original run](benchmarks/comparison-macos-3.13.7.json) · [Updated run](benchmarks/constrained-macos-3.13.7.json) · [Reproduce the comparison](docs/guide.md#compare-repair-modes)

## Run on your own code

For a trusted checkout with dependencies already installed, supply its path and matching public GitHub repository. Paste an issue URL into the dashboard. Custom runs fetch public issue text from GitHub.

```bash
python3 dashboard.py --checkout /path/to/project --repo owner/project --trusted-local
```

| Task | Reference |
| --- | --- |
| Run an investigation from the terminal | [CLI and report files](docs/guide.md#run-an-issue-investigation) |
| Generate a test from a bug report | [Regression test generation](docs/guide.md#generate-regression-tests) |
| Inspect agent decisions | [Local team mode](docs/guide.md#local-team-mode) |
| Test the engine without Ollama | Run `python3 -m unittest -q` from the repository root |
| Check bundled source attribution | [sktime license](examples/LICENSE.sktime) |
