# How a tilted Gaussian meets an opaque surface

This is an isolated numerical reference for future browser comparisons. Every primitive is defined in [fixture.py](fixture.py). The [archive study](../WEB-RENDER.md) motivates the experiment. No subject data, archive files, model weights, shaders or outside rasterizers are used by the Python implementation.

[Compare WebGL2 with the numerical reference](WEB.md) on identical projected records.
For a local fictional actor, [attach pigments to Mara’s animated skin](MARA.md).
That separate experiment uses an existing baked identity and one compiled take.

## Reproduce

Run from the checkout root with Python 3.10+ and NumPy. Each fixture command writes one JSON document to stdout. Nothing is fetched.

```sh
p=benchmarks/presenter/splats
python3 -B "$p/fixture.py" --tiny > tiny.json
python3 -B "$p/fixture.py" --frame 12 > frame12.json
python3 -B -m unittest discover -s "$p" -p test_reference.py
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 python3 -B "$p/cost.py"
```

The 64×64 study includes six ellipsoids, three strips of opaque depth, a subpixel point, a centre outside the viewport and equal-depth overlaps. Splat 3 moves with a deforming triangle. Frame `i` uses the pose at `i / 24` seconds, for indices 0 through 119. A new call evaluates from rest. The static 3×3 case isolates a depth tie.

## Data and conventions

`fixture(i)` returns a `presenter.splats/1` object. The camera uses the [Riffglass perspective basis](../../../src/graphics.mjs) with right, up and forward as positive view X, Y and Z in metres. Image rows start at the top. Use `fx = fy = height / (2 tan(fovY / 2))` for square pixels, with `fovY` in radians. The principal point is `(width/2 + fx shiftX, height/2 - fy shiftY)`. The fixture also tests unequal focal lengths.

| Field | Meaning |
| --- | --- |
| `camera` | Width, height, focal lengths and principal point in pixels. Near and far clip distances in metres. |
| `means`, `covariance`, `rgba` | N centres, N row-major positive definite 3×3 view covariances in m² and N straight linear RGBA values in [0,1]. |
| `meshDepth[y][x]` | Nearest opaque forward distance in metres. JSON `null` means clear, represented by positive infinity in NumPy. |
| `splats` | Visible candidates sorted by descending centre depth. Ties keep original input order. Each `id` indexes the three input arrays. |
| `pixels[y][x]` | Premultiplied linear RGBA over transparent black. The depth surface contributes no colour. |
| `stats` | Centre culls, support crossings, off-screen bounds and sample counts across all layers. |

If adapting a CPU mesh depth buffer, invert positive reciprocal depths and map the clear value to infinity. For the standard perspective depth in [stage-gl.mjs](../../../src/stage-gl.mjs), first convert a non-clear window depth `d` to `near * far / (far - d * (far - near))`. Clear depth requires a separate mask when geometry can sit exactly on the far plane.

## Projection and coverage

For view mean `(x,y,z)` and covariance `C`, the screen centre is `(cx + fx x/z, cy - fy y/z)`. Use the full perspective Jacobian at that centre.

```text
J = [ fx/z    0    -fx x/z² ]
    [    0 -fy/z    fy y/z² ]
R = J C Jᵀ
S = R + I/12
Q = inverse(S)
slope = C[2,:] Jᵀ Q
gain = sqrt(det(R) / det(S))
```

The `1/12` pixel² term matches the variance of a one-pixel box filter. It limits subpixel aliasing. The gain preserves the integrated opacity of a single continuous Gaussian before truncation and compositing. This moment approximation does not integrate each pixel exactly. Each half-open `bounds` rectangle encloses centres within ±3√Sxx and ±3√Syy and clips to the image. `covariance` and `conic` in the projected records store `[xx, xy, yy]` for S and Q. The cross term is doubled **once**.

```glsl
vec2 delta = vec2(gl_FragCoord.x, height - gl_FragCoord.y) - center;
float q = dot(conic, vec3(delta.x * delta.x, 2.0 * delta.x * delta.y, delta.y * delta.y));
float z = depth + dot(slope, delta);
if (q > 9.0 || z < nearPlane || z > farPlane || z >= meshDepth) discard;
float alpha = rgba.a * gain * exp(-0.5 * q);
outColor = vec4(rgba.rgb * alpha, alpha);
```

The second slope component is **metres per downward pixel**. If the shader uses upward deltas, negate both `slope.y` and `conic.y` and reflect the centre. Read the matching opaque depth texel. Blend back to front with `ONE, ONE_MINUS_SRC_ALPHA` on both RGB and alpha into a linear target. Equal mesh depth hides the splat. The 3×3 case has conic `[16/15, -4/15, 16/15]`, slope `[-0.1, 0.1]` and opaque depth 2 m on row 1. Only the rightmost pixel survives on that row. Its alpha is about 0.320605.

## Limits and cost

`triangle_transform(rest, posed)` maps both rest edges to their posed counterparts and the unit rest normal to the posed unit normal. For affine transform `A p + b`, covariance becomes `A C Aᵀ`. This preserves signed normal offsets while allowing tangent stretch and shear. The caller must supply matching vertex order and nondegenerate triangles.

The Jacobian and conditional depth plane are local approximations. This renderer drops centres outside the clip interval, counts 3σ depth crossings for retained centres, then clips estimated per-pixel depths. It cannot resolve exact intersections of extended volumes, hidden tails, or splats whose order swaps within a pixel. The `outside` counter describes clipped rectangles. The sample counts satisfy `tested = clipped + occluded + blended`. The benchmark does not establish relighting, real avatar motion or perceptual quality.

Sorting costs O(N log N). Rasterization visits the clipped rectangles one row at a time. Live storage is O(N + width × height), including the output. `cost.py` warms up each case, reports the median process CPU time over three runs, then measures Python-traced peak allocation on a separate pass. All points share the same small footprint to isolate scaling. Inputs and JSON conversion are outside the measurement. Traced bytes exclude some library allocations and differ from process RSS.

One run on a shared Linux AMD EPYC 7763 host, pinned to one CPU with Python 3.12.14 and NumPy 2.3.5, gave the following memory results.

| Points | Image | RGBA bytes | Traced peak bytes |
| ---: | ---: | ---: | ---: |
| 16 | 128 × 128 | 524,288 | 538,658 |
| 64 | 128 × 128 | 524,288 | 585,969 |
| 256 | 128 × 128 | 524,288 | 771,210 |
| 64 | 256 × 256 | 2,097,152 | 2,158,786 |

For 64 points, quadrupling the pixel count added 1,572,817 traced bytes. The larger output alone accounts for 1,572,864 bytes. Median CPU times for those two cases were 302 ms and 34 ms respectively. The shared host was heavily loaded and these timings varied too much to infer throughput. Recheck on an idle target before comparing renderers.
