// Check contact at subframe intervals in the closed volumes used by the
// renderer. Retain topology and update only the vertex positions on a beat.
import { BufferAttribute, BufferGeometry, Matrix4 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';

const identity = new Matrix4();
function surface({ polygons, center, shapes }) {
  const positions = new Float32Array(polygons.length * 9);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  function update(weights) {
    let i = 0;
    for (let f = 0; f < polygons.length; f++) {
      const face = polygons[f];
      if (face.length !== 3) throw new Error('Expected triangular wing, leg and body panels.');
      for (let c = 0; c < 3; c++) for (let d = 0; d < 3; d++) {
        let value = face[c][d] + center[d];
        if (shapes) for (const shape of shapes) value += shape.moves[f][c][d] * (weights[shape.name] ?? 0);
        positions[i++] = value;
      }
    }
    geometry.computeBoundingBox();
    geometry.boundsTree?.refit();
  }
  update({});
  geometry.boundsTree = new MeshBVH(geometry, { indirect: true });
  return { geometry, update, meets: other => geometry.boundsTree.intersectsGeometry(other.geometry, identity) };
}

export function wingContacts(mesh) {
  const thorax = surface(mesh[6]);
  const movable = [];
  const sides = [0, 1].map(side => {
    const fore = surface(mesh[side]);
    const rear = surface(mesh[2 + 2 * side]);
    const tail = surface(mesh[3 + 2 * side]);
    movable.push(fore, rear, tail);
    // Each side finishes with the three legs, after the eye and antenna.
    const end = 7 + (side + 1) * (mesh.length - 7) / 2;
    const legs = mesh.slice(end - 3, end).map(surface);
    return { fore, rear, tail, legs };
  });
  return weights => {
    for (const part of movable) part.update(weights);
    for (const { fore, rear, tail, legs } of sides) {
      if (!fore.meets(thorax) || !rear.meets(thorax)) return 'detached hinge';
      if (!tail.meets(rear)) return 'detached streamer';
      if (fore.meets(rear) || fore.meets(tail)) return 'crossed wings';
      if (legs.some(leg => fore.meets(leg) || rear.meets(leg) || tail.meets(leg))) return 'wing through leg';
    }
    const [a, b] = sides;
    if (a.fore.meets(b.fore) || a.rear.meets(b.rear)) return 'wings crossed the body';
  };
}
