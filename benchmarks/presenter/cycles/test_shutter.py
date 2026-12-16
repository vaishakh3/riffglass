"""Check the centred shutter schedule without importing Blender."""

import unittest

from shutter import schedule


class ScheduleTest(unittest.TestCase):
    def test_centred_times_and_disjoint_paths(self):
        for taps in (3, 4, 5):
            for paths in range(taps, 128):
                plan = schedule(42, 120, paths, taps)
                self.assertEqual(len(plan), taps)
                self.assertAlmostEqual(sum(t for t, _, _ in plan) / taps, 42)
                used = 0
                for i, (time, count, offset) in enumerate(plan):
                    self.assertAlmostEqual(time, 42 + ((i + 0.5) / taps - 0.5) / 2)
                    self.assertGreater(count, 0)
                    self.assertEqual(offset, used)
                    used += count
                self.assertEqual(used, paths)
                sizes = [count for _, count, _ in plan]
                self.assertLessEqual(max(sizes) - min(sizes), 1)

    def test_span_and_held_edges(self):
        self.assertEqual([t for t, *_ in schedule(0, 1, 3)], [0, 0, 0])
        self.assertEqual([t for t, *_ in schedule(0, 18, 9)], [0, 0, 1 / 6])
        self.assertEqual([t for t, *_ in schedule(17, 18, 9)], [17 - 1 / 6, 17, 17])
        self.assertEqual([t for t, *_ in schedule(1, 3, 4, 4, 1)], [0.625, 0.875, 1.125, 1.375])

    def test_invalid_inputs(self):
        for args in (
            (-1, 10, 3),
            (3, 3, 3),
            (True, 3, 9),
            (1, 2, 2),
            (0, 2, 6, 6),
            (0, 1, 2**24 + 1),
            (0, 1, 10, 3, 0),
            (0, 1, 10, 3, float("nan")),
        ):
            with self.subTest(args=args), self.assertRaises(ValueError):
                schedule(*args)


if __name__ == "__main__":
    unittest.main()
