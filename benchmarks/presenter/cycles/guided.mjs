// Adapter for the single-part, uncompressed float scanlines Blender 4.3 writes.
// Neither image processing nor a display transform is applied during decoding.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { recover } from './recover.mjs'

export function decode(exr, layer) {
  let pos = 8
  function string() {
    const end = exr.indexOf(0, pos)
    if (end < 0) throw Error('Truncated OpenEXR string')
    const value = exr.toString('utf8', pos, end)
    pos = end + 1
    return value
  }
  if (exr.readUInt32LE(0) !== 20000630 || (exr.readUInt32LE(4) & ~0x400) !== 2)
    throw Error('Expected a single-part OpenEXR 2 scanline file')
  const channels = new Map()
  let width, height, compression
  for (let key; (key = string());) {
    string() // attribute type
    const size = exr.readUInt32LE(pos)
    pos += 4
    const end = pos + size
    if (key === 'dataWindow') {
      if (exr.readBigUInt64LE(pos)) throw Error('Expected a full-frame EXR starting at (0,0)')
      width = exr.readInt32LE(pos + 8) + 1
      height = exr.readInt32LE(pos + 12) + 1
    }
    if (key === 'compression') compression = exr[pos]
    if (key === 'channels') {
      for (let name; (name = string()); pos += 16) {
        if (exr.readUInt32LE(pos) !== 2 || exr.readUInt32LE(pos+8) !== 1 || exr.readUInt32LE(pos+12) !== 1)
          throw Error('Expected full-resolution 32-bit float EXR layers')
        channels.set(name, channels.size)
      }
    }
    pos = end
  }
  const n = width * height
  if (compression !== 0 || !(width > 0 && height > 0) || n * channels.size * 4 > exr.length)
    throw Error('Expected a complete uncompressed frame')
  function channel(name) {
    const key = layer + '.' + name
    if (!channels.has(key)) throw Error('Missing Cycles channel ' + key)
    return channels.get(key) * width * 4
  }
  const hair = channels.has(layer+'.HairFlow.R')
    ? ['R','G','B','A'].map(c => channel('HairFlow.'+c)) : null
  const strands = hair && new Float32Array(4*n)
  const [r,g,b,a,ar,ag,ab,nx,ny,nz,z] = [
    'Combined.R','Combined.G','Combined.B','Combined.A',
    'Denoising Albedo.R','Denoising Albedo.G','Denoising Albedo.B',
    'Denoising Normal.X','Denoising Normal.Y','Denoising Normal.Z','Denoising Depth.Z',
  ].map(channel)
  const signal = channels.has(layer+'.SkinSignal.R')
    ? ['R','G','B'].map(c => channel('SkinSignal.'+c)) : null
  const rgb = new Float32Array(n*3), coverage = new Float32Array(n)
  const guides = { normal: new Float32Array(n*3), albedo: new Float32Array(n*3),
    inverseDepth: new Float32Array(n), mean: new Float32Array(n), variance: new Float32Array(n) }
  if (signal) guides.skin = new Float32Array(3*n)
  for (let y = 0; y < height; y++) {
    const row = Number(exr.readBigUInt64LE(pos + y*8))
    if (exr.readInt32LE(row) !== y || exr.readUInt32LE(row+4) !== width*4*channels.size)
      throw Error('Bad Cycles scanline')
    for (let x = 0, p = row+8; x < width; x++, p += 4) {
      const i = y * width + x, j = i * 3
      const alpha = coverage[i] = exr.readFloatLE(p+a)
      if (!(alpha >= 0 && alpha <= 1)) throw Error('Unexpected Cycles alpha')
      if (!alpha) continue
      // Cycles writes associated color. The Riffglass filter expects straight RGB.
      rgb[j] = exr.readFloatLE(p+r) / alpha
      rgb[j+1] = exr.readFloatLE(p+g) / alpha
      rgb[j+2] = exr.readFloatLE(p+b) / alpha
      guides.mean[i] = .2126 * rgb[j] + .7152 * rgb[j+1] + .0722 * rgb[j+2]
      guides.albedo[j] = exr.readFloatLE(p+ar)
      guides.albedo[j+1] = exr.readFloatLE(p+ag)
      guides.albedo[j+2] = exr.readFloatLE(p+ab)
      if (hair) for (let c = 0; c < 4; c++) {
        const value = exr.readFloatLE(p+hair[c])
        if (!Number.isFinite(value)) throw Error('Invalid hair pass')
        strands[4*i+c] = value
      }
      guides.normal[j] = exr.readFloatLE(p+nx)
      guides.normal[j+1] = exr.readFloatLE(p+ny)
      guides.normal[j+2] = exr.readFloatLE(p+nz)
      if (signal) for (let c = 0; c < 3; c++) {
        const value = exr.readFloatLE(p+signal[c])
        if (!Number.isFinite(value)) throw Error('Invalid skin pass')
        guides.skin[j+c] = value
      }
      const depth = exr.readFloatLE(p+z)
      guides.inverseDepth[i] = depth > 0 ? 1/depth : 0
    }
  }
  if (hair) guides.hair = strands
  return { width, height, rgb, guides, coverage }
}

function distance(a, i, j) {
  return (a[i]-a[j])**2 + (a[i+1]-a[j+1])**2 + (a[i+2]-a[j+2])**2
}

// Cycles provides no per-path variance here. Estimate the residual noise in
// the final mean, cancelling constant and linearly changing illumination.
// For independent Gaussian errors of deviation s, E|Y0-(Y1+Y2)/2| = s√(3/π).
// The opposing neighbours must have compatible material, normal and depth.
export function estimate({ width, height, guides: g, coverage }) {
  function separation(i, j) {
    const a = g.inverseDepth[i], b = g.inverseDepth[j]
    return 16 * distance(g.normal, 3*i, 3*j) + 12 * distance(g.albedo, 3*i, 3*j)
      + 1200 * ((a-b) / Math.max(a, b, 1e-6))**2 + 8 * Math.abs(coverage[i]-coverage[j])
  }
  const axes = [1, width, width-1, width+1]
  for (let i = 0; i < coverage.length; i++) {
    if (!coverage[i]) continue
    const x = i % width, side = x > 0 && x < width-1, vertical = i >= width && i < width*(height-1)
    let total = 0, residual = 0
    for (let k = 0; k < axes.length; k++) {
      if ((k !== 1 && !side) || (k !== 0 && !vertical)) continue
      const left = i-axes[k], right = i+axes[k]
      if (!coverage[left] || !coverage[right]) continue
      const diff = separation(i,left) + separation(i,right)
      if (diff > 14) continue
      const weight = Math.exp(-diff)
      residual += weight * Math.abs(g.mean[i] - .5 * (g.mean[left] + g.mean[right]))
      total += weight
    }
    g.variance[i] = total ? Math.PI / 3 * (residual/total)**2 : 0
  }
}

export async function filter(repo, frame, strength) {
  const { width, height, rgb, guides, coverage } = frame
  let clean = rgb
  if (strength) {
    const { denoise } = await import(pathToFileURL(resolve(repo, 'src/path-filter.mjs')).href)
    estimate(frame)
    // denoise reuses the input as scratch. Retain a copy only for partial mixes.
    clean = denoise(strength === 1 ? rgb : rgb.slice(), guides, coverage, width, height)
  }
  const out = new Float32Array(4*width*height)
  for (let i = 0; i < coverage.length; i++) {
    const dst = (i % width + (height - 1 - Math.floor(i / width)) * width) * 4
    out[dst+3] = coverage[i]
    for (let c = 0; c < 3; c++) {
      const j = 3*i+c
      out[dst+c] = coverage[i] * (strength === 1 ? clean[j] : rgb[j] + strength*(clean[j]-rgb[j]))
    }
  }
  return out
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [repo, file, layer, amount, detail] = process.argv.slice(2)
  const frame = decode(readFileSync(file), layer)
  const rgba = await filter(repo, frame, Number(amount))
  if (detail === '--guide-detail') recover(frame, rgba)
  const size = new Uint32Array([frame.width, frame.height])
  process.stdout.write(Buffer.from(size.buffer))
  process.stdout.write(Buffer.from(rgba.buffer))
}
