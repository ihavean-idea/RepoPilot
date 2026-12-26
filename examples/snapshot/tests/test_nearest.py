"""Local regression suite for the bundled snapshot."""
import unittest
from itertools import combinations_with_replacement
from sktime.performance_metrics.detection.utils._closest import _find_closest_elements


class EventTests(unittest.TestCase):
    def test_repeated_reference(self):
        self.assertEqual(_find_closest_elements([9], [1, 1, 9]), [9])

    def test_ties(self):
        self.assertEqual(_find_closest_elements([1], [0, 2]), [0])

    def test_grid(self):
        for size in range(1, 6):
            for reference in combinations_with_replacement(range(5), size):
                for pair in combinations_with_replacement(range(5), 2):
                    expected = [min(reference, key=lambda x: abs(x - q)) for q in pair]
                    self.assertEqual(_find_closest_elements(pair, reference), expected)
