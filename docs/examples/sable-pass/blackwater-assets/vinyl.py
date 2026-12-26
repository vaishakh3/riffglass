"""Draw original Sable V04 Vector Rally artwork in one sRGB UV atlas.

The baked PNG ships with the car. Regeneration uses Pillow and the Noto Sans
font included with Riffglass. No third party marks or source photographs.
"""
from pathlib import Path
import math
import random
from PIL import Image, ImageDraw, ImageFont

here = Path(__file__).resolve().parent
font_file = next(p/'src/fonts/NotoSans-Regular.ttf' for p in here.parents
                 if (p/'src/fonts/NotoSans-Regular.ttf').is_file())
q = 4
night = '#091632'
blue = '#163985'
light = '#1d53ac'
red = '#f32219'
fire = '#ff6310'
sun = '#ffca19'
cream = '#fff8e6'
ice = '#10e8eb'
black = '#090e1c'
art = Image.new('RGB', (1024*q, 616*q), night)
d = ImageDraw.Draw(art)
def poly(points, fill):
    d.polygon([(x*q,y*q) for x,y in points],fill)
def box(x,y,w,h,col):
    d.rectangle((x*q,y*q,(x+w)*q,(y+h)*q),col)
def text(label, x,y,w,h,col, weight=5, lean=.18):
    # Slant and typeset to a precise cap height, including on an inclined panel.
    face = ImageFont.truetype(str(font_file), 120)
    mask = Image.new('L',(round(face.getlength(label))+80,240))
    g = ImageDraw.Draw(mask)
    g.text((18,14),label,255,font=face,stroke_width=weight,stroke_fill=255)
    mask=mask.crop(mask.getbbox()).resize((round((w-h*lean)*q),round(h*q)),Image.Resampling.LANCZOS)
    mask=mask.transform((round(w*q),round(h*q)),Image.Transform.AFFINE,(1,lean,-lean*h*q,0,1,0),Image.Resampling.BICUBIC)
    art.paste(col,(round(x*q),round(y*q),round(x*q)+mask.width,round(y*q)+mask.height),mask)

def trace(points, steps=48):
    a,b,c,e=points
    return [tuple((1-t)**3*x+3*(1-t)**2*t*y+3*(1-t)*t*t*z+t**3*w
                  for x,y,z,w in zip(a,b,c,e)) for t in [i/steps for i in range(steps+1)]]
def blade(a,b,col):
    poly(trace(a)+trace(b)[::-1],col)
def flash(x,y,w,h):
    for i,col in enumerate([ice,sun,red]):
        l=x+i*w*.25
        poly([(l,y+h),(l+w*.20,y),(l+w*.40,y),(l+w*.20,y+h)],col)
def numeral(x,y,w,h,col):
    # Sheared stencil numerals with open cuts for the corner and counter.
    def shape(pts,c):
        poly([(x+w*(u+.105*(1-v)),y+v*h) for u,v in pts],c)
    shape([(.08,0),(.365,0),(.414,.096),(.414,.875),(.336,1),(.055,1),(0,.911),(0,.121)],col)
    shape([(.17,.19),(.26,.19),(.26,.78),(.235,.81),(.15,.81),(.15,.23)],night)
    shape([(.63,0),(.797,0),(.588,.57),(.697,.57),(.697,.326),(.838,.326),(.838,.57),(.897,.57),(.897,.756),(.838,.756),(.838,1),(.686,1),(.686,.756),(.429,.756),(.429,.56)],col)
def wordmark(x,y,w,h):
    # Custom split V mark and heavy italic lettering.
    poly([(x,y),(x+.069*w,y),(x+.08*w,y+.7*h),(x+.151*w,y),(x+.21*w,y),(x+.096*w,y+h),(x+.033*w,y+h)],cream)
    poly([(x+.082*w,y),(x+.129*w,y),(x+.089*w,y+.45*h)],ice)
    text('ECTOR',x+.171*w,y,.83*w,h,cream,7,.20)

# Each side gets its own island. The stripes mirror but every inscription is readable.
for side in range(2):
    y = side * 195
    def mirror(x):
        return 1024-x if side else x
    def sidepath(nodes):
        return [(mirror(x),y+v) for x,v in nodes]
    def band(a,b,c):
        blade(sidepath(a),sidepath(b),c)
    def sx(x,w):
        return 1024-x-w if side else x
    def badge(label,x,v,w,h,color=cream,bold=5):
        text(label,sx(x,w),y+v,w,h,color,bold)
    # Raised leading edges around the rear fender, ending in a single spear.
    poly(sidepath([(0,14),(238,13),(452,154),(742,188),(0,188)]),blue)
    band([(-9,29),(190,36),(272,22),(506,158)],
         [(-9,179),(217,176),(370,184),(506,158)],red)
    for j in range(3):
        yy=28+7*j
        band([(85,yy),(272,yy-17),(328,97+j*4),(540,162+j)],
             [(85,yy+4),(272,yy-13),(328,101+j*4),(540,162+j)],cream if j==0 else night)
    band([(-5,57),(233,5),(287,87),(482,169)],
         [(-5,100),(226,17),(264,87),(482,169)],fire)
    band([(-5,86),(227,-3),(286,118),(469,163)],
         [(-5,119),(197,8),(273,131),(469,163)],sun)
    band([(-5,104),(215,-1),(289,142),(383,154)],
         [(-5,162),(181,55),(240,121),(383,154)],red)
    band([(-5,128),(204,34),(258,153),(401,164)],
         [(-5,182),(203,90),(274,169),(401,164)],night)
    band([(54,159),(263,155),(368,163),(725,149)],
         [(54,178),(325,181),(605,174),(725,149)],ice)
    # Breaking up the solid navy on the nose with a taper and reverse pinline.
    band([(466,149),(698,142),(670,3),(1034,61)],
         [(466,149),(696,161),(709,61),(1034,123)],blue)
    band([(590,160),(719,134),(725,26),(1034,61)],
         [(590,160),(758,160),(693,52),(1034,87)],light)
    band([(637,149),(716,143),(790,32),(1030,83)],
         [(637,149),(718,151),(819,41),(1030,99)],ice)
    band([(663,158),(778,68),(799,52),(1030,96)],
         [(663,167),(792,113),(916,80),(1030,149)],sun)
    band([(687,162),(812,86),(956,68),(1030,133)],
         [(687,181),(830,128),(972,149),(1030,154)],red)
    for j in range(6):
        z=j*15
        poly(sidepath([(28+z,82-j*3),(31+z,82-j*3),(52+z,48-j*2),(48+z,48-j*2)]),night)
    for j in range(10):
        z=j*8
        poly(sidepath([(682+z,123-j*3),(685+z,123-j*3),(710+z,76-j*3),(707+z,76-j*3)]),cream)
    wordmark(sx(388,192),y+76,192,30)
    badge('M O T O R S P O R T',421,113,139,8,sun,6)
    X=sx(591,76)
    box(X,y+50,76,86,cream)
    box(X+2,y+52,72,82,night)
    box(X+3,y+53,70,12,sun)
    text('SABLE  /  RS',X+7,y+55,61,8,black,7)
    numeral(X+6,y+69,64,51,cream)
    text('BLACKWATER',X+6,y+124,64,6,cream,5)
    badge('RIFFGLASS',440,38,118,12,cream,7)
    flash(sx(409,28),y+38,28,12)
    badge('04',276,37,31,15,sun,8)
    badge('VECTOR',824,37,73,13,cream,8)
    badge('R A L L Y',841,53,47,5)
    badge('TURBO',80,42,54,8)
    for j,(title,w) in enumerate([('SABLE',44),('LUMEN',47),('RIDGE',41),('NORTH // 7',60)]):
        badge(title,421+j*61,141,w,8,cream,6)
    # Taper the vinyl clear of the join between bumper and quarter.
    poly(sidepath([(0,0),(44,0),(34,31),(20,97),(43,190),(0,190)]),night)
    poly(sidepath([(1024,0),(995,0),(978,119),(992,190),(1024,190)]),night)
    # A fine baseline follows the sill. The edge stays dark at the UV boundary.
    band([(421,165),(577,164),(712,152),(716,152)],
         [(421,167),(584,166),(710,154),(716,152)],red)
    rng=random.Random(312+side)
    for i in range(3800):
        x = rng.randrange(22,1002)
        v = 176-(rng.random()**3)*rng.randrange(18,119)
        r = .078 + .78*rng.random()**5
        box(x,y+v,r*(1+rng.random()),r,rng.choice(['#594132','#574a39','#211e23','#635440']))
# Bonnet. Camera looks down the length from the nose.
for j,(width,col) in enumerate([(84,blue),(60,red),(34,fire),(20,sun)]):
    for sign in (-1,1):
        a=[(209+sign*x,y) for x,y in [(151,395),(152,455),(140,523),(31,611)]]
        b=[(209+sign*x,y) for x,y in [(151-width,395),(164-width,457),(142-width,526),(31,611)]]
        blade(a,b,col)
wordmark(104,492,210,34)
text('R I F F G L A S S',146,535,126,10,sun,6)
flash(178,421,65,18)
text('S A B L E',179,562,60,7,cream,4)
# Roof and intake cap.
box(428,395,284,215,blue)
poly([(428,395),(665,395),(546,610),(428,610)],night)
for i,color in enumerate([red,fire,sun]):
    poly([(626+20*i,395),(644+20*i,395),(526+22*i,610),(505+22*i,610)],color)
numeral(461,425,118,105,cream)
text('V E C T O R',459,539,117,11,cream,8)
# Vertical tail panel and the front corners.
for off in [0,1]:
    x0=738+off*174
    for j,c in enumerate([red,fire,sun]):
        x=x0+15*j
        poly([(x+30,395),(x+45,395),(x+19,521),(x+3,521)],c)
text('V E C T O R',803,402,122,13,cream,7)
text('R I F F G L A S S',798,483,128,11,cream,6)
# Windscreen header.
box(722,530,298,78,night)
flash(748,556,45,22)
text('RIFFGLASS',797,556,196,22,cream,6)
art.resize((1024,616), Image.Resampling.LANCZOS).save(here/'vinyl.png')
