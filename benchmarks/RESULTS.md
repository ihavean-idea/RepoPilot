# CPython issue examples · offline runs

## Multi-line engine

[Full run on CPython 3.12.16](multiline-3.12.16.json) · Linux · deterministic search

17 of 20 examples reproduced. Two cases produced candidates that passed the
primary and control examples. Additional checks rejected the text wrapping edit.
One candidate passed for [median overflow](https://github.com/python/cpython/issues/158753).
The search rule targets the expression pattern `(x + y) / 2`. It divides the
operands separately if a floating-point sum overflows and retains the original
division otherwise. The edit passed 12 additional module checks. A separate
check compared its result on 153 finite float pairs to the rounded exact
rational midpoint and found no differences.

The midpoint rule was developed after seeing this benchmark. This result
demonstrates a targeted improvement on a known case. It does not estimate
repair accuracy on unseen repositories or measure live Ollama performance.
The extra checks now run before accepting each candidate, so several can be
withheld for the same issue. Seven attempted edits timed out in this run.

## Earlier expression-only engine

Linux, CPython 3.12.16. The agent generated 40 unittest cases from 20 manually
normalized reports and their controls. All controls passed on the baseline.
17 primary examples failed and three already passed. These are behavioral
differences from the selected expectations, not 17 confirmed upstream defects.

**Zero patches passed the additional checks.** Of the 17 reproductions, eight
had no attempted offline edits. Nine had a combined 67 attempts, including
seven timeouts. The sole initial candidate changed a width check from <= to !=.
It passed two examples for #87684 but broke two ordinary wrapping checks,
including wrapping 'abc def' at width five. The agent withheld the patch.

These results cover deterministic search only. The
[JSON summary](cpython-3.12.16.json) includes source digests. Run
`python3 benchmark.py --out bench-search` to regenerate local traces.

| Issue | Example | Outcome | Attempts | Timeouts |
|---|---|---|---:|---:|
| [#161259](https://github.com/python/cpython/issues/161259) | Rescaled proportional inputs | unresolved | 0 | 0 |
| [#162743](https://github.com/python/cpython/issues/162743) | Correlation after adding a timestamp offset | unresolved | 0 | 0 |
| [#158753](https://github.com/python/cpython/issues/158753) | Median at large magnitude | unresolved | 5 | 0 |
| [#158752](https://github.com/python/cpython/issues/158752) | Very small self-correlation | unresolved | 0 | 0 |
| [#158755](https://github.com/python/cpython/issues/158755) | Harmonic mean of identical subnormals | unresolved | 12 | 0 |
| [#158759](https://github.com/python/cpython/issues/158759) | Finite quartiles from opposite extremes | unresolved | 5 | 0 |
| [#158751](https://github.com/python/cpython/issues/158751) | Tiny regression inputs | unresolved | 0 | 0 |
| [#158760](https://github.com/python/cpython/issues/158760) | Covariance overflow | unresolved | 0 | 0 |
| [#158756](https://github.com/python/cpython/issues/158756) | Finite mean after an overflowing sum | unresolved | 0 | 0 |
| [#158754](https://github.com/python/cpython/issues/158754) | Standard deviation with known mean | unresolved | 5 | 0 |
| [#69364](https://github.com/python/cpython/issues/69364) | Large equal values in mean | generated checks already pass | 0 | 0 |
| [#71100](https://github.com/python/cpython/issues/71100) | Boolean sample average | generated checks already pass | 0 | 0 |
| [#163030](https://github.com/python/cpython/issues/163030) | Upper bound for near-collinear inputs | unresolved | 0 | 0 |
| [#160633](https://github.com/python/cpython/issues/160633) | Retain a prefix when shortening a long word | unresolved | 10 | 0 |
| [#139065](https://github.com/python/cpython/issues/139065) | Avoid trailing blanks before a long word | unresolved | 10 | 4 |
| [#87684](https://github.com/python/cpython/issues/87684) | Truncate at a word boundary | withheld after additional checks | 10 | 3 |
| [#59250](https://github.com/python/cpython/issues/59250) | Proposed dedent behavior for blank CRLF lines | unresolved | 5 | 0 |
| [#117201](https://github.com/python/cpython/issues/117201) | Common prefix with two leading slashes | unresolved | 5 | 0 |
| [#117338](https://github.com/python/cpython/issues/117338) | Real path with two leading slashes | unresolved | 0 | 0 |
| [#106498](https://github.com/python/cpython/issues/106498) | HLS conversion near white | generated checks already pass | 0 | 0 |
