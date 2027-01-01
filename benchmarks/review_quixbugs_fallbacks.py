"""Review pinned expression patches only after scoring. No model calls."""
import ast
import hashlib
import itertools as it
import json
import math
import sys
from pathlib import Path

from review_quixbugs import REPORT, REPORT_SHA, apply, executable_tree, reviewed_files

REPORTS = {
    "quixbugs-9b.json": "4879567b860f6a3252b7d9abc1530951f69b4b594b2e40d53c7b08f2ba29f02b",
    "quixbugs-expanded.json": "c2c7ab3a7c98678351cd8d0305590b9595dda85531e0abdbfac78e7fa11cb2a2",
}


def load(path, digest):
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != digest:
        raise ValueError("Changed input " + str(path))
    return json.loads(raw)


class Node:
    def __init__(self):
        self.successor = None
        self.successors = []


def probes(name):
    if name == "breadth_first_search":
        for bits in it.product((0, 1), repeat=6):
            nodes = [Node() for _ in range(3)]
            links = list(it.permutations(range(3), 2))
            for take, (a, b) in zip(bits, links):
                if take:
                    nodes[a].successors.append(nodes[b])
            for start, goal in it.product(nodes, repeat=2):
                # Any reachable node in a three-node graph has a path of length <= 2.
                found = (start is goal or goal in start.successors
                         or any(goal in other.successors for other in start.successors))
                yield (start, goal), found
    elif name == "detect_cycle":
        for n in range(1, 16):
            for end in range(-1, n):
                nodes = [Node() for _ in range(n)]
                for a, b in it.pairwise(nodes):
                    a.successor = b
                if end >= 0:
                    nodes[-1].successor = nodes[end]
                yield (nodes[0],), end >= 0
    elif name == "find_in_sorted":
        for size in range(9):
            for values in it.combinations_with_replacement(range(4), size):
                for key in range(-1, 5):
                    indices = {i for i, x in enumerate(values) if x == key}
                    yield (list(values), key), indices or {-1}
    elif name == "gcd":
        for a, b in it.product(range(1, 51), range(51)):
            yield (a, b), math.gcd(a, b)
    elif name in ("levenshtein", "longest_common_subsequence", "lcs_length"):
        words = ["".join(chars) for k in range(5) for chars in it.product("ab", repeat=k)]
        for a, b in it.product(words, repeat=2):
            if name == "levenshtein":
                prev = list(range(len(b) + 1))
                for i, x in enumerate(a, 1):
                    row = [i]
                    for j, y in enumerate(b, 1):
                        row.append(min(prev[j]+1, row[-1]+1, prev[j-1]+(x != y)))
                    prev = row
                yield (a, b), prev[-1]
            elif name == "lcs_length":
                yield (a, b), max(j-i for i in range(len(a)+1)
                                  for j in range(i, len(a)+1) if a[i:j] in b)
            else:
                def subsequences(text):
                    return {"".join(c) for n in range(len(text)+1)
                            for c in it.combinations(text, n)}
                common = subsequences(a) & subsequences(b)
                best = max(map(len, common))
                yield (a, b), {s for s in common if len(s) == best}
    elif name == "lis":
        for n in range(7):
            for seq in it.permutations(range(n)):
                length = max(k for k in range(n+1) for sub in it.combinations(seq, k)
                             if list(sub) == sorted(sub))
                yield (list(seq),), length
    elif name in ("max_sublist_sum", "mergesort"):
        for n in range(7):
            for seq in it.product((-2, 0, 3), repeat=n):
                best = max(sum(seq[i:j]) for i in range(n+1) for j in range(i, n+1))
                yield (list(seq),), best if name == "max_sublist_sum" else sorted(seq)
    elif name == "next_permutation":
        for n in range(2, 7):
            for first, second in it.pairwise(it.permutations(range(n))):
                yield (list(first),), list(second)
    elif name == "possible_change":
        for n in range(5):
            for coins in it.combinations(range(1, 7), n):
                counts = [1] + [0]*15
                for coin in coins:
                    for total in range(coin, len(counts)):
                        counts[total] += counts[total-coin]
                for total, value in enumerate(counts):
                    yield (list(coins), total), value
    elif name == "shortest_path_lengths":
        links = list(it.permutations(range(3), 2))
        for weights in it.product((None, 1, 4), repeat=len(links)):
            edges = {e:w for e, w in zip(links, weights) if w is not None}
            def direct(a, b):
                return 0 if a == b else edges.get((a, b), math.inf)
            lengths = {(a, b): min(direct(a, k)+direct(k, b) for k in range(3))
                       for a, b in it.product(range(3), repeat=2)}
            yield (3, edges), lengths
    elif name == "sieve":
        for n in range(1, 151):
            yield (n,), [v for v in range(2, n+1) if all(v % d for d in range(2, v))]
    elif name == "to_base":
        def encode(n, base):
            head, digit = divmod(n, base)
            return (encode(head, base) if head else "") + "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"[digit]
        for n, base in it.product(range(1, 128), range(2, 37)):
            yield (n, base), encode(n, base)
    elif name == "is_valid_parenthesization":
        for length in range(11):
            for pattern in it.product("()", repeat=length):
                text = remainder = "".join(pattern)
                while "()" in remainder:
                    remainder = remainder.replace("()", "")
                yield (text,), not remainder
    elif name == "kth":
        for length in range(1, 7):
            for values in it.product((-4, 0, 2), repeat=length):
                for index, value in enumerate(sorted(values)):
                    yield (list(values), index), value
    else:
        raise ValueError("No probes for " + name)


def agrees(actual, expected):
    if isinstance(expected, set):
        return any(type(actual) == type(v) and actual == v for v in expected)
    if isinstance(expected, dict):
        return isinstance(actual, dict) and actual == expected
    return type(actual) == type(expected) and actual == expected


def check(files, row, fixture):
    name = row["name"]
    candidate = apply(files[f"python_programs/{name}.py"], row["attempts"][-1]["edit"])
    reference = files[f"correct_python_programs/{name}.py"]
    same = ast.dump(executable_tree(candidate)) == ast.dump(executable_tree(reference))
    namespace = {}
    exec(compile(candidate, name+".py", "exec"), namespace)
    fn = namespace[name]
    count = errors = 0
    example = None
    for args, expected in probes(name):
        count += 1
        try:
            actual = fn(*args)
        except Exception as exc:
            actual = type(exc).__name__
        if not agrees(actual, expected):
            errors += 1
            if example is None:
                example = {"input": repr(args), "actual": repr(actual), "expected": repr(expected)}
    assert count
    # Revisit slow inputs outside Pyodide. Do not include these data in search.
    slow = fixture["referenceLimits"]
    if slow:
        cases = files[f"json_testcases/{name}.json"].splitlines()
        for index in slow:
            args, expected = json.loads(cases[index-1])
            if not agrees(fn(*args), expected):
                errors += 1
                if example is None:
                    example = {"upstreamRow": index}
    return dict(name=name, executableTreeMatch=same, probes=count,
                recoveredRows=len(slow), mismatches=errors, example=example)


def main():
    baseline = load(REPORT, REPORT_SHA)
    files = reviewed_files(Path(sys.argv[1]), baseline)
    pending = [r["name"] for r in baseline["results"] if r["v5.2"]["status"] == "unresolved"]
    fixtures = {r["name"]:r for r in baseline["results"]}
    summary = {}
    for name, digest in REPORTS.items():
        rows = load(REPORT.with_name(name), digest)["results"]
        assert [r["name"] for r in rows] == pending
        attempts = [a for row in rows for a in row["attempts"]]
        winners = [check(files, row, fixtures[row["name"]]) for row in rows if row["status"] == "passed"]
        summary[name] = dict(attempts=len(attempts), tested=sum("edit" in a for a in attempts),
                             casesTried=sum(bool(r["attempts"]) for r in rows),
                             firstTry=sum(r["status"] == "passed" and len(r["attempts"]) == 1 for r in rows),
                             probes=sum(w["probes"] for w in winners),
                             recoveredRows=sum(w["recoveredRows"] for w in winners), winners=winners,
                             accepted=[w["name"] for w in winners if w["mismatches"] == 0])
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
