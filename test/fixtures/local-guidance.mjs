// Only the source and expected compiler behavior are inputs. This is not
// another model trial or a test of whether a model takes the advice.
const anchor = 'const mooring = point3(0m,1m,0m)\n';
const leaf = 'const Petal = sphere(0.1m)\n';
const source = anchor + leaf;
const call = 'object3d("floret", Petal, at)';
const needsPoint = 'const bloom = ' + call;
const asNode = 'const bloom: Node3D = Petal';
const fn = body => 'fn cluster(seed: Mesh) -> Node3D { ' + body + ' }';
const value = 'point3(0m, 1m, 2m)';
const chart = 'const lens = perspective(point3(1m, 2m, 3m), mooring)\n' +
  'const view = scene3d([object3d("sprig", Petal, mooring)], lens)\n';

export const controls = [
  // Context-specific fragments under new spellings. No solution strings
  // or prompt text enter the compiler. A regular expression checks the note.
  ['mixed', 'const shelf = box(width:0.41m, height = 0.3m, depth:0.1m)', 'RG101', /width = 0\.41m, height = 0\.3m, depth = 0\.1m/],
  ['typed', 'const stop = cylinder(sides:Int = 6, height:Length = 0.2m, radius:Length = 0.1m)', 'RG101', /Omit types.*sides = 6, height = 0\.2m, radius = 0\.1m/],
  ['local', 'fn kite(depth: Length) -> Mesh { const swoop = sphere(depth) return swoop }', 'RG101', /let swoop/],
  ['merge', leaf + 'const pair: Mesh = [Petal, Petal]', 'RG204', /merge\(\[Petal, Petal\]\)/],
  ['scene', source + chart + 'const teaser: Clip = view', 'RG204', /sceneShot.*view/],
  ['spin', leaf + 'video Bloom { sequence [Petal] }', 'RG204', /Petal\.turntable/],
  ['node', source + asNode, 'RG204', /object3d.*unique.*Petal.*Point3.*mooring/],
  ['inferred', source + needsPoint, 'RG205', /mooring.*Point3/],
  ['param', 'fn bud(peg: Point3, bloom: Mesh) -> Node3D { return object3d("bud", mesh, peg) }', 'RG205', /bloom.*Mesh/],
  ['loop', fn('for pos in [' + value + '] { let b = object3d("bud", seed, at) } return seed'), 'RG205', /pos.*Point3/],
  ['sceneName', source + chart + 'const clip = sceneShot(scene, 800ms)', 'RG205', /view.*Scene3D/],
  ['meshList', leaf + 'const leaves = [Petal]\nconst stem = merge(parts)', 'RG205', /leaves.*List<Mesh>/],
  ['nested', leaf + 'const shell = scene3d([Petal], lens)', 'RG204', /object3d.*Petal/],
  ['localPoint', fn('let pivot = ' + value + ' return seed'), 'RG204', /seed.*Point3.*pivot/],
  // A matching name must disappear when the type, visibility or number
  // of candidates changes. Other syntax or type advice may still make sense.
  ['multiple', source + 'const spare = mooring\n' + needsPoint, 'RG205', null],
  ['absent', leaf + needsPoint, 'RG205', null],
  ['wrongType', leaf + 'const mooring = "x"\n' + needsPoint, 'RG205', null],
  ['later', leaf + needsPoint + '\n' + anchor, 'RG205', null],
  ['typedLater', source + needsPoint + '\nconst spare: Point3 = mooring', 'RG205', null],
  ['shadow', anchor + 'fn f(mooring: String, petal: Mesh) -> Node3D { return object3d("p", petal, at) }', 'RG205', null],
  ['outside', fn('if true { let rod = ' + value + ' } return object3d("x",seed,at)'), 'RG205', null],
  ['neverID', source + 'const swatch = "#00ffbb"\nconst bud = object3d(id, Petal, mooring)', 'RG205', null],
  ['unknownCall', source + 'const bud: Mesh = petal()', 'RG205', null],
  ['untyped', source + 'const bud = missing', 'RG205', null],
  ['wide', 'const ' + 'a'.repeat(32) + ' = ' + value + '\n' + leaf + needsPoint, 'RG205', null],
  ['unknownField', source + 'const bud: Point3 = Petal.at', 'RG205', null],
];
