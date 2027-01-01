# Do the extra rules transfer to HumanEvalPack?

**Keep the extra rules opt-in.** On 164 Python tasks, the frozen v5.2 rules produced 13 patches that passed the full suite. Twelve also passed independent checks. The expanded rules tried four more edits across three tasks and added no repairs. We did not run a model here.

[Search and verification results](humanevalpack.json) · [Independent review](humanevalpack-review.json) · [Runner](../web-demo/humanevalpack.cjs) · [Probes](review_humanevalpack.py)

## What counted

We used the Python split of [HumanEvalPack from OctoPack](https://github.com/bigcode-project/octopack/blob/e17a8f6470264286bc6a52eb8263582083bf3bf6/evaluation/create/humaneval-x/data/python/data/humanevalpack.jsonl). The [engine and extra rules](https://github.com/ihavean-idea/RepoPilot/tree/c0fb4acf832e41f284cd1cfe92805e665aec043f/web-demo) were fixed before this evaluation. Both runs produced byte-identical result files.

Each input uses the declaration and buggy implementation. The runner wraps the public examples as one unittest per task and stops at the first patch that passes. It verifies the reference on the examples before search. Neither the reference source nor the full tests enter the repair call. Only after search ends does the runner check the reference, original and selected patch on the full suite. Full tests can overlap examples. Failed verification never triggers another attempt.

| Outcome | Tasks |
| --- | ---: |
| Passed full suite and independent probes | 12 |
| Passed full suite but failed independent probes | 1 |
| Passed examples but failed full suite | 3 |
| Failed examples with no passing patch | 122 |
| Original passed examples but failed full suite | 14 |
| No examples supplied | 6 |
| Reference failed to run on malformed examples | 1 |
| Reference exceeded full-suite line cap | 3 |
| Original exceeded full-suite line cap | 2 |
| **Total** | **164** |

Of 152 tasks with usable examples, a working reference and a confirmed full-suite failure, 138 exposed the bug in the examples. Of those, 16 yielded a patch, 13 passed the full suite and 12 survived review. One more proposal on `fizz_buzz` passed examples but the reference exceeded the full-suite limit. We excluded it from the 16. The four extra edits targeted `unique_digits`, `is_sorted` and `can_arrange`.

## What the tests missed

The full suite rejected example-only fixes for `triples_sum_to_zero`, `valid_date` and `order_by_points`. We then ran 43,049 generated inputs against the 13 remaining patches, separately from search. The probes use the task specifications, including the distinct-element guarantee for `move_one_ball`.

For `check_dict_case`, both the selected patch and the upstream reference return true for `{"a": 0, "b": 0, "A": 0}`. Both stop after two matching keys. The specification requires checking every key. All 100 mismatches on this task also occurred in the reference. We count this patch as a full-suite pass and exclude it from the 12 reviewed successes. Passing a finite set of probes does not prove correctness.

## Reproduce

Use Node 22, Pyodide 0.27.7 and Python 3.10 or newer. Run from the project root with a trusted OctoPack checkout alongside it, pinned to `e17a8f6470264286bc6a52eb8263582083bf3bf6`. The runner checks the dataset SHA-256 before executing any examples. Workers bound elapsed time but do not sandbox arbitrary code.

```sh
data="../octopack/evaluation/create/humaneval-x/data/python/data/humanevalpack.jsonl"
npm ci --prefix web-demo
node web-demo/humanevalpack.cjs "$data" > pack-replay.json
cmp pack-replay.json benchmarks/humanevalpack.json
python3 -B benchmarks/review_humanevalpack.py "$data" > pack-review.json
cmp pack-review.json benchmarks/humanevalpack-review.json
```

The harness resets the random seed to 42 per check, limits each check to 100,000 subject line events, and stops the worker after 30 seconds per task. No task hit the worker deadline. The invalid example file was Python/119. Reference runs hit the line cap on Python/36, Python/75 and Python/147, and the original programs hit it on Python/10 and Python/156. No expensive cases were replaced or counted as wins.
