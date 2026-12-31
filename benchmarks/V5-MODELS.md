# Local model comparison on the frozen v5.1 cases

**Qwen3.5 9B** added the most repairs that survived review in this run. This is an offline benchmark of the Node runner. The hosted browser app and its default models have not changed.

[Rule baseline](V5-RUN-02.md) · [Case sources](V5-SOURCES.md) · [Live runner](../web-demo/compare-local.cjs) · [Review inputs](../web-demo/model-probes.py) · [Detailed results](model-review.json)

## Results

The same 50 reduced CPython examples went through rules first. Six passed, including two later rejected in review. Each model independently received the remaining 44 cases. On [#134151](https://github.com/python/cpython/issues/134151) no eligible expression was reached, so 43 cases produced model calls. Each model had at most two attempts per case. Counts across models overlap and should not be added.

| Local model and transcript | Calls | Ollama time | Extra passes | Reviewed | Rules + model reviewed |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Qwen2.5-Coder 3B](compare-3b.json) | 86 | 180.9 s* | 2 | 2 | 6/50 |
| [Qwen2.5-Coder 7B](compare-7b.json) | 82 | 448.0 s | 5 | 2 | 6/50 |
| [Qwen3.5 9B](compare-9b.json) | 81 | 552.7 s | 6 | 4 | 8/50 |

\* The initial 3B run stopped on a token repetition error and was discarded. The full restart counts one failed call toward the attempt limit. The server returned no duration for it. The 3B time includes the other 85 calls only. The [first runner](https://github.com/ihavean-idea/RepoPilot/commit/05f300c4bd79b68a9e52b8d34b318fcc3aa9b09c) was used for 7B and 9B. The only change for 3B was recording that error instead of aborting.

“Extra passes” counts model patches passing the supplied tests. “Reviewed” counts only those extra passes matching the reference behavior on every additional input. The combined count includes the four reviewed rule repairs. Duration sums the server-reported times for all model calls, including retries. It excludes Python execution, review and time spent waiting between requests.

## What the checks caught

- Both larger models dropped a descriptor check in [#120381](https://github.com/python/cpython/issues/120381). The frozen tests passed, but the new version misclassified an object implementing both `__get__` and `__set__`.
- The 7B patch for [#162028](https://github.com/python/cpython/issues/162028) corrected the reported offset in a caller while leaving the lower-level decoder wrong. Its [#80259](https://github.com/python/cpython/issues/80259) patch confused a string equal to a sentinel with the sentinel itself.
- The 9B patch for [#103925](https://github.com/python/cpython/issues/103925) missed CSV rows ending in a single carriage return. Its [#105497](https://github.com/python/cpython/issues/105497) flag repair matched all 65,536 pairs of eight-bit inputs.

### Cases passing additional review

| Reduced issue | 3B | 7B | 9B |
| --- | --- | --- | --- |
| [Scoped IPv6 copy #110196](https://github.com/python/cpython/issues/110196) | — | — | Pass |
| [Complex modulo dispatch #102840](https://github.com/python/cpython/issues/102840) | — | — | Pass |
| [Single-dot filename #110488](https://github.com/python/cpython/issues/110488) | — | Pass | Pass |
| [Flag inversion #105497](https://github.com/python/cpython/issues/105497) | Pass | — | Pass |
| [Empty query handling #116764](https://github.com/python/cpython/issues/116764) | Pass | Pass | — |

Across the three models there are five distinct additional reviewed repairs. A union of results is not a measured routing strategy.

The separate review suite distinguishes each of the 44 buggy reductions from its reference. It checks value and type or exception class. We added direct decoder and sentinel-identity checks after inspecting 7B proposals and apply them to every model. The counts before and after those follow-ups are distinguished in the detailed results by initial input count, total probes and the first mismatch index. These checks were developed during evaluation and are not a blind test. The reference programs never enter model prompts or search. Success on a reduction does not establish correctness in a full upstream repository.

## Response handling

The model sees an expression-only example, a list of eligible sites executed by failing tests, the buggy module, the issue summary and failure evidence. On retry it also gets the previous proposal and verifier feedback. Loop conditions are excluded. The runner keeps the original reply and the expression it actually tested. It can strip a code fence or a matching return, conditional or assignment wrapper. If a wrapper conflicts with the model's site, it can move only to a unique matching site. Unresolved ambiguity is left to the expression verifier. Multiline responses and unlisted site IDs are rejected. An edit must preserve the test inventory and pass the AST and runtime checks.

| Model | Replies normalized | Format rejections | Syntax rejections | Reached tests |
| --- | ---: | ---: | ---: | ---: |
| 3B | 5 | 0 | 7 | 34 |
| 7B | 2 | 6 | 2 | 43 |
| 9B | 1 | 3 | 4 | 36 |

Two reviewed repairs used normalization. The 7B query fix included an assignment and the 9B modulo fix included a return statement. The format column covers invalid JSON, multiline expressions and unlisted sites. The syntax column counts the expression parser's initial rejections. Other failures include unchanged or repeated edits, restricted operations and verifier rejections.

Under the new prompt and live formatting checks, 3B syntax rejections fell from 56 of 85 calls to 7 of 86 attempts. The 3B generation error is separate from syntax rejections.

The earlier [3B experiment](V5-LOCAL.md) used a different prompt and only normalized responses after scoring. Its results are separate. A single run per model is insufficient to isolate model size, runtime backend, prompt effects or sample variance.

## Reproduce

Use Node 22.19.0, Pyodide 0.27.7 and Ollama 0.40.26. Seed 42, temperature 0, a 4,096-token context and a 128-token response cap were shared. Thinking was disabled for Qwen3.5. The raw reports pin model digests. Each fresh run checkpoints completed cases and can resume with the same command when configuration and code match.

From `web-demo`, install dependencies and verify the archived runs without contacting Ollama.

```sh
npm ci
npm run check:models
node review-models.cjs > review-fresh.json
cmp review-fresh.json ../benchmarks/model-review.json
```

For new runs, start Ollama locally with the three model tags installed. Use separate output paths to preserve the archived reports.

```sh
npm run compare:model -- 7b fresh-7b.json
npm run compare:model -- 9b fresh-9b.json
npm run compare:model -- 3b fresh-3b.json
```

Only run reviewed fixtures. Model proposals execute under the local Pyodide verifier, which is not a security sandbox. The review command verifies hash-pinned historical reports. A fresh run may produce different proposals that need separate review.
