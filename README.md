# RepoPilot
A Python issue-localization prototype. Given a checkout and a public GitHub issue URL or local JSON export, RepoPilot indexes functions with the Python AST and retrieves source evidence with file and line citations. Run from this directory with Python 3.10+.

    python repopilot.py examples/snapshot examples/issue.json
    python repopilot.py examples/snapshot https://github.com/sktime/sktime/issues/12377
    python -m unittest -v

The standard-library CLI supports offline retrieval and local language models. The offline lexical baseline scores function names, file paths and docstrings. For model-directed investigation on a Mac with macOS 26+, a compatible Swift toolchain and an available Apple Intelligence on-device model, pass `--model on-device`. The CLI passes issue text and observations to the system model locally. It needs no API key or hosted inference service. If local inference is unavailable, the command exits with an error. Run `REPOPILOT_TEST_ON_DEVICE=1 python3 -m unittest -v test_model_cli` to include the live local smoke test. The loop limits investigations to eight actions and accepts only citations to symbols read in that investigation.

## Recorded example
examples/trace.json contains a real offline run on https://github.com/sktime/sktime/issues/12377 and three files from sktime. The issue explicitly identifies the suspect helper. This is an integration smoke test. It does not estimate performance on unseen issues. The report identifies source for human review. Patch generation, sandbox tests and benchmark evaluation are future milestones.


## Run the Ollama investigation locally

Start Ollama on your machine, then run these commands from the checkout:

    ollama pull qwen2.5-coder:3b
    python repopilot.py examples/snapshot examples/symptoms.json --model ollama

The first command downloads the weights. The CLI calls the local server at
127.0.0.1:11434 using the installed model. The symptom-only example paraphrases
sktime issue #12377 and omits the suspected function and filename. Inspect the
reported evidence and trace to see whether the model can locate the duplicate
handling problem. The three-file snapshot is a smoke test.
