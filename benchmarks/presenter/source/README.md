# Source geometry

The archive contains a head and upper neck, the two adult offsets used here, 17 facial offsets, and derived lists of regions and seam rings. The source data is [MakeHuman hm08](https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data) at commit `a8bc2d54ff0ac92e78ff71431b1023eda42bf482`. See its [license](https://github.com/makehumancommunity/makehuman/blob/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/LICENSE.md) and [CC0 dedication](https://github.com/makehumancommunity/makehuman/blob/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/LICENSE.ASSETS.md). The original data and this filtered subset are [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). The upstream application is separate. No application code, full-body mesh, photographs or scans of a performer are distributed here.

A normal build reads this local archive. To audit it from a local checkout of that exact revision, use Python 3.12 with the standard library.

```sh
python3 benchmarks/presenter/source/rebuild.py --source /path/to/makehuman
```

The optional `--fetch` mode reads the 20 pinned text files from GitHub into memory. Each one must match [its hash](inputs.sha256) before parsing. The script opens only a new file when given `--write PATH`. The expected SHA-256 of the uncompressed, canonical JSON is `501f0d90389cac3e677e41ac37f066f3e281c04eaafec7c6b92fd304722723c3`. Compression can differ by system.

The selection uses body-group quads wholly above Y = 6 in the donor's decimetres. Each of the 4,220 quads retains four one-based position and UV index pairs. The head contains 4,244 positions and 4,435 UV coordinates, with one open 46-edge neck ring. Target rows store the same one-based vertex IDs and three offsets. The generator preserves the original filenames for provenance. It adds a small asymmetric cheek and lip deformation and closes the incidental openings between the inner lips.

The procedure for a given character depends on this exact topology. Replacing the head requires refitting eyelid, oral, brow and hair anchors.
