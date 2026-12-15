import { isDeepStrictEqual } from 'node:util';
import { Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { graphics } from '../../../src/artifacts.mjs';
import { core, hash } from '../../../src/project.mjs';

// Keep sub-micrometre geometry changes visible without depending on the last
// bit of a translated vertex. Ignore source order, names and mesh identities.
const rounded = n => Math.round(n * 1e9) / 1e9;
const digest = value => hash(JSON.stringify(value, (_key, v) => {
  if (typeof v === 'bigint') return String(v);
  if (typeof v === 'number') return rounded(v);
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    return Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]));
  }
  return v;
}));

// A color-only revision may split a row into named primitives or reorder
// declarations. Tie every finish to the world-space geometry it belongs to.
export function signatures(mesh, prepared, errors) {
  const geometry = [], finishes = [];
  for (const part of mesh) {
    const faces = graphics.faces(part);
    const body = digest(faces.map(f => f.points));
    geometry.push(body);
    finishes.push(digest([body, part.material, part.doubleSided, part.opacity, part.colors, part.mirror,
      faces.map(f => f.normals ?? f.normal)]));
  }
  const shot = [], unchanged = new WeakMap();
  for (let frame = 0; frame < prepared.last; frame++) {
    const { objects, ...scene } = prepared.timeline.sample(core.frameTime(frame, prepared.fps));
    // The pilot's five pixel samples all fall on even frames. Catch extra
    // revolutions and off-sample deviations on this new track as well.
    const actor = objects?.[0];
    if (actor && !unchanged.has(actor.mesh)) unchanged.set(actor.mesh, isDeepStrictEqual(mesh, actor.mesh));
    const expected = 360 * frame / prepared.last;
    if (objects?.length !== 1 || actor.id !== 'product' || !unchanged.get(actor.mesh) ||
        !actor.position.every(v => Math.abs(v) <= 1e-7) || Math.abs(actor.scale - 1) > 1e-7 ||
        Math.abs((actor.yaw - expected + 540) % 360 - 180) > 1 ||
        (frame && !isDeepStrictEqual(shot[0][0].view, scene.view))) {
      errors.push(`Frame ${frame} must show the unchanged model at the expected yaw with a fixed camera.`);
      break;
    }
    const { id, position, yaw, scale } = actor;
    shot.push([scene, { id, position, yaw, scale }]);
  }
  return { geometry: digest(geometry.sort()), finishes: digest(finishes.sort()), shot: digest(shot) };
}

export function revisionErrors(parent, current) {
  const errors = [];
  if (parent.geometry !== current.geometry) errors.push('Preserve every original surface and placement.');
  else if (parent.finishes !== current.finishes) errors.push('Preserve surface finishes when repainting.');
  if (parent.shot !== current.shot) errors.push('Preserve the original shot, lighting, backdrop and motion.');
  return errors;
}

// Supplement the pilot's validator, global bounds, counts and palette with
// position-to-color correspondence. Preserve duplicate triangle multiplicity,
// allowing reordered parts, indices, primitives and cyclic starting corners.
function triangle(color, a, b, c) {
  const positions = [a, b, c].map(p => p.map(Math.fround).join(','));
  const cycles = positions.map((_, i) => positions.slice(i).concat(positions.slice(0, i)).join('/'));
  return color.toLowerCase() + '/' + cycles.sort()[0];
}

export async function verifyPaint(bytes, mesh) {
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  const expected = [], actual = [];
  for (const part of mesh) {
    for (const { points } of graphics.faces(part)) {
      for (let i = 2; i < points.length; i++) {
        expected.push(triangle(part.color, points[0], points[i - 1], points[i]));
      }
    }
  }
  scene.updateMatrixWorld(true);
  scene.traverse(node => {
    if (!node.isMesh) return;
    const pos = node.geometry.getAttribute('position'), indices = node.geometry.index;
    const color = '#' + node.material.color.getHexString();
    const point = i => new Vector3().fromBufferAttribute(pos, indices ? indices.getX(i) : i)
      .applyMatrix4(node.matrixWorld).toArray();
    for (let i = 0; i < (indices ?? pos).count; i += 3) {
      actual.push(triangle(color, point(i), point(i + 1), point(i + 2)));
    }
  });
  const painted = hash(expected.sort().join('\n'));
  if (hash(actual.sort().join('\n')) !== painted) throw Error('GLB triangle positions or assigned base colors changed on import.');
  return painted;
}
