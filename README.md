# RepoPilot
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

The default is qwen2.5-coder:3b. Both options use the local Ollama server.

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
