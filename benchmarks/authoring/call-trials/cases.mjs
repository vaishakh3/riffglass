// One defective line per module. The intended replacement and the case ID
// are host-only. No candidate answers or command-line tools enter a prompt.
export const system = 'Repair one line of Riffglass 0.1. Return only the complete replacement line of source, without a fence or explanation. Keep the binding name, values and units. All other lines stay fixed.';
export const grammar = String.raw`root ::= [\x20-\x7e]{1,144}`;
export const seed = 17;

const tint = 'const ink: String = control("#e3a737")';
const turn = 'video Film { sequence [Model.turntable(1s)] }';
const exports = 'export Model to "model.glb"\nexport Film to "film.mp4" at 12fps';
const camera = `const center = point3(0m, 0m, 0m)
const lens = perspective(point3(0m, 0.4m, 2m), center, 35deg)
const keys = [poseKey(0s, center), poseKey(1s, center, yaw = 135deg)]`;

export const cases = [
  {
    id: 'dial', kind: 'call', task: 'Turn the keyed dial. Its cylinder has radius 0.22m, height 0.08m and 16 sides.',
    before: 'const rim = cylinder(radius:0.22m, height:0.08m, sides:16)',
    after: 'const rim = cylinder(radius = 0.22m, height = 0.08m, sides = 16)',
    scene: `@
const key = box(0.04m, 0.04m, 0.12m).at(0m, 0.06m, 0.1m)
const Model = merge([rim.paint(ink).namedPart("rim"), key.namedPart("key")])`,
  },
  {
    id: 'stamp', kind: 'binding', task: 'Keep handle immutable and local to the stamp function. Preserve the amount parameter.',
    before: '    const handle = box(0.14m, amount, 0.11m)',
    after: '    let handle = box(0.14m, amount, 0.11m)',
    scene: `fn stamp(amount: Length) -> Mesh {
@
    return handle.paint(ink).namedPart("grip")
}
const Model = stamp(0.48m)`,
  },
  {
    id: 'vane', kind: 'typed-call', task: 'Keep the vane 0.64m wide and 0.16m high. The helper accepts width first.',
    before: 'const vane = fin(height:Length = 0.16m, span:Length = 0.64m)',
    after: 'const vane = fin(height = 0.16m, span = 0.64m)',
    scene: `fn fin(span: Length, height: Length) -> Mesh {
    return box(span, height, 0.04m)
}
@
const Model = vane.paint(ink).namedPart("blade")`,
  },
  {
    id: 'cabin', kind: 'list', task: 'Combine the shell and the roof in that order as one model. Keep both part names.',
    before: 'const Model: Mesh = [shell, roof]',
    after: 'const Model: Mesh = merge([shell, roof])',
    scene: `const shell = box(0.5m, 0.35m, 0.3m).paint(ink).namedPart("shell")
const roof = box(0.62m, 0.08m, 0.42m).place(shell, "above").namedPart("roof")
@`,
  },
  {
    id: 'flag', kind: 'node', task: 'Place Model at center as a scene node with the exact ID "flag". Keep its motion and lens.',
    before: 'const sign: Node3D = Model',
    after: 'const sign: Node3D = object3d("flag", Model, center)',
    scene: `const Model = box(0.6m, 0.32m, 0.04m).paint(ink).namedPart("cloth")
${camera}
@
const stage = scene3d([sign.motion(keys)], lens)`,
    film: 'video Film { sequence [sceneShot(stage, 1s)] }',
  },
  {
    id: 'case', kind: 'clip', task: 'Use the existing scene stage as a one-second clip. Preserve the custom lens and motion.',
    before: 'const reveal: Clip = stage',
    after: 'const reveal: Clip = sceneShot(stage, 1s)',
    scene: `const Model = box(0.36m, 0.49m, 0.21m).paint(ink).namedPart("case")
${camera}
const prop = object3d("case", Model, center).motion(keys)
const stage = scene3d([prop], lens)
@`,
    film: 'video Film { sequence [reveal] }',
  },
].map(({ scene, film = turn, ...item }) => {
  const lines = [tint, scene, film, exports].join('\n').split('\n');
  return { ...item, line: lines.indexOf('@') + 1, broken: lines.join('\n').replace('@', item.before) + '\n' };
});
