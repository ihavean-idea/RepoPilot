"""Compare the shape of the frozen reference changes after scoring.

Run with python3 benchmarks/v5_reference_shapes.py from the repository root.
No fixture is executed. The search engine never reads this diagnostic.
"""
import ast
import hashlib
import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CASES = ROOT / "web-demo" / "v5-cases.json"
ALLOWED = (ast.Return, ast.Assign, ast.AnnAssign, ast.AugAssign,
           ast.If, ast.While, ast.Assert)


def differences(a, b, source):
    """Count changed expression roots. Any other change disqualifies a match."""
    if type(a) is not type(b):
        return None
    if isinstance(a, list):
        if len(a) != len(b):
            return None
        counts = [differences(x, y, source) for x, y in zip(a, b)]
    elif isinstance(a, ast.AST):
        counts = []
        for key, val in ast.iter_fields(a):
            other = getattr(b, key)
            if (isinstance(a, ALLOWED) and key in ('value', 'test')
                    and isinstance(val, ast.expr) and isinstance(other, ast.expr)
                    and ast.dump(val) != ast.dump(other)):
                width = len(ast.get_source_segment(source, val).encode('utf-16-le')) // 2
                if not 0 < width <= 480 or len(ast.unparse(other)) > 800:
                    return None
                counts.append(1)
            else:
                counts.append(differences(val, other, source))
    else:
        return 0 if a == b else None
    return None if None in counts else sum(counts)


def main():
    data = CASES.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    if digest != CASES.with_suffix('.json.sha256').read_text().strip():
        raise ValueError('case file changed')
    totals = Counter()
    for case in json.loads(data):
        src = case['source']
        n = differences(ast.parse(src), ast.parse(case['reference']), src)
        label = {1: 'single', 2: 'pair'}.get(n, 'other')
        totals[label] += 1
        print(case['id'], label)
    print(dict(totals))


if __name__ == '__main__':
    main()
