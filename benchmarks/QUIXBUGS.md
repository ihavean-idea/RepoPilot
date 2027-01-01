# QuixBugs evaluation of v5.1 and v5.2

**Both versions repaired 3 of 40 programs (7.5%).** Two paired runs produced byte-identical reports. Both versions tried the same 113 edits, in the same order. No multi-statement edit was proposed. This benchmark provides no evidence that the v5.2 additions improved results on these programs.

[Protocol frozen before search](https://github.com/ihavean-idea/RepoPilot/commit/eb593485d9cbdd5bb7a378a40c9d3f777a3dd6f1) · [Raw trials](quixbugs-v52.json) · [Review code](review_quixbugs.py) · [QuixBugs revision](https://github.com/jkoppel/QuixBugs/tree/4257f44b0ff1181dedaedee6a447e133219fcebf)

## What passed

| Program | Repair | Extra inputs | Matched upstream executable syntax |
| --- | --- | ---: | --- |
| First match in a sorted list | Stop binary search at the exclusive upper bound. | 9,009 | Yes |
| Knapsack | Allow an item that exactly fills the remaining capacity. | 6,435 | Yes |
| Quicksort | Keep duplicate pivot values in the left partition. | 9,841 | No |

All three passed the 25,285 additional inputs. The independent checks used linear lookup, enumeration of all subsets, and Python’s built-in sort. They were designed after scoring and did not enter the search. The three patches also passed all 29 of their upstream inputs enabled by default, including a knapsack input excluded from search for cost.

Upstream quicksort places equal elements in the right partition. RepoPilot puts them on the left. Both produced the expected sorted lists in these checks. The raw report compares complete syntax trees, including standalone descriptions and alternative solutions in string literals. The review excludes those module-level strings when comparing executable statements.

## What failed

- Seven programs received no candidate. Another 30 received edits but remained unresolved.
- Of the 37 misses, 23 upstream fixes changed a single expression supported by the verifier. RepoPilot tried the exact expression span in 13 cases and left it untouched in ten. The other 14 upstream changes fell outside that single-expression comparison. Alternative repairs may exist.
- Only two programs reached eight trials. In the sieve example, the upstream fix switches `any` to `all`. RepoPilot edited the condition without trying that substitution. Increasing the budget alone would leave most cases unchanged.
- All three winning edits changed comparison boundaries. Future work should widen the kinds of replacement expressions that search can produce, then test the updated engine on a new dataset.

## Protocol and limits

The [v5.2 engine](https://github.com/ihavean-idea/RepoPilot/commit/0c91ab01d6dfe17a508767b81cf46f0ef0be45ac) predates this evaluation. We used the complete list of 40 Python programs from [QuixBugs](https://github.com/jkoppel/QuixBugs/blob/4257f44b0ff1181dedaedee6a447e133219fcebf/README.md), an external algorithm repair benchmark. The 50 reduced CPython issues used for development were scored separately. QuixBugs is now a known set for future iterations.

The [runner](../web-demo/quixbugs.cjs) verifies the input bytes and the engines before executing code. It adapts the upstream pytest functions to unittest, preserving graph tests, argument data and expected values. Each run gives the offline rules the whole faulty Python module with the same eight-attempt limit. There is no model, network inference or reference-guided proposal. The corrected programs establish the test inventory before search.

| Measure | Each version |
| --- | ---: |
| Programs with a baseline failure or execution limit hit | 40 |
| Included tests | 263 |
| Upstream default skips | 2 |
| Additional inputs over budget on the reference | 13 |
| Programs receiving at least one edit | 33 |
| Edits tested | 113 |
| Edits hitting the execution limit on at least one test | 2 |
| Winning patches | 3 |

The runner limits each test to 25,000 traced lines in the subject and test module. Two default skips and the 13 reference exclusions are recorded by one-based input number in the report. The extra exclusions affected knapsack, Levenshtein distance, longest common subsequence and coin change. The same exclusions apply to both versions. On the buggy modules, 17 inputs hit the line limit across bitcount, binary search and square root. For bitcount and square root the limit was the only failure signal. A limit hit counts as failure and does not prove nontermination.

## Reproduce

Use Node 22.19.0, Pyodide 0.27.7 and Python 3.13.7 for the recorded environment. Run from the RepoPilot root with a clean checkout of the pinned sources. The commands below preserve original line endings. Only run trusted fixtures.

```sh
git -c core.autocrlf=false clone https://github.com/jkoppel/QuixBugs.git ../QuixBugs
git -C ../QuixBugs -c core.autocrlf=false checkout --detach 4257f44b0ff1181dedaedee6a447e133219fcebf
cd web-demo
npm ci
node quixbugs.cjs ../../QuixBugs --validate
node quixbugs.cjs ../../QuixBugs > ../quixbugs-replay.json
cd ..
cmp quixbugs-replay.json benchmarks/quixbugs-v52.json
python3 benchmarks/review_quixbugs.py ../QuixBugs
```

The repository’s seven browser checks also passed. The separate legacy held-out suite retained 5/7 repairs. Those results are outside the QuixBugs denominator.
