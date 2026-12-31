# v5.2 multi-statement repair results

**Eight of 50 reduced CPython cases passed additional checks, up from four with v5.1.** All four new fixes came from structured rules. The other 46 case records were unchanged, including the two previously identified false positives. No model was called.

[Raw run](v5-run-03.json) · [Previous run](V5-RUN-02.md) · [Protocol](V5.md) · [Case sources](V5-SOURCES.md) · [Rule implementation](../web-demo/dist/project.js) · [Review](../web-demo/review-v5.cjs)

| Measure | v5.1 | v5.2 |
| --- | ---: | ---: |
| Cases with an edit | 38 | 38 |
| Edits tested | 101 | 96 |
| Passed supplied tests | 6 | 10 |
| Passed additional checks | 4 | 8 |
| Also matched the reference syntax tree | 4 | 6 |
| Withheld after review | 2 | 2 |

## Four new passing patches

The verifier reconstructs each block from the original source, checks its exact offsets and text, compiles the modified module and reruns the tests. Search still has eight attempts per case. No reference implementation or additional review input enters search.

| Reduced issue | Repair | Extra inputs | Reference syntax tree |
| --- | --- | ---: | --- |
| [Negative parent indices](https://github.com/python/cpython/issues/93156) | Normalize negative indices after validating both bounds and before computing the slice. | 48 | Match |
| [Empty path iterators](https://github.com/python/cpython/issues/114709) | Materialize mapped paths before testing for an empty collection. | 11 | Match |
| [Leading whitespace in an email domain](https://github.com/python/cpython/issues/161966) | Initialize the loop index to −1 so the next position is zero when the loop is empty. | 7 | Different |
| [Missing UTC offset](https://github.com/python/cpython/issues/86165) | Apply the existing missing-attribute fallback to a returned `None`, preserving zero offsets. | 15 | Different |

The [existing review inputs](../web-demo/model-probes.py) distinguish the original buggy implementation from the reference on all four cases. The patches matched the reference on all 81 inputs. For the last two cases this shows agreement only on the tested inputs. The earlier [time parser](https://github.com/python/cpython/issues/130959) and [Windows path matcher](https://github.com/python/cpython/issues/101360) still fail their counterexamples.

This is development on a known set. The first mapped-iterator proposal retained the original guard and disagreed with the reference on `None`. That observation informed the final rule. The numbers measure progress on reduced examples and do not establish performance on unseen repositories. The separate legacy development and held-out checks stayed at 14/17 and 5/7.

## Reproduce

Use Node 22.19.0 and Pyodide 0.27.7 for an exact report comparison. Run from the repository root with trusted fixtures.

```sh
cd web-demo
npm ci
npm run check
npm run heldout
(cd dist && node ../v5.cjs run) > replay.json
cmp replay.json ../benchmarks/v5-run-03.json
node review-v5.cjs 03
```

Two runs produced byte-identical reports. The review checks the report digest, requires all 46 unaffected records to match run 02, and compares the four new edits against the earlier review inputs.

### Historical comparisons

The model and regression replays still use the [archived v5.1 verifier](../web-demo/archive/project-v5.1.js), checked against the original engine digest. The [runner checks](../web-demo/archive/verify-runner.cjs) pin the two runner revisions that changed to load and check archived files. The browser stores v5.2 offline and hybrid results separately. Use the original [v5.1 commit](https://github.com/ihavean-idea/RepoPilot/commit/fbbf0510a2e364164c588f5723d92832d4ee6fef) to regenerate run 02 with the previous browser code.

```sh
node review-v5.cjs 01
node review-v5.cjs 02
npm run check:fallback
npm run check:models
npm run check:regressions
```
