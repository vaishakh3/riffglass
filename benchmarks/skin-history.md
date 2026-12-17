# Retained CPU geometry with expression animation

Run from the repository root with Node.js and explicit garbage collection enabled.

```sh
node --expose-gc --max-old-space-size=112 --max-semi-space-size=4 benchmarks/skin-history.mjs
node --test test/skin-preparation.test.mjs
```

A 240-triangle skinned mesh holds 14 expression weights in turn. For each expression the
benchmark visits 14 different joint times. A second sample at each time must share its
pose and deformation. After releasing those samples it keeps the original character
alive, forces collection and counts the remaining deformed arrays through weak
references. The digest covers centers, sizes and the first polygon and normal of
each part at all 196 poses. It only checks those geometry samples.

| Node 24.22.3 on Linux x64 | [Before](https://github.com/vaishakh3/riffglass/commit/579ad358690420cfd97faac87f6b2106b25e07ba) | Shared history |
| --- | ---: | ---: |
| Deformed arrays still live | 196 | 64 |
| Corresponding triangles | 47,040 | 15,360 |
| Heap growth after collection | 32,003,560 B | 11,760,184 B |
| Peak process RSS | 103,256 KiB | 102,924 KiB |

One run per revision on a shared CPU. Both returned
`93f3e858acee4629b10c3d74d004f0a378e255d7c52813e0fcd31d98e1f5bc23`.
To reproduce the earlier column use this same script with the linked checkout.
V8 collection, object layout and other process activity affect the byte counts.

The shaped CPU geometry cache now keeps at most 64 arrays across all expressions
of the original mesh, limited to 65,536 triangles or one larger pose. Palette
access alone consumes no slot. Applications holding old frames can keep more arrays
alive. Revisiting evicted poses can cost another deformation. This case exercises
the 64-array limit. The unit tests also cover the triangle limit. Peak process
memory barely changed in this workload. GPU playback, full presenter frames
and export speed need separate measurements.
