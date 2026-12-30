# v4 rules on the frozen v5 cases

**0 of 50 repairs passed.** Search proposed six edits across three cases. The remaining 47 cases received no candidate. This run used offline rules only, with zero model calls.

[Case freeze](https://github.com/ihavean-idea/RepoPilot/commit/b59bf47af8ba30743681e3f21eced7fdb1ec07e8) · [Protocol and replay](V5.md) · [Issues and upstream fixes](V5-SOURCES.md) · [Raw run](v5-v4-baseline.json)

## What was measured

All 50 reduced CPython examples reproduced the designated failure with 128 passing control methods. All 178 test methods passed on the reference modules. We ran the unchanged web rules twice under Node v22.19.0 and Pyodide 0.27.7. Both JSON reports were byte-identical. The report records the SHA-256 hashes of the dataset and engine files.

| Stage | Cases |
| --- | ---: |
| Failed before repair and passed on the reference | 50/50 |
| Received at least one proposal | 3/50 |
| Passed all checks after a proposal | 0/50 |

The earlier 14/17 development result and 5/7 held-out result use different fixtures. This benchmark measures transfer to small, manually reduced examples from a single project. It does not measure a release-to-release regression, model performance or success on full repositories.

## Why the six edits failed

Every proposal changed a comparison boundary. Five increased the number of failing tests. One kept the original failure count.

| Issue | Attempts | Observed behavior |
| --- | ---: | --- |
| [#130285](https://github.com/python/cpython/issues/130285) | 1 | Changing the check on the total cannot prevent an earlier pop from an empty list. |
| [#149221](https://github.com/python/cpython/issues/149221) | 1 | Changing the stopping condition leaves the earlier logarithm of zero and breaks a control. |
| [#145546](https://github.com/python/cpython/issues/145546) | 4 | Changing comparisons in the merge loop misses duplicate items added after the loop. Each edit fails three tests. |

## What to change first

Start by increasing the number of meaningful proposals. Record cases with zero proposals separately from rejected edits. Use the traceback and executed lines to prioritize the operation that failed. Test changes on a separate development set.

A [static comparison](v5_reference_shapes.py) of the buggy and reference syntax trees found **23** single-expression differences and **one** pair at statement positions recognized by the web verifier. **26** references changed other nodes, more expressions, or statement structure. This describes the supplied reference edits only. It is neither a bound on achievable repairs nor a test of whether the verifier accepts a given patch.

To reproduce this diagnostic from the repo root, run `python3 benchmarks/v5_reference_shapes.py` (verified with Python 3.13.7). It reads the frozen references after scoring. Keep it separate from candidate generation.

To compare a fresh run with the archived report after following the [replay steps](V5.md), run `cmp ../replay.json ../../benchmarks/v5-v4-baseline.json` from `web-demo/dist` using the recorded runtime versions. Different Node versions will change the report metadata.
