// A frozen, editable stage. Positions, rotations and the camera are in
// world space. Deformers have run, but a rigid mesh stays shared.
import { encodeGlbScene, graphics, linearColor } from './artifacts.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { core } from './project.mjs';

const radians = Math.PI / 180;
const negate = axis => axis.map(n => -n);
const origin = [0, 0, 0];
const punctual = 'KHR_lights_punctual';

// glTF cameras and spots face -Z. Choose the largest component of the
// quaternion as divisor so that half turns and top views are well defined.
function orientation(view) {
  const { right: [a, d, g], up: [b, e, h], forward } = graphics.cameraBasis(view);
  const [c, f, i] = negate(forward);
  const trace = a + e + i;
  const q = trace > 0 ? [h - f, c - g, d - b, 1 + trace] :
    a > e && a > i ? [1 + a - e - i, b + d, c + g, h - f] :
      e > i ? [b + d, 1 - a + e - i, f + h, c - g] : [c + g, f + h, 1 - a - e + i, d - b];
  const length = Math.hypot(...q);
  return q.map(value => value / length);
}

function camera(view, aspectRatio) {
  const lens = { znear: 0.05, zfar: 50000 };
  if (view.mode === 'perspective') {
    return { type: view.mode, perspective: { yfov: view.size * radians, aspectRatio, ...lens } };
  }
  return { type: view.mode, orthographic: { xmag: view.size * aspectRatio / 2, ymag: view.size / 2, ...lens } };
}

export function stageForGlb(scene, width, height) {
  if (scene?.kind !== 'scene3d' || !scene.objects.length) {
    throw new Diagnostic('RG405', 'Choose one 3D shot or stage recording with visible objects and no picture layers for GLB.');
  }
  if (![width, height].every(side => Number.isInteger(side) && side >= 1 && side <= 8192)) {
    throw new Diagnostic('RG405', 'Choose a width and height from 1 to 8192 pixels.');
  }
  const { view, light } = scene;
  const models = [], nodes = [], lights = [];
  const seen = new Map();
  const omitted = new Set(['background', 'sound']);
  let triangles = 0, storedTriangles = 0;
  for (const object of scene.objects) {
    const mesh = object.instance?.mesh ?? object.mesh;
    const count = core.triangleCount(mesh);
    triangles += count;
    if (!seen.has(mesh)) {
      storedTriangles += count;
      seen.set(mesh, models.length);
      models.push({ name: object.id, mesh });
      if (mesh.some(part => part.mirror)) omitted.add('mirror and water shading');
    }
    const rotation = core.rotation(object.yaw, object.instance?.spin);
    nodes.push({
      name: object.id, mesh: seen.get(mesh), translation: object.position,
      rotation, scale: [object.scale, object.scale, object.scale],
    });
  }

  const names = new Set(nodes.map(node => node.name));
  function unique(base) {
    let value = base;
    for (let i = 2; names.has(value); i++) value = base + '-' + i;
    names.add(value);
    return value;
  }
  const name = unique('Camera');
  const cameras = [{ name, ...camera(view, width / height) }];
  nodes.push({ name, camera: 0, translation: view.eye, rotation: orientation(view) });

  function lamp(label, source, at, toward) {
    const name = unique(label);
    nodes.push({
      name, ...(at && { translation: at }),
      ...(toward && { rotation: orientation({ eye: origin, target: toward }) }),
      extensions: { [punctual]: { light: lights.length } },
    });
    lights.push({ name, ...source });
  }
  if (light?.sunStrength > 0) {
    lamp('Sun', { type: 'directional', color: linearColor(light.sun), intensity: light.sunStrength * Math.PI }, undefined, negate(light.toSun));
  }
  for (const { at, toward, strength, color, reach, angle, soft } of light?.lamps ?? []) {
    // glTF requires a strictly positive penumbra even for hard edges.
    const outerConeAngle = angle * radians;
    const spot = toward && { outerConeAngle, innerConeAngle: outerConeAngle * (1 - Math.max(soft, 1e-6)) };
    lamp(spot ? 'Spot' : 'Point', {
      type: spot ? 'spot' : 'point', color: linearColor(color), intensity: strength * Math.PI, range: reach,
      ...(spot && { spot }),
    }, at, toward);
  }
  if (!light) omitted.add('preview shading');
  if (light?.skyStrength || light?.ground || light?.image) omitted.add('environment lighting');
  if (light?.fog) omitted.add('fog');
  if (light?.shadows || light?.lamps?.some(lamp => lamp.shadows)) omitted.add('shadow settings');
  if (light?.bloom || light?.tone || light?.exposure) omitted.add('display effects');
  if (view.lens) omitted.add('depth of field');
  if (scene.tracing) omitted.add('path tracing settings');
  if (scene.caption || scene.timedSubtitle) omitted.add('captions');
  const description = {
    units: 'meters', coordinates: 'right-handed-y-up', objects: scene.objects.length,
    meshes: models.length, triangles, storedTriangles, camera: name, lights: lights.length,
    omitted: [...omitted],
  };
  const extras = { riffglass: { background: scene.background, ...description } };
  return { description, encode: copyright => encodeGlbScene({ models, nodes, cameras, lights, extras }, copyright) };
}
