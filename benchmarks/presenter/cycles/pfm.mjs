// Feed a local Open Image Denoise executable with the original Cycles
// passes. The input files are generated inside a private temporary folder.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { endianness } from 'node:os'
import { decode, filter } from './guided.mjs'
import { recover } from './recover.mjs'

const [input, layer, executable, strength, repo, threads, detail] = process.argv.slice(2)
const frame = decode(readFileSync(input),layer)
const { width, height, rgb, guides, coverage } = frame
if (endianness() !== 'LE' || coverage.some(a => Math.abs(1-a)>1e-6))
  throw Error('This path requires an opaque frame and little-endian floats')
const header = Buffer.from('PF\n'+width+' '+height+'\n-1.0\n')
const path = name => join(dirname(input),name+'.pfm')
function inputPlane(name, data) {
  if (data.length !== width*height*3 || data.some(x => !Number.isFinite(x)))
    throw Error('Bad '+name+' values')
  // PF stores scanlines in reverse order.
  const plane = Buffer.alloc(header.length + data.byteLength)
  header.copy(plane)
  const src = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  const stride = width*12
  for (let y=0;y<height;++y)
    src.copy(plane,header.length+(height-1-y)*stride,y*stride,(y+1)*stride)
  writeFileSync(path(name),plane,{flag:'wx'})
  return path(name)
}
execFileSync(executable,['--device','cpu','--threads',threads,'--affinity','0',
  '--quality','high','--hdr',inputPlane('rgb',rgb),'--alb',inputPlane('albedo',guides.albedo),
  '--nrm',inputPlane('normal',guides.normal),'-o',path('clean')], {stdio:['ignore','ignore','inherit']})
const unwrapped = readFileSync(path('clean'))
const prefix = unwrapped.length - rgb.byteLength
if (prefix<10 || prefix>64) throw Error('Invalid denoised image size')
const [kind, w, h, scale] = unwrapped.toString('ascii',0,prefix).trim().split(/\s+/)
if (kind!=='PF'|| Number(w)!==width || Number(h)!==height || Number(scale)!==-1)
  throw Error('Invalid denoised PFM')
const clean = new Float32Array(rgb.length)
Buffer.from(clean.buffer).set(unwrapped.subarray(prefix))
const weight = Number(strength)
if (!(weight>=0 && weight<=1)) throw Error('Invalid filter strength')
const base = weight<1 ? await filter(repo,frame,1) : null
const pixels = new Float32Array(4*width*height)
for(let i=0;i<width*height;++i){
  for(let k=0;k<3;++k) pixels[4*i+k]=weight*clean[3*i+k]+(base?(1-weight)*base[4*i+k]:0)
  pixels[4*i+3]=1
}
if (detail === '--guide-detail') recover(frame, pixels)
process.stdout.write(Buffer.from(new Uint32Array([width,height]).buffer))
process.stdout.write(Buffer.from(pixels.buffer))
