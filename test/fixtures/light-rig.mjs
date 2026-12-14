import { encodeGlb, meshBuffers } from '../../src/artifacts.mjs';
import { compile } from '../../src/compiler.mjs';
import { core } from '../../src/project.mjs';

// A hand-authored lighting hierarchy around a Riffglass mesh. All three
// lamps and the camera are local to a moved or rotated parent node.
export function rigFile(edit = () => {}) {
  const { declarations } = compile('rig.rg', () =>
    'const Shape = roundedBox(2m, 1.8m, 0.4m, 0.18m).paint("#a49b8a").material(0.28, 0.54)');
  const shape = core.createEvaluator([...declarations]).evaluate('rig.rg#Shape');
  const bytes = encodeGlb(meshBuffers(shape), 'Housing');
  const offset = bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.subarray(20, 20 + offset));
  const ext = 'KHR_lights_punctual';
  const lights = [
    { name: 'Dawn', type: 'directional', intensity: Math.PI * 0.21, color: [1, 0.8, 0.45] },
    { name: 'Cool', type: 'point', color: [0.1, 0.62, 1], intensity: Math.PI * 3.6, range: 5.3 },
    { name: 'Warm', type: 'spot', color: [1, 0.3, 0.02], intensity: Math.PI * 2.4, range: 4,
      spot: { innerConeAngle: 0.21, outerConeAngle: 0.53 } },
  ];
  const lamp = (name, light, translation, rotation) => ({ name, translation, rotation, extensions: { [ext]: { light } } });
  doc.extensions = { [ext]: { lights } };
  doc.extensionsUsed = [ext];
  doc.extensionsRequired = [ext];
  doc.cameras = [{ name: 'Lens', type: 'perspective', perspective: { yfov: 38 * Math.PI / 180, znear: 0.01, zfar: 100 } }];
  const rig = doc.nodes.length;
  doc.scenes[0].nodes.push(rig, rig + 4);
  doc.nodes.push(
    { children: [rig + 1, rig + 2, rig + 3], translation: [0.05, 0.03, 0.25],
      rotation: [0, 0, Math.sin(0.3), Math.cos(0.3)], scale: [1, 1, 1.2] },
    lamp('Sun', 0, [0, 0, 0], [Math.sin(-0.37), 0, 0, Math.cos(-0.37)]),
    lamp('Fill', 1, [-1.1, 0.7, 1.1]),
    lamp('Key', 2, [0.5, -0.24, 1.15], [0, Math.sin(0.12), 0, Math.cos(0.12)]),
    { children: [rig + 5], translation: [0, 0, 3] },
    { name: 'Main', camera: 0, translation: [0, 0, 0.8] },
  );
  edit(doc, lights, rig);
  const json = Buffer.from(JSON.stringify(doc));
  const header = Buffer.from(bytes.subarray(0, 20));
  const chunk = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 32)]);
  const out = Buffer.concat([header, chunk, bytes.subarray(20 + offset)]);
  out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(chunk.length, 12);
  return out;
}

export const projectText = `input cabinet: Mesh = meshFile("set.glb")
input camera: View3D = viewFile("set.glb", "Main")
input rig: LightRig = lightsFile("set.glb")
fn frame() -> Scene3D {
    return scene3d([object3d("housing", cabinet, point3(0m, 0m, 0m))], camera, "#11111a").withLights(rig)
}
video Inspect { sequence [sceneShot(frame(), 1s)] }
export Inspect to "inspect.mp4" at 24fps
record Visit(tick: Int)
system update(state: Visit, keys: WorldInput) -> Visit { return Visit(state.tick + 1) }
fn draw(state: Visit) -> Scene3D {
    if state.tick < 2 {
        return scene3d([object3d("blank", box(1m, 1m, 1m), point3(0m, 0m, 0m))],
            orthographic(point3(0m, 0m, 4m), point3(0m, 0m, 0m), 3m))
    }
    return frame()
}
game Gallery { initial = Visit(0) step = update draw = draw tickRate = 12 }
export Gallery to "gallery.html"
input recorded = takeFile("takes/visit.take")
video Review { sequence [recorded.window(0s, 250ms)] }
export Review to "review.mp4" at 24fps
`;
