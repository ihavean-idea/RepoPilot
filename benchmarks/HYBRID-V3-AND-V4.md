# Hybrid v3 Live Benchmark & v4 Release Candidate Summary

Recorded on **30 December 2026** on Apple M4 (`darwin 25.6.0 arm64`), Node `v25.9.0`, jsdom `26.1.0`, Pyodide `0.27.7` (Python `3.12.7`), Ollama `0.40.26`, model `qwen3.5:9b` (`d63f830f28d515fefea546f213fca7a75e9dd5176ef51a6deabc952d1c99a911`, `safetensors`, MLX runner, 7.6 GB).

> All results below are strictly separated by build and evaluation set. Deterministic rule wins are **not** credited to the model. Development-suite scores do not measure unseen generalization.

## 1. Frozen v3 Snapshot (`https://repopilot-aii.vercel.app/`)

All 19 deployed files matched the frozen `dist/` snapshot byte for byte.

| Mode | Elapsed | Model calls | Rule fixes | Model fixes | Unresolved | Already passing | Timeouts / Errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Offline rules v2** | `3.47s` | `0` | `10 / 17` (`58.8%`) | `0` | `7` | `3` | `0 / 0` |
| **Hybrid v3 (live `qwen3.5:9b`)** | `865.74s` | `21` | `10 / 17` (`58.8%`) | **`0 / 7`** | `7` | `3` | `0 / 0` |

- **Routing verified:** All 13 previously settled cases (`10` rule fixes + `3` already passing) triggered **0 model calls**.
- **All 21 Ollama calls returned HTTP 200** (`16.1s` – `89.3s` each, eliminating the 3 CPU timeouts from the earlier v2 run).
- **Why Qwen added 0 wins on v3:** `8` repeated edits, `6` empty/unparseable JSON replies, `5` failed Python runs (`IndexError`/`TypeError`/wrong assertion), `1` unchanged expression, and `1` invalid syntax (`raise` in ternary).
- **Root-cause finding:** 5 of the 7 remaining fixtures pointed to wrapper functions instead of the buggy callees (`_joinrealpath`, `_ss`, `TextWrapper._wrap_chunks`). One case (`#158759`) already computed the exact IEEE-754 value (`-8.999999999999999e+307 == -6e307 * 1.5`) but failed a strict decimal literal assertion (`-9e307`, 1 ULP off).

## 2. Separate v4 Release Candidate (`4.0.0-rc.1`)

Changes applied only in a separate `transfer-v4/` copy (frozen v3 snapshot untouched):
- Updated wrapper scopes to point to real callees: `#117338` → `_joinrealpath` (`429–460`), `#158754` → `_ss` (`217–246`), `#139065` → `TextWrapper._wrap_chunks` (`238–339`).
- Added 3 source-pattern-based deterministic rules (no issue IDs or expected answers): exact double-slash root preservation (`_joinrealpath`), exact `Fraction` intermediates on known-mean squared-deviation overflow (`_ss`), exact `Fraction` reciprocals on positive subnormal floats (`harmonic_mean`), plus a trailing-whitespace guard before zero-space `_handle_long_word` calls (`TextWrapper._wrap_chunks`).

| Suite (frozen v4 rules) | Reproduced | Rule fixes | Unresolved | Already passing | Notes |
| --- | ---: | ---: | ---: | ---: | --- |
| **20-case dev suite (offline)** | `17` | **`14 / 17`** (`82.4%`) | `3` | `3` | `3.29s`, `0` model calls; all 4 new wins passed extra regression controls |
| **20-case dev suite (live `qwen3.5:9b`)** | `17` | **`14 / 17`** rule, **`0 / 3`** model | `3` | `3` | `403.66s` (`2.1x` faster than v3's `865.74s`), `9` HTTP 200 calls, `0` timeouts, `0` calls on 17 settled cases |
| **10-case held-out suite (offline)** | `7` | **`5 / 7`** (`71.4%`) | `2` | `3` | `4/5` generalization variants, `1/2` unseen shapes; `H02`/`H10` tested variances exceeding IEEE-754 `float64` max |

- **`#158759` (separate oracle note):** Existing line 862 rule passes the exact IEEE-754 oracle `float(Fraction(-6e307) * 3 / 2)`, kept strictly `unresolved` against decimal `-9e307`.
- **Still unresolved (multi-line changes):** `#160633` and `#87684` (`textwrap.shorten` / `TextWrapper._wrap_chunks` `max_lines` + `placeholder`).
- **Frozen v4 rule SHA-256 hashes:**
  - `hybrid.js`: `f6a7e5a8915aae6f2acb21ce8d6a605cf24401dc1de789d18b5e32c2082233d1`
  - `syntax.js`: `27e4b199dc0ddee92c651709c399f6361fede3511801c5ae7db44f60f9ff6ffa`
  - `routing.js`: `829f710b7dc7b0bed07b4f9bcbadd8d6b3c5d195d45372afd145588d8a2cedd1`
