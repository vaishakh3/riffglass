"""A tongue joint and a lip joint can move independently on the same clock."""
import unittest

import numpy as np

from check_clearance import _hinge, _pair


class PairedHinges(unittest.TestCase):
    def test_independent_keys_and_shapes(self):
        shape = np.array([[1., 0], [1, .8], [1, .6], [1, 0]])
        basis = np.array([[[0, .67, .13], [.004, -.01, -.009]]])
        rigid = (shape, basis, np.zeros(1))

        def rotate(degrees, shift):
            h = np.deg2rad(degrees) / 2
            rotation = np.column_stack((np.sin(h), np.zeros((len(h), 2)), np.cos(h)))
            return _hinge(shape, basis, np.ones(1), rotation, shift, np.zeros(3))

        lip = rotate([0, -9, -9, 0], [0, .653, .13])
        blade = rotate([0, 0, -22, -7], [0, .686, .09])
        for left in (rigid, lip):
            for right in (rigid, blade):
                keys, skin, skin_pad, teeth, teeth_pad = _pair(shape, left, right)
                self.assertEqual(keys.shape[1], left[0].shape[1] + right[0].shape[1] - 2)
                for model, pad, (own, target, error) in ((skin, skin_pad, left), (teeth, teeth_pad, right)):
                    np.testing.assert_allclose(keys @ model[0], 1000 * (own @ target[0]), atol=1e-10)
                    np.testing.assert_array_equal(pad, error * 1000)
        with self.assertRaisesRegex(ValueError, "shared"):
            _pair(shape[::-1], lip, blade)
