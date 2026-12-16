// Small moving surfaces with known radiance. No renderer or image files.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { filter } from './guided.mjs'
import { recover, retainSkin } from './recover.mjs'

const repo = fileURLToPath(new URL('../../../', import.meta.url))
const width = 64, height = 48, n = width*height
const plane = (c = 1) => new Float32Array(n*c)
const pixel = i => 4*((height-1-Math.floor(i/width))*width + i%width)

function sample(frame, kind) {
  const rgb = plane(3), truth = plane(), coverage = plane().fill(1)
  const guides = { albedo: plane(3), normal: plane(3), inverseDepth: plane(), mean: plane(), variance: plane() }
  let state = 997 + frame*71
  for (let i = 0; i < n; ++i) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    const x = i%width - .47*frame, y = Math.floor(i/width) + .23*frame
    const noise = .14*(state/2**32 - .5)
    const angle = kind === 'folds' ? .066*Math.sin(1.8*x+.85*y) : 0
    const tint = kind === 'paint' ? .032*Math.cos(.76*x-1.71*y) : 0
    const edge = kind === 'edge' && x > 28 + .13*y
    truth[i] = .23 + .48*angle + tint + (edge ? .28 : 0)
    guides.inverseDepth[i] = edge ? .43 : 1
    guides.normal[3*i] = angle
    guides.normal[3*i+2] = Math.sqrt(1-angle*angle)
    guides.albedo.fill(.23 + tint + (edge ? .28 : 0) + (kind === 'shared' ? noise : 0), 3*i, 3*i+3)
    guides.mean[i] = truth[i]+noise
    rgb.fill(guides.mean[i], 3*i, 3*i+3)
  }
  return { width, height, rgb, truth, guides, coverage }
}

for (const kind of ['folds', 'paint', 'flat', 'shared', 'edge']) {
  const before = [0, 0], after = [0, 0]
  let last
  for (let t = 0; t < 4; ++t) {
    const f = sample(t, kind), base = await filter(repo, f, .82)
    const clean = base.slice(), again = base.slice()
    recover(f, clean)
    recover(f, again)
    assert.deepEqual(again, clean)
    if (!['folds', 'paint'].includes(kind)) assert.deepEqual(clean, base)
    for (let i = 0; i < n; ++i) {
      const j = pixel(i), ref = f.truth[i]
      assert.equal(clean[j+3], 1)
      before[0] += (base[j]-ref)**2
      after[0] += (clean[j]-ref)**2
      if (last) {
        before[1] += (base[j]-ref-last.base[j]+last.truth[i])**2
        after[1] += (clean[j]-ref-last.clean[j]+last.truth[i])**2
      }
    }
    last = { base, clean, truth: f.truth }
  }
  if (kind === 'folds' || kind === 'paint') {
    assert.ok(after[0] < .95*before[0], kind+' radiance')
    assert.ok(after[1] < .95*before[1], kind+' temporal difference')
  }
}
// A lone low-contrast step on a single plane cannot establish a repeated
// lighting relationship. Leave the boundary intact, even under blur.
const step = sample(0, 'flat'), soft = plane(4)
for (let i = 0; i < n; ++i) {
  const x = i%width, value = x < 32 ? .23 : .31, j = pixel(i)
  step.guides.mean[i] = value
  step.guides.albedo.fill(value, 3*i, 3*i+3)
  soft.fill(x === 31 ? .25 : x === 32 ? .29 : value, j, j+3)
  soft[j+3] = 1
}
const original = soft.slice()
recover(step, soft)
assert.deepEqual(soft, original)
// Locally correlated samples can resemble streaks. The guides and
// lighting share part of the error but the underlying field is flat.
const streak = sample(0, 'flat'), uniform = plane(4)
const noise = streak.guides.mean.map(x => x-.23)
for (let i = 0; i < n; ++i) {
  const shared = noise[i] + .24*((noise[i-1] ?? 0) + (noise[i+1] ?? 0))
  streak.guides.mean[i] = .23 + .55*shared + .83*noise[(i*131+117)%n]
  streak.guides.albedo.fill(.23+shared, 3*i, 3*i+3)
  streak.guides.normal[3*i] = .8*shared
  streak.guides.normal[3*i+2] = Math.sqrt(1-(.8*shared)**2)
  uniform.fill(.23, 4*i, 4*i+3)
  uniform[4*i+3] = 1
}
recover(streak, uniform)
let added = 0
for (let i = 0; i < n; ++i) added += (uniform[4*i]-.23)**2
assert.ok(Math.sqrt(added/n) < .00025)
// Recover coherent strands only on camera-visible fibres. Reversed EXR
// rows, tangents, contours and a zero-coverage neighbour are deliberate.
{
  const f = sample(0, 'flat')
  const hair = f.guides.hair = plane(4)
  const base = plane(4)
  const mid = 13*width+33
  for (let i = 0; i < n; ++i) {
    hair.set([0, 1, i%width === 33 ? -.033 : 0, 1], 4*i)
    base.set([.4, .2, .1, 1], 4*i)
    f.guides.mean[i] = .23532 + (i%width === 33 ? .13 : -.014)
  }
  function draw() {
    const out = base.slice()
    recover(f, out)
    return out
  }
  const vertical = draw()
  assert.deepEqual(vertical, draw())
  assert.ok(vertical[pixel(mid)] > .52)
  assert.ok(vertical[pixel(mid-1)] < .4)
  assert.equal(vertical[pixel(mid)+3], 1)
  assert.equal(vertical[pixel(mid)], 2*vertical[pixel(mid)+1])
  for (let i = 0; i < n; ++i) hair.set([1, 0, i%width === 33 ? -.033 : 0, 1], 4*i)
  assert.ok(draw()[pixel(mid)] < .43)
  hair[4*mid+3] = 0
  assert.equal(draw()[pixel(mid)], base[pixel(mid)])
  hair[4*mid+3] = 1
  f.guides.inverseDepth[mid] = .3
  assert.equal(draw()[pixel(mid)], base[pixel(mid)])
  f.guides.hair = plane()
  assert.throws(draw, /hair signal dimensions/)
}

const transparent = sample(0, 'flat')
transparent.coverage[1] = .5
assert.throws(() => recover(transparent, plane(4)), /opaque/)
console.log('Guide detail passed moving surface, flat-field and depth-boundary checks')

// A visible, mesh-attached material pass can contain a high-frequency
// signal even when no useful correlation survives the path filter.
const dry = sample(0, 'flat')
const tint = plane(4)
for (let i = 0; i < n; ++i) tint.set([.75,.36,.21,1],4*i)
const green = plane(3)
for (let i = 0; i < n; ++i) green.set([1,.23,1],3*i)
dry.guides.skin = green
function film() {
  const image = tint.slice()
  retainSkin(dry,image)
  return image
}
assert.deepEqual(film(), tint)
const middle = 16*width+35, j = pixel(middle)
green[3*middle+1] = .189
green[3*middle] = .93
const once = film()
assert.deepEqual(film(), once)
assert.equal(once[j], Math.fround(.838*tint[j]))
assert(Math.abs(once[j]*tint[j+1]-once[j+1]*tint[j]) < 1e-6)
assert.equal(once[j+3], 1)
assert.equal(once[4*middle], tint[4*middle]) // EXR origin
green[3*middle+1] = .23
green[3*middle] = 1.39
assert.equal(film()[j], Math.fround(1.145*tint[j]))
for (const adjacent of [middle,middle+width-1,middle+2*width,middle-2]) {
  green[3*adjacent+2] = .75
  assert.equal(film()[j], tint[j])
  green[3*adjacent+2] = 1
}
dry.guides.inverseDepth[middle+1] = .4
assert.equal(film()[j], tint[j])
dry.guides.inverseDepth[middle+1] = 1
green[3*(middle+1)+1] = .5
assert.equal(film()[j], tint[j])
dry.guides.skin = plane()
assert.throws(film,/dimensions/)
console.log('Skin pass passed flat, partial visibility, depth, contrast and footprint checks')
