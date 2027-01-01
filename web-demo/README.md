# RepoPilot Web (v5.2 development)

Static HTML, CSS, and JavaScript demo for RepoPilot. Live Python checks execute in Pyodide (`0.27.7`, Python `3.12.7`). Local AI requests use a visitor-run Ollama server (`127.0.0.1:11434` or `11435`); no hosted model server is required.

> **Human review required:** Passing checks only mean the supplied tests succeeded. Always inspect the unified diff and run upstream repository tests before applying any patch or publishing a contribution.

## Benchmark modes (`#bench`)

| Mode | Behavior | Inference required |
| --- | --- | --- |
| **Offline rules** | Runs up to 8 deterministic, AST-bounded rule candidates per case. | None |
| **Hybrid · Qwen 9B · v5.2** | Runs the full deterministic rule pass across all selected cases first; only unresolved cases are queued for `qwen3.5:9b` (up to 3 feedback-guided retries, seed `42`). | Local Ollama (`qwen3.5:9b`) |
| **Independent AST** | Queries `3B`, `7B`, and `9B` independently on the original function and failing trace; no rule fallback. | Local Ollama (all 3 models) |
| **Adaptive team** | Escalates `3B → 7B → 9B` with prior trial feedback. | Local Ollama (all 3 models) |
| **Fixed models** | Compares individual models separately with fixed seed `42`. | Local Ollama (all 3 models) |

## Fault localization and rule search

On the initial run, a line counts at most once per test. We prioritize the innermost target frame of an uncaught test error, then use the Ochiai score `f / sqrt(F * (f + p))`. Here `F` counts failing tests, and `f` and `p` count failing and passing tests that reached the line. The short event trace breaks ties. Multiple statements on one line share coverage.

Search ranks specialized rules and structured edits before generic mutations. All share the eight-attempt rule budget. Rule and model patches must preserve the list of tests discovered and the IDs actually started, including multiplicity.

The offline rules can rewrite short blocks reached by failing tests. Offline and hybrid runs have separate v5.2 storage keys to preserve v5.1 results.

- Move a collection conversion before an adjacent empty-input check, including a conversion wrapping a single-input `map`.
- Normalize a negative index after a two-sided bounds check when the next return uses its negation in a slice.
- Initialize the index of a zero-based `enumerate` loop when an empty loop leaves it unbound in a following `index + 1` calculation.
- Reuse an existing `AttributeError` fallback when a successful attribute read returns `None`. Keep zero and false values.
- Reuse an earlier constant return for empty input after a transformation.
- In a for loop, skip a missing value observed at an uncaught type or attribute error.

Each change must fit the selected range. The Python verifier regenerates allowed blocks from the original source, checks the exact offsets and text, compiles the result and reruns the tests. The model still receives expression sites only. A guard can change behavior on untested inputs, so inspect every diff.

For other edits, the generator cycles across sites, trying changes to comparisons, Boolean and arithmetic operators, slice bounds and attribute receivers. Trials include coverage counts. Every candidate starts from the original source and must pass the AST verifier and test inventory checks. The broader proposals can overfit weak tests. Review the diff and run more tests before use.

Run `cd dist && node ../localization.cjs` for independent development examples. See the [50-case evaluation](../benchmarks/V5-RUN-03.md) for the replay and review commands. The older ten-case suite now writes `v5-legacy-heldout-results.json` so the previous report is preserved.

## Demo: passing vs. withheld patch

- **Passing replay (`#replay/84774/1`):** Follows a recorded URL repair from reproduction and localization through edit verification.
- **Withheld replay (`#replay/51860/4`):** Shows a candidate whose initial check appeared green but was withheld because it broke comment/regression behavior.

## Verified results (kept strictly separate)

### 1. Frozen v3 snapshot (live Vercel `https://repopilot-aii.vercel.app/`)

- **Offline rules v2:** `10 / 17` reproduced failures (`58.8%`), `7` unresolved, `3` already passing, `0` model calls (`3.47s`).
- **Hybrid v3 with live `qwen3.5:9b`** (Apple M4, Ollama `0.40.26`, MLX runner, digest `d63f830f28d5...`): `10 / 17` rule fixes, **`0 / 7` incremental model fixes**, `7` unresolved, `3` already passing, `21` HTTP 200 calls, `0` timeouts (`865.74s`). All 13 previously settled cases triggered `0` model calls.

### 2. v4 release candidate (`transfer-v4/`, separate from frozen v3)

- **20-case development suite (offline):** **`14 / 17`** strict rule fixes (`82.4%`, `3.29s`, `0` model calls), `3` unresolved, `3` already passing. All 4 newly passing cases (`#117338`, `#139065`, `#158754`, `#158755`) passed extra regression controls.
  - `#158759` (`quantiles([-6e307, 6e307], n=4)`) passed the exact IEEE-754 oracle (`float(Fraction(-6e307) * 3 / 2)`) separately; it remains counted as `unresolved` against the strict decimal literal `-9e307` (1 ULP difference).
  - `#160633` and `#87684` (`textwrap.shorten` / `_wrap_chunks` `max_lines` + `placeholder`) remain unresolved.
- **10-case held-out suite (frozen v4 rules, SHA-256 recorded in `v4-heldout-results.json`):** **`5 / 7`** reproduced passed (`4 / 5` generalization variants, `1 / 2` unseen shapes; `3` already passing excluded).

## Optional expression search

The [expanded search](expanded-search.cjs) is a local experiment. It first runs the frozen v5.2 rules. If no edit passes, it tries up to eight more replacements at sites reached by failing tests. The extra rules cover recursion boundaries, empty worklists, comparison direction, accumulator bounds and paired indices. The browser keeps its original rule budget and saved comparisons.

Run from `web-demo` with Node 22 and a trusted single module whose unittest file imports `subject`. The command writes its JSON report to stdout, including a proposed module in `candidate` when tests pass. It leaves both input files untouched. Review the proposed change before applying it. The command has a 90-second overall limit and executes Python in Pyodide. Only use trusted code.

```sh
npm ci
npm run check:expanded
node expanded-search.cjs --trusted /path/to/subject.py /path/to/test_subject.py
```

See the [fallback evaluation](../benchmarks/QUIXBUGS-FALLBACKS.md) for the separate local model comparison, limitations and replay commands.

## Clean-install verification

```sh
npm ci
sh check.sh
cd dist && node ../heldout-eval.cjs
```

The seven checks in `check.sh` (`localization`, `rules-first`, `disconnected`, `verify-v3`, `retry-v3`, `ast-check`, `test-rp`) use scripted model replies in jsdom + Pyodide to verify routing, retry limits, AST validation, and resume behavior. They do **not** measure real Qwen accuracy.
