# RepoPilot user guide

[Project overview](../README.md)

Run commands from the repository root. The examples use a Unix shell. On Linux, open the generated HTML files in your browser instead of using the macOS `open` command.

RepoPilot investigates Python bugs and proposes reviewable diffs. It runs locally
with Python 3.10+ on macOS or Linux. The repository agent combines unittest
failure traces, issue text, optional local Ollama proposals and constrained search.

## Compare repair modes

[Before-and-after results and limitations](../benchmarks/COMPARISON.md) ·
[Per-issue data](../benchmarks/comparison-search-3.12.16.json)

On a 20-case CPython development benchmark, constrained edit selection brought
22 of 24 AI-mode proposals to execution, up from 0 of 26. All three modes
passed the same two of 13 reproduced cases. Both involve URL joining.

For a short model check, add `--mode ai --issue 84774 --issue 51860` to the command below.
Use a fresh output folder after changing versions.

Run the 20 issue examples with Python 3.10+ on macOS or Linux. The full
comparison uses a locally installed Ollama model. Repeat the same command
to resume a stopped run. Keep the output directory outside any test checkout.

    REPOPILOT_MODEL=qwen2.5-coder:7b python3 -u compare.py --out comparison-02
    open comparison-02/index.html

For a model-free run use `python3 compare.py --mode search --out baseline-01`.
The results page links each mode to individual test reports. Share
`comparison-02/comparison.json` for analysis. The dashboard also accepts each
mode's individual `summary.json` through **Import JSON**.

## Local dashboard

Run `python3 dashboard.py` from this directory. It opens
[the workspace](http://127.0.0.1:8765) in your default browser. Use
`--no-open` to open it manually. Stop the server with Ctrl+C.

Select **Run repair** to reproduce the bundled sktime #12377 case offline.
The initial example is a recorded run. Switch to **Ollama team** for a new
investigation with a locally installed model (default `qwen2.5-coder:7b`,
override with `REPOPILOT_MODEL`). Follow the activity log, compare the two
versions and download the JSON report or a passing candidate patch.
In the dashboard, if independent search rediscovers a reviewer-rejected
edit, RepoPilot tests it once. A passing disputed diff is shown as **needs
review** with the objection. It earns no repair credit or patch download.
CLI and benchmark review rules remain unchanged.
Passing means the recorded checks succeeded. Review the diff before applying it.

**Benchmarks** displays a recorded CPython benchmark. **Import JSON** opens
your own benchmark `summary.json` or agent `results.json` in the browser.
**History** lists the last 30 saved reports for this checkout. Reports and
search memory persist under `~/.repopilot/dashboard/` and can include source
and issue text. Imported files stay in the browser.

To investigate another public issue, supply a matching trusted Python checkout
with runnable unittest tests, then paste its issue URL into the workspace.

    python3 dashboard.py --checkout /path/to/project --repo owner/project --trusted-local

The server listens on loopback only. Custom runs fetch public issue text
from GitHub. RepoPilot copies the checkout to a temporary directory and
does not automatically clone, apply or push patches. The copy is **not a
sandbox**. Tests run with your user permissions and may access files or
the network. Only run code you trust.

## Evaluate a public CPython issue

    python3 dashboard.py --stdlib textwrap.shorten

Paste https://github.com/python/cpython/issues/160043 and enter the optional
test `assert shorten('ab', width=4) == 'ab'`. Click **Run repair**.
This example reproduced the exception on Python 3.12.16. The dashboard now includes a hand-written search rule for
single-line placeholder validation. It checks whether the prepared chunks
and indent fit before rejecting the placeholder. This rule was developed
after observing #160043. Treat this issue as a development case, exclude
it from held-out measurements and do not credit the model for that rule.
Multi-line wrapping is outside its scope. The installed version affects reproduction.

Use `python3 dashboard.py --help` to see supported targets. Pick the relevant
function before starting. Both modes fetch public issue text, so GitHub
network access is required. Only the installed standard library module is
copied. No repository is cloned. Diff paths refer to the temporary subject.py.
Review and adapt any changes to the corresponding CPython Lib file.

Leave the assertion blank to extract simple examples or use **Ollama team**
to infer an expectation from prose when no literal example is found.
The generated test uses validated literal arguments. Automatically extracted
expectations require human review even when the candidate passes. Use a
reviewed assertion to verify the intended behavior. Search memory starts
empty per run and additional module checks run before patch publication.
The dashboard records setup failures, reproduction outcomes and candidates
in History. These checks cover selected cases, not the upstream suite.
Only choose functions you trust with external inputs. Workers are not sandboxed.

## Run an issue investigation

From this checkout, use the included three-file sktime snapshot and its regression
tests. Choose a fresh output path for each run.

    python3 repo_agent.py examples/snapshot examples/symptoms.json --trusted-local --offline --out demo-search
    REPOPILOT_MODEL=qwen2.5-coder:7b python3 repo_agent.py examples/snapshot examples/symptoms.json --trusted-local --out demo-agent
    open demo-agent/index.html

The first run requires no network. The second calls your local Ollama server.
If inference fails the agent records the error and switches to search. Look at
`solved_by` before attributing a result to the model. Use separate `--memory`
directories for independent comparisons. To fetch a public issue, replace the
JSON argument with e.g. https://github.com/sktime/sktime/issues/12377. This
still needs a local checkout. No credentials or remote inference are used.

**Run only trusted checkouts and tests.** The required `--trusted-local` flag
allows normal Python test execution with your user privileges. Each run uses a
fresh temporary copy, isolated interpreter mode, a reduced environment and a
process group timeout. This does not block filesystem or network access.
Review the checkout before running. No installation commands, issue-provided
commands or model-provided shell commands are run.

### What happens

1. Copy the checkout without symlinks, hidden files, build directories and
   common virtual environments. Discover standard `unittest` cases from
   `tests/` when present or the project root otherwise. Use a Python environment
   with any required dependencies already installed.
2. Trace the functions and lines each test reaches. Limit edits to lines reached by failing tests and preserve direct isinstance dispatch. Rank functions using failing and passing call coverage, issue vocabulary and explicit calls in the reproducer.
3. Inspect up to five functions and twenty single-line expression sites.
   In non-team mode, Ollama can select an operation derived from the source or abstain. When no such operation is available, it can propose a restricted replacement. The agent restricts names and
   expression syntax and feeds test failures back to the next attempt.
   For standalone returns, the agent can replace a single line with a short
   block of fresh local assignments, conditional returns and a final return.
   The block validator allows restricted arithmetic and selected numeric calls.
   It rejects imports, loops, attribute writes and arbitrary calls. Offline
   search tries comparison changes (including individual comparisons inside compound conditions), sequence guards and a numeric midpoint
   rewrite for overflow. Model and search proposals have separate attribution.
4. Rerun the failing tests first, then the discovered suite. Only emit
   `candidate.patch` if both pass with unchanged test, skip and expected-failure
   inventories. Review it before applying. The agent never commits a target fix.
5. Open `index.html` for the trace or inspect `results.json`. Reports can contain
   issue text, source fragments and tracebacks. Keep them private as appropriate.

The defaults are `--retries 3` model calls, `--budget 12` total attempts and
`--timeout 30` seconds per test process. Ollama has its own 180-second HTTP
timeout. Failed test results are remembered under `~/.repopilot/failed` by
checkout content, issue and interpreter. Choose a fresh `--memory` directory
when dependencies change. Keep output and memory outside the target tree.

The agent needs a reproducible failure from existing or generated tests.
It does not support arbitrary pytest fixtures, multi-file edits or arbitrary
statement rewrites. The bundled sktime example uses locally authored tests, including
3,765 input combinations. It is a development example, not an estimate of
success on new issues. In a separate offline check using the Python 3.12.16
standard-library textwrap module and three local tests for
[CPython #160043](https://github.com/python/cpython/issues/160043), the agent
ranked `_wrap_chunks` second but produced no passing patch.

## Generate regression tests

Use a reviewed, pure function that is safe to call on arbitrary literal inputs.
The argument to `--generate-for` names that function in the checkout. The agent
will write tests only to the temporary copy and export them with the report.

    python3 repo_agent.py examples/snapshot examples/generate.json --trusted-local --offline --generate-for sktime.performance_metrics.detection.utils._closest._find_closest_elements --out generated-demo
    open generated-demo/index.html

A project with no tests is supported. For example, a checkout with
`pricing.py` defining `eligible(age)` can use `--generate-for pricing.eligible`.
Supply an issue body containing one example per line, such as
`eligible(18) should return True`, `eligible(17) -> False` or
`assert eligible(19) == True`. Assertions also support <= and >=.
Use literal arguments and expected values only. Floating point expectations
use relative tolerance 1e-12 with no absolute tolerance. Up to eight examples
can be generated. Use undecorated top-level functions without *args.

Without `--offline`, if there is no explicit example the local model can infer
one assertion from prose. This is labeled an **Ollama hypothesis**. Inspect its
expected value before trusting the diff. The parser verifies the function
name, signature and literals, then generates a unittest from a fixed template.
It never runs the raw issue or model answer as Python. Test calls still run
trusted project code with normal user permissions. Generation stops when no
valid example is available. The agent withholds patches when the new tests
already pass or fail to reach the selected module.

## Compare local models

The CLI defaults to `qwen2.5-coder:3b`. The dashboard and three-mode comparison default to `qwen2.5-coder:7b`. For a short comparison use the same
Python environment and repair budget for both models. The new model is optional.
RepoPilot uses only the local Ollama chat endpoint and disables thinking for
Qwen3.5 here to keep structured responses short.

    ollama pull qwen3.5:9b
    REPOPILOT_MODEL=qwen2.5-coder:7b python3 benchmark.py --team --issue 158753 --retries 2 --out median-7b
    REPOPILOT_MODEL=qwen3.5:9b python3 benchmark.py --team --issue 158753 --retries 2 --out median-9b

Compare each summary's model_trials, origin, model_error, model_calls and
seconds. A search-only success supplies no evidence that one model is better.
This case tests a known bug. Evaluate other cases before generalizing.

## Local team mode

    REPOPILOT_MODEL=qwen2.5-coder:7b python3 benchmark.py --team --issue 158753 --issue 117338 --retries 2 --out team-01
    open team-01/index.html

For a trusted checkout use the same flag on the repository agent.

    REPOPILOT_MODEL=qwen2.5-coder:7b python3 repo_agent.py examples/snapshot examples/symptoms.json --trusted-local --team --retries 2 --out team-demo

The planner selects a likely site and a behavior to preserve. The coder receives
that plan, the allowed syntax and feedback from prior attempts. The reviewer
gets the actual diff, issue, failing tests and relevant function in a separate
request without the coder's rationale. An edit that remains rejected is skipped for the rest
of the run, including identical fallback patches. Only valid, new model
proposals reach review. Approval sends the patch to the deterministic executor,
which runs focused tests, regression tests and any benchmark controls. Search
candidates go through the same execution checks without model review.

Benchmarks and runs using `--generate-for` support testing a reviewer's
regression objection. The reviewer may give a literal assertion for the approved
function. The executor tests it first on the original and then on the candidate
in separate copies. An original pass followed by a candidate failure confirms
the objection. If both pass, the candidate must still pass all normal checks.
A failed original, invalid probe or timeout leaves the rejection in place.
Other objections such as hardcoded answers do not require a probe. Look for
`objection_test` in the attempt or benchmark trial. Probes use the trusted local
test runner and do not require another model call.

When a proposed edit fails local validation, the next coder call can choose
among locally compiled alternatives or abstain. Compilation checks syntax only.
The reviewer and executor still gate selected candidates. The report labels
model-authored edits `ollama`, model-selected alternatives `guided_search` and
automatic fallback edits `search`. The summary includes the failed stage and
error for each model trial. To inspect older runs without rerunning inference:

    python3 benchmark.py --diagnose team-01

Legacy reports may omit the failure stage but retain the rejection message.
The three model roles share one local Ollama model. The executor uses Python.
At two retries each reproducible issue has at most five repair inference calls
(one plan, two drafts and two reviews). Optional prose test generation is a
separate call. Team mode can take longer than single-model mode. See each
issue's workflow in index.html or results.json. Inspect model_error and origin
in summary.json, since search can still pass after an Ollama failure. The same
model can repeat mistakes across roles. Review does not guarantee correctness.

## Quick check with two cases

    REPOPILOT_MODEL=qwen2.5-coder:7b python3 benchmark.py --ollama --issue 158753 --issue 117338 --retries 2 --out quick-01
    open quick-01/index.html

Repeat `--issue` to select cases. Remove `--ollama` to compare offline results.
The tool writes the dashboard and summary after each completed case. Use a new
output directory for each run. The per-case budget defaults to 12 attempts,
including model retries. Look at `origin`, `withheld` and `model_error` in the
summary before crediting the model. A failed additional check rejects that
candidate and lets the agent keep trying within budget. Model retries receive
the failure category without the extra test inputs or expected answers.

## Evaluate 20 CPython issue examples

    python3 benchmark.py --out bench-search
    REPOPILOT_MODEL=qwen2.5-coder:7b python3 benchmark.py --ollama --out bench-qwen
    open bench-qwen/index.html

These commands use local copies of the Python interpreter's statistics,
textwrap, posixpath and colorsys modules under a temporary alias. Use a trusted
CPython installation with readable Python sources. The benchmark never edits
the installed interpreter. Each output directory contains summary.json,
index.html and per-issue reports. Check model_error and origin before
attributing a result to the model. Native Python versions and platforms differ.

The twenty development cases are manually selected and
normalized from issue reports, including historical fixes and a proposed
behavior change (#59250). The test generator receives explicit expectations.
This measures reproduction and repair on module snapshots. It does not measure
prose interpretation, raw GitHub ingestion, or upstream acceptance. Thirteen
examples concern statistics. The inputs are not a representative sample.

Each primary example has an ordinary-input control. A reproduction means the
primary case fails and the control passes. Candidates must pass both, then
pass additional module checks. These checks
were added after reviewing the first run, so this is a development benchmark.
The subprocess timeout is two seconds. Read the
[offline scorecard](../benchmarks/RESULTS.md) for limitations and results.

## Read-only issue localization
A Python issue-localization prototype. Given a checkout and a public GitHub issue URL or local JSON export, RepoPilot indexes functions with the Python AST and retrieves source evidence with file and line citations. Run from this directory with Python 3.10+.

    python repopilot.py examples/snapshot examples/issue.json
    python repopilot.py examples/snapshot https://github.com/sktime/sktime/issues/12377
    python -m unittest -v

The standard-library CLI supports offline retrieval and local language models. The offline lexical baseline scores function names, file paths and docstrings. For model-directed investigation on a Mac with macOS 26+, a compatible Swift toolchain and an available Apple Intelligence on-device model, pass `--model on-device`. The CLI passes issue text and observations to the system model locally. It needs no API key or hosted inference service. If local inference is unavailable, the command exits with an error. Run `REPOPILOT_TEST_ON_DEVICE=1 python3 -m unittest -v test_model_cli` to include the live local smoke test. The loop limits investigations to eight actions and accepts only citations to symbols read in that investigation.

## Recorded example
examples/trace.json contains a real offline run on https://github.com/sktime/sktime/issues/12377 and three files from sktime. The issue explicitly identifies the suspect helper. This is an integration smoke test. It does not estimate performance on unseen issues. The report identifies source for human review. The separate repair lab below generates candidate patches for reviewed fixtures.


## Run the Ollama investigation locally

Start Ollama on your machine, then run these commands from the checkout:

    ollama pull qwen2.5-coder:3b
    python repopilot.py examples/snapshot examples/symptoms.json --model ollama

The first command downloads the weights. The CLI calls the local server at
127.0.0.1:11434 using the installed model. The symptom-only example paraphrases
sktime issue #12377 and omits the suspected function and filename. Inspect the
reported evidence and trace to see whether the model can locate the duplicate
handling problem. The three-file snapshot is a smoke test.

## Reproduce and verify the bundled duplicate-event bug

    python3 repair_demo.py
    python3 repair_demo.py --trace ollama-trace-v2.json

The first command runs Ollama on the symptom-only issue and asks for an
explanation after testing. The second reuses a saved localization without
calling a model. Both require the trace to cite and read the bundled function.

A separate Python process checks the reviewed snapshot digest before executing
the helper and two predefined edits in memory. A brute-force nearest-neighbor
oracle breaks ties by first occurrence. It checks two anchor cases and all
sorted query pairs against sorted reference lists of lengths 1–5 over 0–4.
The verifier emits a unified diff only for a passing edit. Source stays untouched.

The diagnosis field is a deterministic description of the observed comparison.
The optional model_explanation checks nine structured predictions from Ollama
against this fixture. One retry is allowed. Matched predictions are rendered
using a fixed template. Each attempt records predicted values, missing fields and incorrect fields. The repair strategies
are specific to this fixture. The subprocess is for isolation of interpreter
state only. Arbitrary project code and model-generated edits are outside this demo.

### Retry diagnosis independently

    python3 repair_demo.py --trace repair-trace.json --explain

Supply a previous successful repair report or localization trace. RepoPilot
checks the saved read against the snapshot, reruns the verifier, then requests
fresh predictions from Ollama. Without --explain, replay stays offline.
During live localization an empty model search falls back to the issue text.
The affected step records the fallback in the trace.

The diagnosis uses separate requests for the original failure and tie regression.
Retries request only mismatched fields and retain verified values. To compare local models
on the same trace, optionally run:

    ollama pull qwen2.5-coder:7b
    REPOPILOT_MODEL=qwen2.5-coder:7b python3 repair_demo.py --trace repair-trace.json --explain

The default is qwen2.5-coder:3b. All supported models use the local Ollama server.

## Generate candidate repairs with local Ollama

    REPOPILOT_MODEL=qwen2.5-coder:7b python3 repair_lab.py --out run-01
    open run-01/index.html

Choose a fresh output directory for each run. Expand attempts in the offline
HTML report to inspect failing inputs and expected values. results.json records
the model, failures, candidate expressions and any passing diffs. The source
checkout stays untouched.

### How autonomous repair works

Run deterministic search alone to measure what the model adds:

    python3 repair_lab.py --offline --out search-01
    open search-01/index.html

Each bundled task still supplies the function and a verifier. RepoPilot picks
one expression in that function by inspecting the Python AST. It prioritizes
a recorded arithmetic exception line, then guarded comparisons, branch tests,
returned names and divisors. It edits only the selected byte span in memory.
The report records the site, line and allowed variables. Unsupported shapes
stop localization. This is a heuristic for reviewed functions, not automatic
repository-wide repair.

In model mode, up to three local proposals receive the variable list, previous
errors and counterexamples. Rejected and unchanged edits are skipped. When
the model runs out of attempts, deterministic search tries sequence guards,
comparison changes, equal-input shortcuts or zero-divisor guards where
applicable. Each candidate must pass the full bundled verifier to earn a diff.

* [sktime #12377](https://github.com/sktime/sktime/issues/12377) uses the
  pinned nearest-event helper with 3,767 inputs. The bounds guard stays fixed.
* [sktime #12416](https://github.com/sktime/sktime/issues/12416) uses a reduced
  scalar RMSLE example with 136 checks. The reported diff applies to this
  example only. DataFrame behavior and weighting are outside its scope.

* [scikit-learn #26965](https://github.com/scikit-learn/scikit-learn/issues/26965)
  uses a reduced binary F1 calculation with 512 combinations of true positives,
  false positives and false negatives for zero_division=1.
* [CPython #150318](https://github.com/python/cpython/issues/150318) uses a
  reduced two-point exclusive quantile calculation with 950 checks. Equal
  endpoints require exact equality.

Use the report filters to isolate model repairs, guard-search repairs, mutation-search repairs or
unresolved cases. Expand an attempt to inspect its first failure. The four
tasks contain 5,365 checks in total. Only the bundled tasks are supported. The worker restricts edits to a
small Python expression grammar, checks the snapshot digest and runs in a
separate interpreter with a ten-second timeout. This is not an OS sandbox
for untrusted repositories. The unit tests use scripted proposals to exercise
feedback and rejection. Report live model results separately.

Compare each attempt's `origin` and the final `solved_by` field. These four
development fixtures informed the search rules. Passing them measures
regression coverage only. Evaluate on unseen issues before making performance
claims. The lab never applies a diff to an upstream checkout.
