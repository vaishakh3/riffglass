// Blackwater | Synthetic location sound. No samples or external packages.
// node foley.mjs <output.wav>       (48 kHz, stereo, 24-bit linear PCM)
import { writeFileSync } from 'node:fs'

const destination = process.argv[2]
if (!destination) throw Error('Usage: node foley.mjs <output.wav>')

// Edit values on the right to retime the original cut, in seconds.
const marks = [[0,0],[1.5,1.5],[2.63,2.63],[5.1,5.1],[7.1,7.1],[10.1,10.1],
  [11.51,11.51],[12.6,12.6],[16.35,16.35],[17,17],[18.6,18.6]]
const sr = 48000, frames = Math.round(marks.at(-1)[1]*sr), tau = Math.PI*2
const channel = () => new Float64Array(frames)
const mix = [channel(),channel()]
let seed = 51701
function rand() {
  seed ^= seed << 13
  seed ^= seed >>> 17
  seed ^= seed << 5
  return (seed >>> 0)/4294967296
}
const noise = () => 2*rand()-1
function curve(points) {
  let k=0
  return t => {
    while(k<points.length-2 && t>points[k+1][0]) k++
    while(k>0 && t<points[k][0]) k--
    const [a,v]=points[k], [b,w]=points[k+1]
    return v+(w-v)*Math.min(1,Math.max(0,(t-a)/(b-a)))
  }
}
const seconds = curve(marks)
const env = points => curve(points.map(([t,v])=>[seconds(t),v]))
function low(freq) {
  const a=1-Math.exp(-tau*freq/sr)
  let y=0
  return x => y+=a*(x-y)
}
function band(freq,q) {
  const w=tau*freq/sr, a=Math.sin(w)/(2*q)
  const b=a/(1+a), c=2*Math.cos(w)/(1+a), d=(1-a)/(1+a)
  let z1=0,z2=0
  return x=>{
    const y=x*b+z1
    z1=c*y+z2
    z2=-b*x-d*y
    return y
  }
}

// Sound arrives slightly later and darker at the ear opposite a moving source.
function place(source,pan,level,air) {
  for(let ear=0;ear<2;ear++){
    const out=mix[ear]
    let y=0
    for(let i=0;i<frames;i++){
      const t=i/sr, p=pan(t)*(ear?1:-1), at=i-16*(1-p), j=Math.floor(at)
      if(j<0 || j+1>=frames) continue
      const x=source[j]+(source[j+1]-source[j])*(at-j)
      y+=(x-y)*(1-Math.exp(-tau*air(t)*(1+.46*p)/sr))
      out[i]+=level(t)*Math.sqrt(1+.86*p)*y
    }
  }
}

const run = env([[0,5320],[1.41,6890],[1.53,7120],[1.6,5180],[1.72,5190],
  [2.32,6570],[2.53,6820],[2.69,6070],[2.9,5880],[3.31,7050],[3.38,7210],
  [3.47,5090],[3.61,5240],[4.94,6790],[5.11,7160],[5.26,6530],[5.55,7110],
  [5.91,7280],[6.01,5420],[6.23,6020],[6.88,7450],[7.02,6720],[7.21,2350],
  [7.52,1020],[9.3,1600],[9.92,5040],[10.14,5300],[10.46,6430],[10.76,5860],
  [10.89,6750],[11.15,7260],[11.4,7620],[11.56,6090],[11.7,5250],[12.6,6330],
  [12.66,4210],[13.84,5520],[14.48,6270],[14.57,4860],[14.77,5140],[15.86,6650],
  [16.22,7320],[16.31,7400],[16.46,5540],[16.66,5120],[17.18,6030],[18.6,5200]])
const power = env([[0,.77],[1.47,.98],[1.52,.09],[1.61,.07],[1.64,.91],[2.31,1],
  [2.6,.5],[2.8,.72],[3.31,1],[3.36,.09],[3.46,.05],[3.51,.94],
  [5.12,1],[5.22,.48],[5.49,.96],[5.89,1],[5.93,.03],[6.01,.12],[6.05,1],
  [7,1],[7.26,0],[10,.77],[10.48,.95],[10.54,.1],[10.76,.1],[10.82,1],
  [11.74,.99],[12.6,.65],[14.46,.95],[14.5,.11],[14.58,.09],[14.65,1],[18.6,.9]])
const carPan=env([[0,-.18],[1.48,.16],[1.52,-.09],[3.3,.12],[5.04,-.08],
  [5.15,.4],[7.25,.2],[10.1,-.64],[11.25,-.34],[11.44,-.21],[11.59,.76],
  [12.56,.96],[12.65,-.12],[15.8,-.41],[16.45,-.99]])
const rivalPan=env([[12.6,.12],[16,.35],[17.08,.98]])
const air=env([[0,4100],[1.46,4600],[1.6,8700],[4.99,6400],[5.15,2900],[6.92,3230],
  [7.26,160],[9.7,270],[10.2,1100],[11.21,3400],[11.52,9300],[11.8,3500],
  [12.6,900],[15.68,3400],[16.35,8400],[16.81,1850],[18.6,430]])
const lead=env([[0,.69],[1.42,.76],[1.53,1.1],[2.53,.98],[2.71,.72],[3.17,1],
  [4.99,.9],[5.16,.6],[6.93,.62],[7.23,.18],[7.65,0],[9.48,0],[10.12,.25],
  [11,.54],[11.44,1.02],[11.55,1.12],[11.82,.57],[12.4,.29],[12.59,.23],
  [12.72,.12],[14.42,.25],[15.48,.45],[16.05,.67],[16.35,.96],[16.58,.42],
  [17.18,.19],[18.6,.028]])
const rival=env([[12.55,0],[12.84,.106],[14.72,.23],[16.27,.49],[16.83,.78],
  [17,.88],[17.24,.33],[17.89,.17],[18.6,.048]])

// Four-stroke cycle. Model the short pressure rise, blowdown and returning
// rarefaction of each cylinder separately, with unequal header lengths.
function motor(second) {
  const out=channel(), ports=second?[0,.93,2.06,2.98]:[0,.81,2.02,2.87]
  const torque=second?[.94,1,.91,1.07]:[1.28,.68,1.06,.81]
  const throat=band(second?365:286,2), shell=band(second?760:568,3)
  const rasp=band(second?1620:1310,2), chest=band(second?139:110,1.2)
  const suspension=band(78,1.72), block=band(426,.7), intake=band(925,1.65), bearing=low(71)
  const pipe=low(2200), dc=low(45), flutter=low(21), grit=low(1060)
  const whistle=band(second?3590:2960,6), metal=band(4780,2)
  const delay=new Float64Array(second?117:142)
  let phase=0, step=0, age=0, strength=1, rough=0, pressure=0
  for(let i=0;i<frames;i++){
    const t=i/sr, u=second?t-.65:t, gas=power(u)
    const rpm=run(u)*(second?1.087:1)*(1+.264*flutter(noise())+.002*Math.sin(t*66))
    phase+=rpm/(30*sr)
    if(phase>=ports[step]){
      strength=torque[step]*(1+.265*noise())
      age=0
      if(++step===4){step=0;phase-=4}
    }
    age+=1/sr
    const blow=strength*(Math.exp(-age*1880)-.33*Math.exp(-age*574))
    rough+=.057*(noise()-rough)
    pressure+=.03*(gas-pressure)
    const raw=blow*(1.32+1.69*rough+.42*noise())+grit(noise())*.26
    const j=i%delay.length, reflection=delay[j]
    delay[j]=pipe(raw-.58*reflection)
    const exhaust=raw-.47*reflection
    const bark=Math.tanh((1+3.6*pressure)*exhaust)
    const tone=.4*bark+.73*throat(bark)+.62*shell(bark)+.35*rasp(bark)
    const body=chest(2.45*blow)
    const turbo=whistle(noise())*.13+metal(noise())*(.04+.24*Math.abs(blow))
    const motion=Math.min(1.72,1+3.4*bearing(noise()))
    const shake=2.46*suspension(noise())+.48*block(noise())+.38*intake(noise())*Math.abs(blow)
    const x=.54*Math.tanh(tone+body*1.04)+turbo+shake*motion*.57
    out[i]=(x-dc(x))*(.38+.62*gas)
  }
  place(out,second?rivalPan:carPan,second?rival:lead,second?t=>air(t-.65):air)
}
motor(false)
motor(true)

// Tire wash, slip, turbulent air and broadband rain. Independent spray at each ear.
const wash=env([[0,.43],[1.47,.58],[1.54,.42],[2.3,.43],[2.52,.66],[2.66,1.48],
  [2.9,1.1],[3.49,.44],[4.98,.46],[5.12,1],[5.41,.84],[6.38,.94],[6.9,1.09],
  [7.07,.78],[7.21,.04],[7.55,0],[9.91,0],[10.16,.18],[11.12,.45],
  [11.5,1.09],[11.8,.41],[12.65,.09],[14.95,.19],[16.39,.87],[16.62,.55],
  [16.98,.89],[17.59,.26],[18.6,.04]])
const rain=env([[0,.17],[7,.21],[7.21,0],[9.96,0],[10.25,.15],[12.55,.19],
  [12.65,.64],[14.6,.52],[16,.65],[17.36,.57],[18.6,.36]])
const hush=env([[7,0],[7.25,.81],[7.83,.41],[8.72,.22],[9.69,.47],[10.1,0]])
const gust=env([[0,.48],[1.5,.76],[1.7,.44],[2.63,.88],[3.2,.52],[5,.61],[5.11,1],
  [6.8,.84],[7.11,1.25],[7.53,.14],[9.23,.08],[10.14,.52],[10.54,.28],
  [11.32,.77],[11.56,1.65],[12.19,.36],[12.67,.26],[15.4,.42],[16.42,1.17],
  [16.72,.72],[17.03,1.41],[17.84,.33],[18.6,.21]])
const slip=env([[5.14,0],[5.48,.38],[5.91,.16],[6.3,.64],[6.98,.33],[7.18,0],
  [10.36,0],[10.77,.29],[11.25,.54],[11.71,0]])
const wind=low(78), sub=low(29), ground=band(89,.88)
for(let i=0;i<frames;i++){
  const t=i/sr, x=noise(), y=wind(x)
  const bass=gust(t)*(2.22*(y-sub(y))+.57*ground(x))
  for(const ch of mix) ch[i]+=bass
}
for(const out of mix){
  const road=band(448,.74), rubber=band(1090,4), edge=band(1430,7)
  const water=low(4900), airband=low(1620), fine=low(8700)
  const spray=band(4670,.82), roof=band(2810,.91), wake=low(236)
  const turbulence=low(32), ripples=low(135), hiss=low(730)
  const murk=band(188,1), liquid=band(517,2.3)
  for(let i=0;i<frames;i++){
    const t=i/sr, x=noise(), y=noise()
    const mod=Math.max(.23,1+4*turbulence(noise())+2*ripples(noise()))
    const tire=.46*road(x)+.158*(water(x)-airband(x))+.058*spray(y)
    const wet=.17*(fine(y)-hiss(y))+.13*roof(y)
    out[i]+=wash(t)*mod*tire+rain(t)*wet+gust(t)*.71*wake(y)
    out[i]+=slip(t)*mod*(.55*rubber(y)+.54*edge(x))
    out[i]+=hush(t)*(.84*murk(x)+.19*liquid(y))
  }
}

// Short individual impacts. The resonant frequency of a trapped air bubble
// rises as it contracts. Stones have a short rattling secondary contact.
function impact(time,pan,amplitude,hz,life,kind) {
  const start=Math.floor(seconds(time)*sr), count=Math.ceil(life*6*sr)
  const left=amplitude*Math.sqrt(1-pan), right=amplitude*Math.sqrt(1+pan)
  let ring=0, y=0
  for(let j=0;j<count && start+j<frames;j++){
    const t=j/sr, f=t/life, amp=Math.exp(-f)
    ring+=tau*hz/sr*(kind==='bubble'?1+.153*f:1)
    y+=Math.min(1,hz*3/sr)*(noise()-y)
    let x
    if(kind==='bubble') x=(.36*Math.sin(ring)+.81*y)*(1-Math.exp(-26*f))
    else if(kind==='stone') x=.63*y+noise()*.28+.21*Math.sin(ring)
    else x=(.86*y+.22*noise())*(.75+.25*Math.cos(ring))
    mix[0][start+j]+=amp*left*x
    mix[1][start+j]+=amp*right*x
  }
}
function scatter(start,end,n,level,kind,base,life) {
  for(let i=0;i<n;i++){
    const time=start+rand()*(end-start), pan=noise(), hz=base*(.44+2.14*rand())
    const amp=level*(.13+.87*rand()**3), decay=life*(.38+rand())
    impact(time,pan,amp,hz,decay,kind)
    if(kind==='stone' && rand()<.36) impact(time+.01+.036*rand(),pan,.51*amp,hz*.86,decay,kind)
  }
}
scatter(0,7.08,830,.118,'rain',4310,.004)
scatter(10.08,12.6,300,.125,'rain',3610,.004)
scatter(12.6,18.6,3360,.21,'rain',3300,.005)
scatter(0,5.1,203,.125,'stone',2060,.004)
scatter(5.08,7.07,412,.472,'stone',1880,.0058)
scatter(2.54,2.86,267,.46,'rain',3200,.012)
scatter(2.66,3.51,151,.168,'bubble',1060,.011)
scatter(7.09,7.5,121,.213,'bubble',540,.019)
scatter(7.37,9.99,58,.084,'bubble',610,.023)
impact(7.23,-.23,.37,286,.063,'bubble')
impact(8.19,.26,.13,1143,.051,'bubble')
impact(8.71,.34,.085,1560,.023,'bubble')
impact(9.58,-.24,.21,479,.046,'bubble')

// Pressure thumps with a detuned noisy tail, exhaust cracks and intake flutter.
function hit(time,pan,level,duration,frequency,texture) {
  const start=Math.round(seconds(time)*sr), chamber=band(frequency,1.41)
  const fuzz=low(1180), decay=low(460)
  let phase=0
  for(let i=start;i<frames && i<start+duration*sr*6;i++){
    const f=(i-start)/(duration*sr), x=noise()
    phase+=tau*frequency*(.54+1.38*Math.exp(-f*4))/sr
    const body=Math.sin(phase)*.59+chamber(x)*4
    const detail=(fuzz(x)*1.76+.51*x)*Math.exp(-4*f)+decay(x)
    const a=level*Math.exp(-f)*(1-Math.exp(-130*f))*(body+texture*detail)
    mix[0][i]+=a*Math.sqrt(1-pan)
    mix[1][i]+=a*Math.sqrt(1+pan)
  }
}
for(const t of [1.52,3.36,5.93,10.54,14.51,15.16]){
  const p=t>15?rivalPan(seconds(t)):carPan(seconds(t)), a=(t>12?.083:t===10.54?.094:.18)*(.61+rand()*.52)
  hit(t,p,a,.042,132,1.35)
  hit(t+.036+rand()*.035,p,a*.76,.029,168,1.58)
  for(let j=0;j<5;j++) hit(t+.019+j*.036,p,a*.51*Math.exp(-j*.31),.015,490-j*31,3.4)
}
hit(2.576,.12,.44,.189,63,.93)
hit(2.639,-.27,.23,.121,133,1.87)
hit(5.104,.12,.32,.086,85,.81)
hit(7.094,-.05,.59,.223,61,.34)
hit(9.972,.08,.2,.116,88,.48)
hit(11.527,.25,.37,.145,61,.93)
hit(16.411,-.62,.34,.168,67,.86)
hit(17.015,.72,.37,.166,57,.94)
for(let j=0;j<13;j++) hit(12.65+rand()*.71,noise()*.6,.074,.38+rand()*.34,49+rand()*39,.21)

// Scattered forest reflections, cross-fed between ears. Keep the near signal dry.
const reflected=[channel(),channel()]
for(let ear=0;ear<2;ear++){
  const out=reflected[ear]
  for(let n=0;n<8;n++){
    const d=Math.round(sr*(.024+.016*n+rand()*.011)), tap=low(3100-220*n)
    const buf=new Float64Array(d), src=mix[(n+ear)%2]
    for(let i=0;i<frames;i++){
      const j=i%d, y=tap(buf[j])
      buf[j]=src[i]+.54*y
      out[i]+=y*(.059-.0037*n)
    }
  }
}

const pcm=Buffer.alloc(44+6*frames)
pcm.write('RIFF'); pcm.writeUInt32LE(pcm.length-8,4); pcm.write('WAVEfmt ',8)
pcm.writeUInt32LE(16,16); pcm.writeUInt16LE(1,20); pcm.writeUInt16LE(2,22)
pcm.writeUInt32LE(sr,24); pcm.writeUInt32LE(sr*6,28); pcm.writeUInt16LE(6,32)
pcm.writeUInt16LE(24,34); pcm.write('data',36); pcm.writeUInt32LE(frames*6,40)
let peak=0, energy=0
for(let ear=0;ear<2;ear++){
  const rumble=low(28)
  for(let i=0;i<frames;i++){
    const fade=Math.min(1,i/(sr*.023),(frames-i)/(sr*.63))
    const x=mix[ear][i]+reflected[ear][i]
    const y=.804*Math.tanh(.966*(x-rumble(x)))*fade
    peak=Math.max(peak,Math.abs(y))
    energy+=y*y
    pcm.writeIntLE(Math.round(y*8388607+rand()-rand()),44+i*6+ear*3,3)
  }
}
writeFileSync(destination,pcm)
console.log('Peak dBFS',20*Math.log10(peak),'RMS dBFS',10*Math.log10(energy/(2*frames)))
