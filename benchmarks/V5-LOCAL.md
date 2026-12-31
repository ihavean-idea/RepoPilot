# Local model fallback on the v5.1 benchmark

**Qwen2.5-Coder 3B added one verified repair** after the offline rules. A separate replay recovered a second valid patch by parsing a response that the live verifier had rejected. We count only the first as a live win.

[Rules baseline](V5-RUN-02.md) · [Live calls](v5-local-01.json) · [Offline replay](v5-normalized-01.json) · [Infill comparison](v5-infill-01.json) · [Review code](../web-demo/review-local.cjs)

## Accounting

The frozen suite contains 50 hand-reduced CPython issues. The rules passed six cases. Four held up in review and two failed extra tests. Both model experiments excluded all six, so the known false positives did not receive a second chance. On [#134151](https://github.com/python/cpython/issues/134151) the failing path reached no eligible editable expression. That case stays unresolved in both totals.

| Experiment | Cases sent to Ollama | Calls | Summed Ollama duration | Additional frozen passes |
| --- | ---: | ---: | ---: | ---: |
| Structured JSON, model chooses site | 43 | 85 | 197.7 s | 1 |
| Fill a preselected expression | 43 | 86 | 92.2 s | 0 |
| Offline wrapper replay | 0 | 0 | — | 1 |

The two live experiments ran on the same unresolved set. Their totals are separate. Summed durations use the server's per-response times rounded to milliseconds and exclude Python checks. These measurements are from one machine and one run of each strategy.

## Review

- **[Flag inversion #105497](https://github.com/python/cpython/issues/105497).** The first JSON attempt passed. The proposed `singles_mask ^ (value & singles_mask)` differs syntactically from the reference `singles_mask & ~value`. It toggles only bits present in the mask. All 65,536 pairs of eight-bit masks and values matched the reduced reference. The JSON run therefore gives 7/50 frozen passes and 5/50 reviewed passes including the four rules.
- **[Descriptor classification #120381](https://github.com/python/cpython/issues/120381).** The second response contained a complete return statement. In replay, removing the wrapper and choosing the unique matching return site yielded the reference AST and passed all eight combinations of get, set and delete methods. This was a post hoc recovery. Live retry behavior with normalization could differ.
- **Shorter infill prompts.** They reduced syntax failures to 5/86, but 50 proposals repeated the existing expression and none passed. The shorter prompt and external choice of site changed together, so the results cannot isolate their individual effects.

## Why results were limited

In the structured run, 56/85 replies failed expression syntax checks. Ten repeated an earlier edit. Only fifteen reached a test result, including the passing edit. No second live JSON attempt passed. The offline adapter handled 33 proposals across 19 cases by removing statement wrappers and resolving a site only when the supplied site matched or the target was unique. It never requested new tokens. The verifier tested the extracted expressions against the original modules.

## Protocol

Both live runs used local Ollama 0.40.26, Qwen2.5-Coder 3B, seed 42, temperature 0, a 4,096-token context and a 128-token output cap. Each eligible case had up to two attempts. Prompts included the issue, buggy source and failure evidence. The second attempt included the prior proposal and diagnostic feedback. The model did not receive reference implementations. The infill variant chose the highest-ranked reached site, then the next one if available, and passed the surrounding prefix and suffix to Ollama. The JSON variant chose from the list of reached sites. Both excluded while conditions.

These are local benchmark runners, separate from the browser's Qwen 9B mode. The 50 examples have already been used for development. The results do not establish success on full repositories or unfamiliar projects.

## Reproduction

From `web-demo` on Node 22.19.0, install with `npm ci`. Run the checks without model calls.

```sh
npm run check:fallback
node v5-replay.cjs > replay-local.json
cmp replay-local.json ../benchmarks/v5-normalized-01.json
node review-local.cjs
```

For fresh inference, start Ollama locally with the recorded model installed. Use the two commands below. The reports record the model digest and runtime versions. Use a fresh filename when changing the environment. Each command checkpoints completed cases and resumes matching output. Keep archived results unchanged.

```sh
node v5-local.cjs local-fresh.json
node v5-infill.cjs infill-fresh.json
```

Only run reviewed inputs. The verifier restricts edits and checks test inventories, but Pyodide in Node is not a security sandbox. Review the archived proposals before replaying them. The review script pins the reports and checks known passing patches. Fresh model runs may produce different patches and require a new review.
