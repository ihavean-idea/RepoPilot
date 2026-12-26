# CPython comparison · 20 issue examples

[Recorded search run](comparison-search-3.12.16.json) · [Case definitions](../comparison_cases.py)

## Three modes on macOS · Python 3.13.7

[Aggregate audit](comparison-macos-3.13.7.json) · [Runner revision](https://github.com/ihavean-idea/RepoPilot/commit/79d985e721142c8320d1b4a7a4043341eca4fa2b)

The three modes ran the same 20 examples with matching module hashes.
Thirteen reproduced and seven already passed. Qwen2.5-Coder 7B ran locally
through Ollama. All 52 requests returned without reported model errors.

| Mode | Reproduced | Repairs | Model calls | Model proposals reaching execution | Total case time |
| --- | ---: | ---: | ---: | ---: | ---: |
| Search | 13/20 | 0/13 | 0 | — | 12.258 s |
| AI only | 13/20 | 0/13 | 26 | 0/26 | 672.983 s |
| Hybrid | 13/20 | 0/13 | 26 | 0/26 | 673.466 s |

Validation rejected every model proposal. Thirty used unsupported calls,
12 fell outside the expression grammar, four had Python syntax errors, four
referenced unavailable names and two used unsupported tuples. All 26 retries
targeted the same edit site as their preceding proposal. The summary does
not establish whether their exact expressions were identical.

Search made no attempts for seven of the 13 failures. Both search and hybrid
recorded three timeouts on #70402. The data supports measuring how often
proposals reach execution before drawing conclusions about model correctness.
A useful next experiment would constrain proposals to supported operations
and change sites on invalid retries, keeping the validation rules fixed.

To check a complete local report, run from the repository root:

    python3 audit_comparison.py comparison-01/comparison.json

The audit checks the issue inventory, recomputes totals and compares source
hashes and reproduced sets. Only aggregate data is published for the Mac run.

## Separate search baseline on Linux

On Linux with Python 3.12.16 the search engine reproduced 14 expectations.
Six already passed. None of the 14 produced a passing candidate. For eight
failures the engine had no eligible edit. It tried 40 edits across the other
six failures and three attempts timed out. No setup failures occurred.

| Mode | Completed | Reproduced | Passing repairs | Model calls | Total case time |
| --- | ---: | ---: | ---: | ---: | ---: |
| Search | 20 | 14 | 0/14 | 0 | 12.949 s |

Use the macOS table above for within-machine comparisons.
The model setting in the search JSON is configuration only. Search never calls it.

## What this measures

Each case is a manually normalized expectation inspired by a different CPython
issue outside the earlier 20-case suite. Open the issue URL in each JSON row to
read the discussion. Some expectations reflect historical behavior, proposals
or disputed semantics. For #111836 the reduced example checks the drive split
underlying the join behavior. For #74865 the test specifies a break at an em
dash. The set contains 12 URL joining cases, four Windows path cases, three
text wrapping cases and one shell tokenization case. Some cases share a failure
mechanism. Treat this as a small development comparison. Prior exposure in
model training is unknown. No claim of independent unseen bugs or upstream
acceptance is implied.

Each mode copies the installed module as subject.py, generates the same primary
test and ordinary control, and starts with empty repair memory. An already
passing example receives no credit. A reproduced case must fail the primary
test, pass the control and meet discovery checks. Success requires both tests
and additional module checks. Additional checks are withheld from the initial
prompt. Failure feedback can influence the next attempt. The full upstream
suite is outside this experiment.

- Search uses only the existing deterministic edit generator.
- AI only uses up to two local coder proposals with validation and execution.
  It cannot use a search fallback.
- Hybrid uses the same coder policy followed by search if needed. No planner
  or reviewer is enabled in these modes. Each mode has a ceiling of 12 total
  attempts, including rejected or skipped edits. The two model modes make
  independent requests, so outputs may differ.

Case time includes setup, local inference, test workers and report generation.
Calls count attempted model requests including errors. Inspect model errors
and the origin field before attributing successes. A hybrid fallback after a
model error still counts as search. The displayed pass rate uses reproduced
cases only. Compare all modes on the same computer and Python installation.

## Reproduce or resume

From the repository root run the following with a local model installed.

    REPOPILOT_MODEL=qwen2.5-coder:7b python3 -u compare.py --out comparison-01

Run the same command again after an interruption. Completed case directories
are reused, including recorded failures. Use a new output folder for a retry
from scratch. Source hashes, interpreter version, operating system, benchmark
code and local model digest guard against mixing configurations. Run one
process per output directory. No issue text is downloaded at evaluation time.

Use `--mode search`, `--mode ai` or `--mode hybrid` for a single mode.
Open index.html for the overview and per-case links. comparison.json contains
aggregate metrics and per-issue rows. Each mode also writes summary.json.
