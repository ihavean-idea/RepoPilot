# RepoPilot
A Python issue-localization prototype. Given a checkout and a GitHub issue exported as JSON, RepoPilot indexes functions with the Python AST and retrieves source evidence with file and line citations. Run from this directory with Python 3.10+.

    python repopilot.py examples/snapshot examples/issue.json
    python -m unittest -v

The standard-library CLI has two policies. The offline lexical baseline scores function names, file paths and docstrings. To let an OpenAI chat model select searches and reads based on the observations, set OPENAI_API_KEY in your environment and pass --model MODEL_ID. This option sends issue text and retrieved snippets to OpenAI. It requires a model supporting JSON output. The loop limits investigations to eight actions and accepts only citations to symbols read in that investigation.

## Recorded example
examples/trace.json contains a real offline run on https://github.com/sktime/sktime/issues/12377 and three files from sktime. The issue explicitly identifies the suspect helper. This is an integration smoke test. It does not estimate performance on unseen issues. The report identifies source for human review. Patch generation, sandbox tests and benchmark evaluation are future milestones.
