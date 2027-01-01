# Expression search and local Qwen on the 37 QuixBugs misses

The [original QuixBugs comparison](QUIXBUGS.md) stands at 3/40 for both frozen versions. This follow-up reuses the other 37 programs as development data. It evaluates two optional paths independently on the same buggy modules, after v5.2 exhausted its original rules.

The table covers the completed deterministic search. The 9B run is separate and still pending.

| Path after v5.2 | Programs with attempts | Attempts | Edits tested | Additional passes | Passed review |
| --- | ---: | ---: | ---: | ---: | ---: |
| Extra expression rules | 18 | 28 | 28 | 15 | 15 |


[Expanded rule trials](quixbugs-expanded.json) · [Additional checks](review_quixbugs_fallbacks.py)

## Expression rules

The [generator](../web-demo/expanded_expressions.py) uses the original function, expression sites reached by failing tests and the surrounding syntax. It considers recursion boundaries, worklist exhaustion, paired indices, accumulator bounds and other expression changes. It proposes up to eight extra edits in coverage order, skipping repeats of tested expressions. The original verifier checks each candidate, including the test inventory.

The 15 new passing patches matched 19,277 additional inputs. Fourteen had the same executable syntax as the reference. For next permutation, swapping comparison direction gave the same result as swapping operands on all 867 inputs tested. Native Python also reran 12 previously excluded upstream inputs from the newly repaired programs. All passed. These inputs only entered the review.

**Limits on generalization.** The earlier QuixBugs misses informed the new rules. Combined with the original three passes, the resulting 18/40 is a development score. On a [separate replay](cpython-expanded.json) of the 40 unresolved reduced CPython cases, the same generator produced zero proposals. The new search remains opt-in. No change was made to the browser's default eight-attempt budget.

## Reproduce

Use the [pinned QuixBugs checkout](QUIXBUGS.md#reproduce) next to the RepoPilot root. Run only trusted fixtures.

```sh
cd web-demo
npm run check:expanded
node quixbugs-expanded.cjs ../../QuixBugs > ../expanded-replay.json
cmp ../expanded-replay.json ../benchmarks/quixbugs-expanded.json
node quixbugs-expanded.cjs --cpython > ../cpython-replay.json
cmp ../cpython-replay.json ../benchmarks/cpython-expanded.json
cd ..
python3 benchmarks/review_quixbugs_fallbacks.py ../QuixBugs
```

The [local model runner](../web-demo/quixbugs-9b.cjs) can independently evaluate the original 37 misses with Qwen3.5 9B through Ollama. It saves each completed program to disk. Repeating the command resumes a compatible partial run.

```sh
cd web-demo
node quixbugs-9b.cjs ../../QuixBugs --live ../new-quixbugs-9b.json
```
