# Expression search and local Qwen on the 37 QuixBugs misses

The [original QuixBugs comparison](QUIXBUGS.md) stands at 3/40 for both frozen versions. This follow-up reuses the other 37 programs as development data. It evaluates two optional paths independently on the same buggy modules, after v5.2 exhausted its original rules.

Each path starts from the same baseline. The model did not see the expanded rule trials.

| Path after v5.2 | Programs with attempts | Attempts | Edits tested | Additional passes | Passed review |
| --- | ---: | ---: | ---: | ---: | ---: |
| Extra expression rules | 18 | 28 | 28 | 15 | 15 |
| Qwen3.5 9B | 37 | 71 | 35 | 4 | 4 |

[Expanded rule trials](quixbugs-expanded.json) · [Model transcript](quixbugs-9b.json) · [Review results](quixbugs-fallback-review.json) · [Additional checks](review_quixbugs_fallbacks.py)

## Expression rules

The [generator](../web-demo/expanded_expressions.py) uses the original function, expression sites reached by failing tests and the surrounding syntax. It considers recursion boundaries, worklist exhaustion, paired indices, accumulator bounds and other expression changes. It proposes up to eight extra edits in coverage order, skipping repeats of tested expressions. The original verifier checks each candidate, including the test inventory.

The 15 new passing patches matched 19,277 additional inputs. Fourteen had the same executable syntax as the reference. For next permutation, swapping comparison direction gave the same result as swapping operands on all 867 inputs tested. Native Python also reran 12 previously excluded upstream inputs from the newly repaired programs. All passed. These inputs only entered the review.

**Limits on generalization.** The earlier QuixBugs misses informed the new rules. Combined with the original three passes, the resulting 18/40 is a development score. On a [separate replay](cpython-expanded.json) of the 40 unresolved reduced CPython cases, the same generator produced zero proposals. The new search remains opt-in. No change was made to the browser's default eight-attempt budget.

## Local Qwen3.5 9B

Qwen fixed breadth-first search, mergesort, balanced parentheses and k-th element selection. All four patches matched the executable syntax of the reference and passed 9,731 extra inputs in native Python. Three succeeded on the first attempt. Breadth-first search and mergesort also passed with the expanded rules. Only the last two were unique to Qwen.

The model path with the original rules therefore covers 7/40. The union of both experiments and the baseline covers 20/40 development cases. This union is a retrospective count. We did not run a combined pipeline.

Ollama 0.40.26 ran with thinking disabled, temperature 0, seed 42, a 4,096-token context and up to 128 generated tokens per request. Each program had at most two recorded attempts. Of 71 slots, 35 completed an edit check, 17 repeated an edit, 11 were unchanged, four had invalid syntax, two used unlisted calls, one was interrupted and one timed out.

After 25 programs, an interrupted attempt on `reverse_linked_list` was charged against its budget. Candidate execution moved into workers with a 30-second timeout. The second attempt on that program timed out. A later HTTP timeout left no saved response for `shortest_path_length`, so the run resumed from the last complete program (27). The transcript counts saved slots, not every HTTP request. Replay rechecks the saved proposals and preserves the recorded interruption.

## Reproduce

Use the [pinned QuixBugs checkout](QUIXBUGS.md#reproduce) next to the RepoPilot root. Run only trusted fixtures.

```sh
cd web-demo
npm run check:expanded
node quixbugs-9b.cjs ../../QuixBugs --replay ../benchmarks/quixbugs-9b.json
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
