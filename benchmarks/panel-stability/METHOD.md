# Does a dark panel change another light's shadows?

Run `node benchmarks/panel-stability/run.mjs` unchanged on the [baseline with the fixture](https://github.com/vaishakh3/riffglass/commit/7f1be481e5eb02ee50ca95769c1038df555cbc22) and candidate. The renderer matches the earlier f8f6b1f baseline. See the [measured results](../../docs/benchmarks/README.md#fading-through-zero). Use `--check` to enforce the stability targets.

A fixed softbox lights a matte or metallic surface behind a small block. A second panel, in front of or after that softbox in the light list, changes strength from zero to one. Its color is black, so this produces no energy. A white panel at strength 10⁻¹¹ checks the first instant of a fade. Everything else is fixed, including the random seed. All geometry is opaque. Each row compares every pixel at 32 × 20.

For each pair, count pixels with any changed RGB channel, pixels with any absolute channel difference above eight, worst channel difference and mean absolute RGB error in 8-bit display values. Include a repeat, a visible white light at strength one and the hash of the fully lit frame. Test direct light, an indirect bounce in both light orders, rough metal, filtering and a larger path budget.

**Acceptance** requires byte-identical dark and near-zero pairs for this fixture, exact repeats and a visible difference for every full-power control. The fully lit frames must keep their baseline hashes. A black panel isolates temporal noise. Convergence to a reference image and flicker in moving geometry need separate tests.
