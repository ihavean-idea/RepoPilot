"""Post-search checks for the pinned HumanEvalPack expression patches."""
import hashlib
import itertools as it
import json
from pathlib import Path
import sys

from review_quixbugs import apply


def sequences(alphabet, maximum, minimum=0):
    for size in range(minimum, maximum + 1):
        yield from it.product(alphabet, repeat=size)


def probes(name):
    if name == "separate_paren_groups":
        # Compose balanced groups and vary whitespace independently.
        for groups in sequences(["()", "(())", "(()())", "((()))"], 4, 1):
            for gap in ["", " ", "  "]:
                yield (gap.join(groups),), list(groups)
    elif name == "string_xor":
        for n in range(1, 7):
            for a, b in it.product(range(2**n), repeat=2):
                mask = f"0{n}b"
                yield (format(a, mask), format(b, mask)), format(a ^ b, mask)
    elif name == "longest":
        for values in sequences(["", "a", "b", "bb", "cc"], 5):
            yield (list(values),), max(values, key=len, default=None)
    elif name == "rescale_to_unit":
        for values in sequences([-3.0, 0.0, 1.0, 5.0], 5, 2):
            if len(set(values)) > 1:
                low, high = min(values), max(values)
                yield (list(values),), [(v-low)/(high-low) for v in values]
    elif name == "remove_duplicates":
        for values in sequences([-1, 0, 2], 7):
            yield (list(values),), [v for v in values if values.count(v) == 1]
    elif name == "triangle_area":
        for base, height in it.product(range(1, 41), repeat=2):
            yield (base, height), base * height / 2
    elif name == "correct_bracketing":
        for values in sequences("<>", 10):
            text = reduced = "".join(values)
            while "<>" in reduced:
                reduced = reduced.replace("<>", "")
            yield (text,), not reduced
    elif name == "is_happy":
        for values in sequences("abc", 7):
            triples = zip(values, values[1:], values[2:])
            yield ("".join(values),), len(values) >= 3 and all(len(set(t)) == 3 for t in triples)
    elif name == "sort_array":
        for values in sequences(range(4), 6):
            ordered = sorted(values)
            if values and values[0] % 2 == values[-1] % 2:
                ordered.reverse()
            yield (list(values),), ordered
    elif name == "check_dict_case":
        for n in range(5):
            for keys in it.permutations(["a", "b", "A", "B", "Ab", 7, "3"], n):
                uniform = any(all(isinstance(k, str) and test(k) for k in keys)
                              for test in (str.islower, str.isupper))
                yield (dict.fromkeys(keys, 0),), bool(keys) and uniform
    elif name == "move_one_ball":
        # The task explicitly guarantees distinct elements.
        for n in range(8):
            for values in it.permutations(range(n)):
                rotations = (values[i:] + values[:i] for i in range(n))
                yield (list(values),), n == 0 or tuple(range(n)) in rotations
    elif name == "reverse_delete":
        for values in sequences("abc", 5):
            s = "".join(values)
            for chars in sequences("abc", 2):
                removed = "".join(chars)
                left = s.translate(str.maketrans("", "", removed))
                yield (s, removed), (left, left == "".join(reversed(left)))
    elif name == "solution":
        for values in sequences([-3, -2, 0, 1, 2], 5, 1):
            yield (list(values),), sum(v for v in values[::2] if v & 1)
    else:
        raise ValueError(name)


def compile_function(source, name):
    env = {}
    exec(compile(source, name + ".py", "exec"), env)
    return env[name]


def review(row, task):
    name = row["name"]
    assert name == task["entry_point"]
    patched = apply(task["declaration"] + task["buggy_solution"], row["edit"])
    candidate = compile_function(patched, name)
    reference = compile_function(task["declaration"] + task["canonical_solution"], name)
    failures = shared = 0
    first = None
    for count, (args, expected) in enumerate(probes(name), 1):
        try:
            actual = candidate(*args)
        except Exception as exc:
            actual = type(exc).__name__
        if type(actual) is type(expected) and actual == expected:
            continue
        failures += 1
        upstream = reference(*args)
        shared += int(type(actual) is type(upstream) and actual == upstream)
        if first is None:
            first = dict(args=repr(args), expected=expected, actual=actual, reference=upstream)
    return dict(id=row["id"], name=name, probes=count, mismatches=failures,
                sharedWithReference=shared, first=first)


def main():
    path = Path(__file__).with_name("humanevalpack.json")
    raw = path.read_bytes()
    assert hashlib.sha256(raw).hexdigest() == "258966a62b041a67e8af04b1b1196214cda2712f2a2ed736baa4393d04777128"
    report = json.loads(raw)
    data = Path(sys.argv[1]).read_bytes()
    assert hashlib.sha256(data).hexdigest() == report["config"]["sha256"]
    tasks = {t["task_id"]: t for t in map(json.loads, data.splitlines())}
    rows = [review(row, tasks[row["id"]]) for row in report["results"] if row["status"] == "verified"]
    summary = dict(probes=sum(r["probes"] for r in rows),
                   accepted=[r["id"] for r in rows if not r["mismatches"]], results=rows)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
