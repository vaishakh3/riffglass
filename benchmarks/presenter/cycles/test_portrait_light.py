import argparse
import contextlib
import io
import math
import unittest

import portrait_light as studio


class Lighting(unittest.TestCase):
    def test_fixed_radiant_distance_and_incident_luminance(self):
        for name in studio.LIGHTS:
            point, tint, power = studio.design(name)
            self.assertAlmostEqual(math.dist(point, studio.FOCUS), 0.96)
            self.assertAlmostEqual(power * sum(c * w for c, w in zip(tint, (0.2126, 0.7152, 0.0722))), 24)
        left, right = (studio.design(name)[0] for name in ("left", "right"))
        self.assertLess(left[0], 0)
        self.assertEqual(left, (-right[0], *right[1:]))
        self.assertGreater(studio.design("rim")[0][1], 0)
        self.assertGreater(studio.design("overhead")[0][2], studio.design("front")[0][2])
        for name in ("warm", "cool"):
            self.assertEqual(studio.design(name)[0], studio.design("front")[0])
            self.assertNotEqual(studio.design(name)[1], studio.design("front")[1])

    def test_no_overlapping_rigs(self):
        parser = argparse.ArgumentParser()
        studio.arguments(parser)
        for flag in ("--atelier", "--window-light", "--pane-glint"):
            parser.add_argument(flag, action="store_true")
        parser.add_argument("--source-light-yaw", type=float, default=0)
        for flags in (["--atelier"], ["--window-light"], ["--pane-glint"], ["--source-light-yaw", "-30"]):
            studio.validate(parser, parser.parse_args(flags))
            with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
                studio.validate(parser, parser.parse_args(["--portrait-light", "warm", *flags]))
        studio.validate(parser, parser.parse_args(["--portrait-light", "warm"]))
