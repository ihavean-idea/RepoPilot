"""Small, independently checked reproductions of two numerical bugs."""
from itertools import product
from math import pi, isclose

F1 = """def score(tp, fp, fn):
    if tp == 0 and fp > 0 and fn > 0:
        return 1.0
    denominator = tp + tp + fp + fn
    return (tp + tp) / denominator if denominator else 1.0
"""
QUANTILE = """def cut(left, right, n, i):
    delta = 3 * i - n
    weighted = (left * (n - delta) + right * delta) / n
    return weighted
"""
SOURCES = {"26965": F1, "150318": QUANTILE}
REPOS = {"26965": "scikit-learn/scikit-learn", "150318": "python/cpython"}


def samples(task):
    if task == "26965":
        for tp, fp, fn in product(range(8), repeat=3):
            count = 2 * tp + fp + fn
            yield (tp, fp, fn), 2 * tp / count if count else 1.0
    else:
        for left, right in [(pi, pi), (0.1, 0.1), (-0.7, -0.7), (1., 7.), (-3., 5.)]:
            for n in range(2, 21):
                for i in range(1, n):
                    yield (left, right, n, i), left + (right - left) * (3 * i / n - 1)


def check_extra(task, source):
    namespace = {}
    exec(compile(source, task + ".py", "exec"), namespace)
    run = namespace["score" if task == "26965" else "cut"]
    failures, first = 0, None
    for total, (args, expected) in enumerate(samples(task), 1):
        actual = run(*args)
        exact = task == "150318" and args[0] == args[1]
        if type(actual) in (int, float) and (
            actual == expected if exact else isclose(actual, expected, abs_tol=1e-12)
        ):
            continue
        failures += 1
        if first is None:
            first = dict(inputs=args, expected=expected, actual=repr(actual))
    return dict(total=total, failures=failures, first_failure=first)
