# v5.1 results on 50 reduced CPython issues

**Four repairs matched the reference syntax trees and passed extra checks**, up from two in the first v5 run. Two more patches passed the original tests but failed the same counterexamples found in run 01.

[Engine commit](https://github.com/ihavean-idea/RepoPilot/commit/fbbf0510a2e364164c588f5723d92832d4ee6fef) · [Raw results](v5-run-02.json) · [Review script](../web-demo/review-v5.cjs) · [First v5 run](V5-RUN-01.md) · [Protocol](V5.md)

| Outcome | v4 | v5 | v5.1 |
| --- | ---: | ---: | ---: |
| Cases with an edit | 3 | 37 | 38 |
| Edits tested | 6 | 100 | 101 |
| Cases passing the frozen tests | 0 | 4 | 6 |
| Counterexamples found after scoring | 0 | 2 | 2 |
| Passed extra checks and matched the reference AST | 0 | 2 | 4 |

## What changed

Python reconstructs each allowed statement edit from the original source and checks its range and text before compilation. The verifier compares IDs of tests that started with the discovered inventory, including duplicates. The [implementation notes](../web-demo/README.md) describe the three templates.

| Issue | Review |
| --- | --- |
| [Email date parsing #95087](https://github.com/python/cpython/issues/95087) | New repair. Rechecked a year token after removing a comma. Passed checks for empty, numeric and nonnumeric tokens with several zones. |
| [Configuration interpolation #130941](https://github.com/python/cpython/issues/130941) | New repair. Skipped missing values inside the loop while retaining later entries. Passed checks for mixed values, substitutions and unknown keys. |
| [Multipart email #159304](https://github.com/python/cpython/issues/159304) and [NaN counts #163819](https://github.com/python/cpython/issues/163819) | Both earlier repairs still passed the additional checks and matched their reference syntax trees. |
| [Time parsing #130959](https://github.com/python/cpython/issues/130959) and [Windows paths #101360](https://github.com/python/cpython/issues/101360) | Withheld after review. The first accepts a leading space. The second rejects a valid path on an explicitly matching drive. |

Review runs separately after scoring. The browser can still label the last two patches as passing on the supplied tests alone. The proposal generator receives no benchmark IDs, review probes or reference fixes.

## Reproduce

Use Node v22.19.0 and Pyodide 0.27.7. From the repository root with the report files in place, run

```sh
cd web-demo
npm ci
npm run check
npm run heldout
(cd dist && node ../v5.cjs run) > replay.json
cmp replay.json ../benchmarks/v5-run-02.json
node review-v5.cjs 01
node review-v5.cjs 02
```

The two v5.1 executions produced byte-identical reports. The locked cases, benchmark runner and eight-attempt limit stayed unchanged. All seven check scripts passed, including new tests for malformed edits, selection boundaries, changed inventories and regressions in passing controls. The previous development and held-out scores remained 14/17 and 5/7. The frozen comparisons used no model.

The results measure progress on a known set of reduced examples from one repository. The new review inputs were written after observing the new patches. A reference match here does not demonstrate successful repair of the full upstream module.
