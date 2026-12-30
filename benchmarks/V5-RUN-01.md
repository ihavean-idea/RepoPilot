# First v5 evaluation · 50 reduced CPython issues

The v5 web engine proposed edits for **37/50** cases, compared with **3/50** for v4. Four patches passed the frozen tests. Two also matched the reference syntax trees and passed additional checks. The other two have concrete counterexamples.

[Engine commit](https://github.com/ihavean-idea/RepoPilot/commit/4f330c45c4a313f29048d35a2dc78554817dd547) · [Raw results](v5-run-01.json) · [v4 baseline](V5-BASELINE.md) · [Fixture sources](V5-SOURCES.md)

| Measure | v4 rules | v5 rules |
| --- | ---: | ---: |
| Failures reproduced | 50 | 50 |
| Cases with a candidate | 3 | 37 |
| Edits tested | 6 | 100 |
| Passed the frozen tests | 0 | 4 |
| Passed review and matched the reduced reference AST | 0 | 2 |
| No proposal | 47 | 13 |

Both runs used the same [locked fixtures](../web-demo/v5-cases.json.sha256), eight-attempt cap, runner and runtime versions, with no model calls. Two v5 executions produced byte-identical reports. More cases received proposals, at a cost of 94 additional test runs. This comparison measures the combined change to localization and proposal generation. It does not isolate the effect of ranking.

## Review of every passing edit

| Issue | Change | Independent checks after scoring |
| --- | --- | --- |
| [#159304](https://github.com/python/cpython/issues/159304) | Checks the nested email part's multipart status. | Matched the reference AST. Correctly handled an empty group, an attachment and a malformed nested part. |
| [#163819](https://github.com/python/cpython/issues/163819) | Checks object identity before value equality. | Matched the reference AST. Distinguished separate NaN objects and preserved equality for lists and numeric values. |
| [#130959](https://github.com/python/cpython/issues/130959) | Moved a slice boundary back one position. | Rejected during review. Still accepts a leading space in `' 400'`. |
| [#101360](https://github.com/python/cpython/issues/101360) | Reversed a drive comparison. | Rejected during review. A path on drive C no longer matches an explicit drive C pattern. |

The extra checks were written after inspecting the proposals. They never run during search and do not affect the frozen score. The browser still reports any patch that passes the supplied tests as passing. It cannot automatically guarantee behavior on other inputs.

## Interpretation

The engine uses per-test coverage and uncaught exception locations to rank expression sites. General AST transformations fill the remaining slots after specialized rules. See [implementation notes](../web-demo/README.md). The earlier suites retained 14/17 development repairs and 5/7 held-out repairs. All seven web check scripts passed.

These are small manually reduced modules from a single project. We had seen the v4 results and examples before developing v5. The dataset is fixed for comparisons, not a blind estimate of performance on a new project. No full upstream repair, live model win or production deployment is claimed.

## Reproduce

From the repository root at this report's commit, using Node v22.19.0, run

```sh
cd web-demo
npm ci
npm run check
npm run heldout
(cd dist && node ../v5.cjs run) > replay.json
cmp replay.json ../benchmarks/v5-run-01.json
node review-v5.cjs
```

The final command verifies the archived report hash and uses the same Pyodide version to check each accepted edit against additional inputs and compare its parsed AST with the reduced reference. It executes Python. Use the reviewed files only.
