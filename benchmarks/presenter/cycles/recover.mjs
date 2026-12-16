// Recover only the linear-light residual explained by a local relationship
// between the integrated surface guides and the traced path luminance.
// No reference image, previous frame, path RGB scratch or display transform.
const { abs, max, min, sqrt } = Math
const luminance = (v, i) => .2126 * v[i] + .7152 * v[i+1] + .0722 * v[i+2]
function ramp(x) {
  const t = max(0, min(1, x))
  return t*t*(3 - 2*t)
}

export function recover(frame, rgba) {
  recoverSurface(frame, rgba)
  retainHair(frame, rgba)
}

// The two view-space components of the integrated strand tangent lose
// length at crossings, on end-on curves and where few rays hit the groom.
// Follow them on the visible surface only, in the EXR's top-down frame.
export function retainHair({width: w, height: h, guides: g}, rgba) {
  const {hair, mean, inverseDepth: depth} = g
  if (!hair) return
  const n = w*h
  if (hair.length !== 4*n || mean.length !== n || depth.length !== n || rgba.length !== 4*n)
    throw Error('Invalid hair signal dimensions')
  if (w < 3 || h < 3) return
  const tx = new Float32Array(n), ty = new Float32Array(n)
  const pigment = new Float32Array(n)
  const light = new Float32Array(n), ratio = new Float32Array(n)
  const pixel = i => 4*((h-1-Math.floor(i/w))*w + i%w)
  for (let i = 0; i < n; ++i) {
    const v = light[i] = .021 + max(0, luminance(rgba, pixel(i)))
    pigment[i] = hair[4*i+2]/max(.15, hair[4*i+3])
    ratio[i] = .57*max(-.74, min(.8, (mean[i] - (v-.021))/v))
  }
  // Low-pass only the *direction*. A 1:2:1 stencil reduces sample noise
  // while the original hit fraction still gates the final correction.
  for (let y = 1; y < h-1; ++y) for (let x = 1; x < w-1; ++x) {
    const i = y*w+x
    for (let k = 4*i; k < 4*i+2; ++k) {
      const a = 4*w
      const near = hair[k-4] + hair[k+4] + hair[k-a] + hair[k+a]
      const far = hair[k-a-4] + hair[k-a+4] + hair[k+a-4] + hair[k+a+4]
      const value = .45*hair[k] + .55*(4*hair[k]+2*near+far)/16
      if (k === 4*i) tx[i] = value
      else ty[i] = -value
    }
  }
  const weights = [.98, .93, .82, .69, .55, .37, .21]
  function read(v, i, u, t) {
    return (1-t)*((1-u)*v[i] + u*v[i+1]) + t*((1-u)*v[i+w] + u*v[i+w+1])
  }
  // Average a narrow cross section of each tuft. Melanin differences
  // between neighbouring strands survive a change of path-tracing seed
  // better than the raw light residual. Protect corners and silhouettes.
  for (let y = 2; y < h-2; ++y) for (let x = 2; x < w-2; ++x) {
    const i = y*w+x, a = sqrt(tx[i]**2 + ty[i]**2)
    if (a <= .14 || hair[4*i+3] <= .06) continue
    let delta = 0
    for (let side = -1; side <= 1; side += 2) {
      const px = x + side*1.35*ty[i]/a, py = y - side*1.35*tx[i]/a
      const xi = Math.floor(px), yi = Math.floor(py)
      delta += pigment[i] - read(pigment,yi*w+xi,px-xi,py-yi)
    }
    ratio[i] -= max(-.62, min(.62, 5.1*delta))
  }
  for (let y = 1; y < h-1; ++y) for (let x = 1; x < w-1; ++x) {
    const i = y*w+x
    if (hair[4*i+3] <= .06 || depth[i] <= 0) continue
    const a = sqrt(tx[i]**2 + ty[i]**2)
    if (a <= .24) continue
    const dx = tx[i]/a, dy = ty[i]/a, z = 1/depth[i]
    let sum = .92*ratio[i], support = 0
    for (let side = -1; side <= 1; side += 2) {
      let px = x, py = y, ux = dx, uy = dy
      for (const weight of weights) {
        px += side*ux
        py += side*uy
        if (px < 0 || py < 0 || px >= w-1 || py >= h-1) break
        const xi = Math.floor(px), yi = Math.floor(py), j = yi*w+xi, u = px-xi, t = py-yi
        const xx = read(tx,j,u,t), yy = read(ty,j,u,t), norm = sqrt(xx*xx+yy*yy)
        const hit = read(depth,j,u,t)
        if (norm <= .14 || hit <= 0 || abs(1/hit-z) >= .037) break
        const align = ramp(((xx*dx+yy*dy)/norm-.44)/.52)
        if (!align) break
        const surface = ramp((.037-abs(1/hit-z))/.025)
        const change = abs(Math.log((read(light,j,u,t)+.009)/(light[i]+.009)))
        const gain = weight*align*surface*ramp((norm-.14)/.39)*ramp((.96-change)/.54)
        sum += gain*read(ratio,j,u,t)
        support += gain
        ux = .56*ux + .44*xx/norm
        uy = .56*uy + .44*yy/norm
      }
    }
    const gate = ramp((support-1.4)/4.6)*ramp((a-.24)/.46)*ramp((hair[4*i+3]-.06)/.46)
    const correction = gate*max(-.48, min(.54, sum/(.92+support)))
    const j = pixel(i)
    for (let c = j; c < j+3; ++c) rgba[c] *= 1+correction
  }
}

function recoverSurface({ width: w, height: h, guides: g, coverage }, rgba) {
  if (coverage.some(a => abs(a - 1) > 1e-6)) throw Error('Guide detail needs opaque Cycles passes')
  const n = w*h, paint = new Float32Array(n), residual = new Float32Array(n)
  const fields = new Float32Array(6*n)
  // EXR and Blender's pixel buffer have opposite origins.
  const pixel = i => 4*((h - 1 - Math.floor(i/w))*w + i%w)
  for (let i = 0; i < n; ++i) {
    paint[i] = luminance(g.albedo, 3*i)
    residual[i] = g.mean[i] - luminance(rgba, pixel(i))
  }
  // Subtract a separable 1:2:1 footprint. Reject depth and paint breaks.
  function detail(v, i, x = 1) {
    const y = x*w
    return .75*v[i] - .125*(v[i-x] + v[i+x] + v[i-y] + v[i+y])
      - .0625*(v[i-x-y] + v[i+x-y] + v[i-x+y] + v[i+x+y])
  }
  const axes = [1, w, w-1, w+1]
  for (let y = 1; y < h-1; ++y) for (let x = 1; x < w-1; ++x) {
    const i = y*w+x, t = 6*i, z = g.inverseDepth[i]
    let jump = 0, change = 0
    for (const k of axes) {
      jump = max(jump, abs(z-g.inverseDepth[i-k]), abs(z-g.inverseDepth[i+k]))
      change = max(change, abs(paint[i]-paint[i-k]), abs(paint[i]-paint[i+k]))
    }
    const gate = z > 0 ? ramp((.055-jump/z)/.04)*ramp((.30-change)/.16) : 0
    if (!gate) continue
    const a = detail(paint, i)
    fields[t] = .4*a/max(.04, paint[i]-a)
    let power = fields[t]**2
    for (let c = 0; c < 3; ++c) {
      fields[t+c+1] = detail(g.normal, 3*i+c, 3)
      power += fields[t+c+1]**2
    }
    const limit = gate*.4/max(.4, sqrt(power))
    for (let c = 0; c < 4; ++c) fields[t+c] *= limit
    const r = detail(residual, i)/(.012 + max(0, luminance(rgba, pixel(i))))
    fields[t+4] = gate*max(-.6, min(.6, r))
    fields[t+5] = gate
  }

  // Fit overlapping 27x27 patches, then tent-interpolate their estimates.
  // One regression direction per patch limits overfitting small samples.
  const correction = paint.fill(0), radius = 13, step = 8
  const lag = new Float64Array(4), cross = new Float64Array(4), far = new Float64Array(4)
  for (let y = 0; y < h+step; y += step) for (let x = 0; x < w+step; x += step) {
    const y0 = max(1, y-radius), y1 = min(h-2, y+radius)
    const x0 = max(1, x-radius), x1 = min(w-2, x+radius)
    let a = 0, b = 0, c = 0, d = 0, total = 0, error = 0, support = 0
    for (let j = y0; j <= y1; ++j) for (let i = x0; i <= x1; ++i) {
      const t = 6*(j*w+i), r = fields[t+4]
      a += fields[t]*r; b += fields[t+1]*r; c += fields[t+2]*r; d += fields[t+3]*r
      for (let k = 0; k < 4; ++k) total += fields[t+k]**2
      error += r*r
      support += fields[t+5]
    }
    const signal = a*a + b*b + c*c + d*d
    if (support <= 100 || signal <= 1e-14) continue
    const project = t => a*fields[t] + b*fields[t+1] + c*fields[t+2] + d*fields[t+3]
    far.fill(0)
    lag.fill(0)
    cross.fill(0)
    let energy = 0, fourth = 0
    for (let j = y0; j <= y1; ++j) for (let i = x0; i <= x1; ++i) {
      const t = 6*(j*w+i), p = project(t)
      energy += p*p
      fourth += p*p*p*p
      for (let k = 0; k < 4; ++k) {
        const u = t + 6*axes[k], q = project(u)
        lag[k] += p*q
        if (i >= 3 && i < w-3 && j < h-3) far[k] += p*project(t+18*axes[k])
        cross[k] += .5*(p*fields[u+4] + q*fields[t+4])
      }
    }
    // The high-pass kernel alone correlates white noise by -10/41 on
    // axes and -4/41 on diagonals. Require additional spatial agreement
    // with the path residual to suppress shared sampling noise.
    const slope = signal/(energy + (.025*total + 4e-6*support)*signal)
    const explained = signal*slope/(error + 1e-6)
    let coherence = 0, agreement = 0, norm = 1, extended = 0
    const direction = ((lag[0]-lag[1])**2 + (lag[2]-lag[3])**2)/(energy*energy)
    const smooth = max(0, 2 - 25*explained)
    for (let k = 0; k < 4; ++k) {
      const white = k < 2 ? 10/41 : 4/41
      const raw = lag[k]/energy, evidence = raw + white
      coherence += evidence**2
      extended += (far[k]/energy)**2
      agreement += evidence*(cross[k]/signal + white)
      lag[k] = smooth*max(0, evidence)
      norm += lag[k]*max(.5, raw)
    }
    // A single edge or glint can dominate the fit. Estimate the effective
    // sample count from the energy distribution. Require stronger direction
    // agreement before returning a larger share of the residual.
    const samples = energy*energy/fourth
    const structure = sqrt(min(coherence, direction)*support)
    // At three pixels the high-pass footprints no longer touch. Ask for
    // repeated structure there too, to reject locally correlated noise.
    const repeat = sqrt(extended*support)
    const weight = ramp((explained*support-3)/10) * ramp((structure-5-5*explained)/3)
      * ramp((agreement/(coherence+.007)-.2)/.5) * ramp((samples-64)/80)
      * ramp((repeat-3-min(4, 48*explained))/3)
    if (!weight) continue
    // Along positively correlated directions borrow support for weak
    // predictions. The central guide must still support the sign and size.
    for (let j = y-step+1; j < y+step; ++j) for (let i = x-step+1; i < x+step; ++i) {
      if (i < 1 || i >= w-1 || j < 1 || j >= h-1) continue
      const t = 6*(j*w+i), center = project(t)
      let neighbors = 0
      for (let k = 0; k < 4; ++k) {
        const offset = 6*axes[k]
        neighbors += lag[k]*(project(t-offset) + project(t+offset))
      }
      const mean = (center + .5*fields[t+5]*neighbors)/norm
      const valid = max(min(0, 2*center), min(max(0, 2*center), mean))
      correction[j*w+i] += (1-abs(j-y)/step)*(1-abs(i-x)/step)*weight*slope*valid
    }
  }
  // Bound the luminance change and share it between neutral and tinted
  // light. Leave alpha intact and retain scene values above display white.
  for (let i = 0; i < n; ++i) {
    if (!correction[i]) continue
    const t = pixel(i), light = luminance(rgba, t)
    const scale = .5*max(-.15, min(.15, correction[i]))
    for (let k = t; k < t+3; ++k) rgba[k] = max(0, rgba[k]+scale*(light+rgba[k]))
  }
  retainSkin({width: w, height: h, guides: g}, rgba)
}

// The optional skin pass follows each camera path and shutter tap.
// Filter a local ratio, never the colour of the reference photograph.
// Require a solid footprint on the visible face, a continuous surface,
// and a narrow pigment range. Exclude hair, silhouettes, teeth and eyes.
export function retainSkin({width: w, height: h, guides: g}, rgba) {
  const {skin, inverseDepth: depth} = g
  if (!skin) return
  const n = w*h
  if (skin.length !== 3*n || depth.length !== n || rgba.length !== 4*n)
    throw Error('Invalid skin signal dimensions')
  const offsets = [1, -1, w, -w, w+1, w-1, 1-w, -w-1]
  for (let y = 2; y < h-2; y++) for (let x = 2; x < w-2; x++) {
    const i = y*w+x, k = 3*i
    if (skin[k+2] < .995 || depth[i] <= 0) continue
    const a = skin[k], p = skin[k+1], z = depth[i]
    let near = 0, far = 0, bend = 0, jump = 0
    for (let m = 0; m < 8; m++) {
      const d = offsets[m], u = k+3*d, v = k+6*d
      if (min(skin[u+2],skin[v+2]) < .995) {jump = 1; break}
      const weight = m < 4 ? 2 : 1
      const da = p-skin[u+1], db = p-skin[v+1]
      jump = max(jump, abs(da), abs(db)/2, abs(depth[i+d]-z)/z*7)
      near += weight*da
      far += weight*db
      bend += weight*(a-skin[u])
    }
    const mask = ramp((.134-jump)/.078)
    if (!mask) continue
    const ratio = (.68*near + .32*far)/(12*(p+.035))
    const loss = mask*max(-.162, min(.145, 1.27*ratio + .53*bend/12))
    const j = 4*((h-y-1)*w+x)
    for (let c = j; c < j+3; c++) rgba[c] *= 1+loss
  }
}
