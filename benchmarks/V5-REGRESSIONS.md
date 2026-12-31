# Generating regression tests from nearby inputs

The [generator](../web-demo/generate_regressions.py) found counterexamples for **all six distinct patches withheld in earlier review**. The ten other distinct patches matched the reference on the generated inputs. This was a retrospective check. The known failures informed the mutation strategies, so this result does not estimate accuracy on unseen issues.

[Replay code](../web-demo/replay-regressions.cjs) · [Results by patch](regressions.json) · [Rule review](V5-RUN-02.md) · [Model comparison](V5-MODELS.md)

## What changed in the evaluation

The original rules and local models produced 19 passing patch records on 15 reduced CPython cases. Three edits appeared twice. The replay counts identical replacements at the same location on the same case once in the distinct total. It uses the archived edits without new model calls or changes to search. References supply expected behavior only after the edits are fixed.

| Source | Passing records | Previously withheld | Flagged by reference checks | Additional flags |
| --- | ---: | ---: | ---: | ---: |
| Rules | 6 | 2 | 2 | 0 |
| 3B | 2 | 0 | 0 | 0 |
| 7B | 5 | 3 | 3 | 0 |
| 9B | 6 | 2 | 2 | 0 |
| All records | 19 | 7 | 7 | 0 |
| Distinct edits | 16 | 6 | 6 | 0 |

The generator produced 400 reference checks across the 15 cases, counting each suite once. They exposed the original bug in 13 cases. For #163819 the generated calls missed the shared NaN identity case. For #80259 the original and reference agreed on the generated inputs, but the patch introduced a new error on a distinct string equal to the sentinel. Keep the original tests and independent review.

### Counterexamples

| CPython issue | Input variation | Problem exposed |
| --- | --- | --- |
| #130959 | Leading space in `' 400'` | The parser still accepted a non-digit. |
| #101360 | Match `c:/b.py` against `c:/*.py` | The patch rejected an exact drive match. |
| #120381 | A descriptor with both get and set methods | Two models dropped the check for a setter. |
| #162028 | Invalid escape passed directly to the reader | Only the wrapper corrected the error offset. |
| #80259 | A fresh copy of a string constant | Equality incorrectly substituted for identity. |
| #103925 | Carriage returns without line feeds | The pattern missed this record separator. |

## Reproduce the offline check

From `web-demo`, use Node 22 and Python 3.10+ with the repository dependencies installed. The replay uses the pinned reports and Pyodide 0.27.7. It checks the original passing edits, runs each generated suite on its expectation source, verifies test execution and compares the report with the committed JSON.

```sh
npm ci
npm run check:regressions
node replay-regressions.cjs --print
```

Run `node review-v5.cjs 02` and `npm run check:models` to verify the earlier labels. No Ollama server is needed.

## Generate standalone tests

Run these commands from a directory containing `subject.py`, a trusted reference module and tests that use `import subject` or `import subject as s`. Replace the generator path and function name as appropriate.

```sh
python3 /path/to/RepoPilot/web-demo/generate_regressions.py subject.py test_subject.py \
  --function eligible --reference reference.py --output test_generated.py
python3 -m unittest test_generated
```

With no known-good implementation, replace `--reference reference.py` with `--baseline` and use a new output path. Generate before applying the patch, then rerun the tests after applying it. Treat differences as review prompts. This mode flagged 15 of 16 distinct edits, including nine accepted repairs.

- The generator parses test source without importing it. It recognizes positional calls and callable-form `assertRaises`. Repeat `--function` to approve more top-level functions. Use `--factory` to allow a specific subject helper in arguments.
- It mutates one argument at a time, removes duplicate expressions and original seeds, and limits each suite to 64 candidate calls by default. Set `--limit` from 1 to 256. Unsupported arguments can reduce coverage. An empty suite is inconclusive and the CLI refuses to overwrite an existing file.
- Checks compare return types and representations or exception types and optional position fields. Use deterministic values with stable representations. Review generated inputs for meaningful behavior within the function's contract.
- Only use trusted, pure code. The generator executes the selected module and approved factories in-process. The replay runs reviewed fixtures in Pyodide. Neither provides isolation for untrusted code.

This is an offline tool. It does not change the hosted demo, the benchmark fixtures or the model prompts.
