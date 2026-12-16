// Optional CPU diagnostic for the presenter. Compare the three tangent
// frames at identical visible surface points with identical map samples.
import assert from 'node:assert/strict';
import { ClampToEdgeWrapping, DoubleSide, FrontSide, LinearFilter, Matrix4, NearestFilter,
  Quaternion, RepeatWrapping, TangentSpaceNormalMap, Vector2, Vector3 } from 'three';
import { morphTangents } from '../../../docs/examples/three-tangents.mjs';
import { graphics } from '../../../src/artifacts.mjs';

export async function normalMapAudit(gltf) {
  const preview = await morphTangents(gltf, { attach: false });
  return (json, width, height, axis) => visibleNormals(json, width, height, axis, preview());
}

function texture(mesh) {
  const { normalMap: map, normalScale, normalMapType } = mesh.material;
  if (!map) return;
  const { width, height, data: decoded } = map.image;
  assert.ok(normalMapType === TangentSpaceNormalMap && !map.flipY && decoded?.length === width * height * 4);
  assert.ok(map.wrapS === map.wrapT && [ClampToEdgeWrapping, RepeatWrapping].includes(map.wrapS));
  assert.ok([LinearFilter, NearestFilter].includes(map.magFilter));
  const uv = mesh.geometry.attributes[map.channel ? 'uv' + map.channel : 'uv'];
  assert.ok(uv, 'Missing normal map UVs');
  if (map.matrixAutoUpdate) map.updateMatrix();
  const image = { width, height, decoded }, rgb = [0, 0, 0];
  const part = { soft: map.magFilter === LinearFilter, repeat: map.wrapS === RepeatWrapping && [1, 1] };
  return {
    uv,
    sample(coord, out) {
      coord.applyMatrix3(map.matrix);
      graphics.sampleMap(rgb, image, coord.x, coord.y, part, 'normalMap');
      return out.set((rgb[0] / 127.5 - 1) * normalScale.x, (rgb[1] / 127.5 - 1) * normalScale.y, rgb[2] / 127.5 - 1);
    },
  };
}

function frame() {
  return { n: new Vector3(), t: new Vector3(), b: new Vector3() };
}

function corner() {
  return { p: new Vector3(), uv: new Vector2(), sdk: frame(), stock: frame(), assisted: frame() };
}

const degrees = (a, b) => a.angleTo(b) * 180 / Math.PI;
function stats() {
  return { validPixels: 0, invalidPixels: 0, meanDegrees: 0, maxDegrees: 0, overOneDegree: 0 };
}
function tally(s, angle) {
  if (!Number.isFinite(angle)) { s.invalidPixels++; return; }
  s.validPixels++;
  s.meanDegrees += (angle - s.meanDegrees) / s.validPixels;
  s.maxDegrees = Math.max(s.maxDegrees, angle);
  if (angle > 1) s.overOneDegree++;
}

export function visibleNormals(json, width, height, axis, corrected) {
  assert.ok(width * height <= 2 ** 21, 'Use a presenter capture up to 2,097,152 pixels');
  const camera = json.nodes.find(node => node.camera === 0), lens = json.cameras[0].perspective;
  assert.ok(camera && lens && Math.abs(lens.aspectRatio - width / height) < 1e-6);
  const view = new Matrix4().compose(new Vector3(...camera.translation),
    new Quaternion(...camera.rotation), new Vector3(1, 1, 1)).invert();
  const focal = height / (2 * Math.tan(lens.yfov / 2));
  const depth = new Float64Array(width * height), owner = new Uint32Array(depth.length);
  const stock = new Float64Array(depth.length), assisted = new Float64Array(depth.length);
  const entries = [null], a = corner(), b = corner(), c = corner();
  const texel = new Vector3(), coord = new Vector2(), normal = new Vector3(), sdk = new Vector3();
  const basis = frame(), columns = ['n', 't', 'b'];

  // Three r187 WebGL computes B at each vertex. The fragment shader
  // normalizes all three interpolated columns separately. A double-sided
  // back face negates all three on both sides of the comparison.
  function shade(out, u, v, w, x, y, z) {
    for (const key of columns) {
      if (!u[key].lengthSq() || !v[key].lengthSq() || !w[key].lengthSq()) return false;
      const value = basis[key].copy(u[key]).multiplyScalar(x).addScaledVector(v[key], y).addScaledVector(w[key], z);
      if (!value.lengthSq()) return false;
      value.normalize();
    }
    out.copy(basis.n).multiplyScalar(texel.z).addScaledVector(basis.t, texel.x).addScaledVector(basis.b, texel.y);
    return out.lengthSq() > 0;
  }

  function add(name, mesh, indices, world, positions, normals, tangents) {
    const { material, geometry } = mesh;
    assert.ok(!material.transparent && !material.alphaTest && !material.transmission &&
      [FrontSide, DoubleSide].includes(material.side), 'Expected opaque presenter materials');
    const attribute = corrected.get(mesh), map = attribute && texture(mesh);
    const id = attribute ? entries.length : 0;
    const raw = { corners: indices.length, maxDegrees: 0, overOneDegree: 0, signChanges: 0 };
    if (id) entries.push([name, { visiblePixels: 0, assistedTangents: raw, normalMap: !!map,
      ...(map && { stock: stats(), assisted: stats() }) }]);
    const toEye = new Matrix4().multiplyMatrices(view, world);

    function vertex(v, k) {
      const j = indices[k];
      const p = v.p.fromArray(positions, j * 3).applyMatrix4(toEye);
      assert.ok(-p.z >= lens.znear && -p.z <= lens.zfar, 'Presenter requires depth clipping');
      v.inv = -1 / p.z;
      v.x = width / 2 + focal * p.x * v.inv;
      v.y = height / 2 + focal * p.y * v.inv;
      if (!attribute) return;
      const i = geometry.index.getX(k), hand = tangents[j * 4 + 3];
      v.sdk.t.fromArray(tangents, j * 4).transformDirection(world);
      v.assisted.t.copy(axis(mesh, i, 'tangent', attribute));
      const angle = degrees(v.sdk.t, v.assisted.t);
      raw.maxDegrees = Math.max(raw.maxDegrees, angle);
      if (angle > 1) raw.overOneDegree++;
      if (attribute.getW(i) !== hand) raw.signChanges++;
      if (!map) return;
      v.uv.fromBufferAttribute(map.uv, i);
      v.sdk.n.fromArray(normals, j * 3).transformDirection(world);
      v.stock.n.copy(axis(mesh, i, 'normal'));
      v.assisted.n.copy(v.stock.n);
      v.stock.t.copy(axis(mesh, i, 'tangent'));
      v.sdk.b.crossVectors(v.sdk.n, v.sdk.t).normalize().multiplyScalar(hand);
      v.stock.b.crossVectors(v.stock.n, v.stock.t).normalize().multiplyScalar(geometry.attributes.tangent.getW(i));
      v.assisted.b.crossVectors(v.assisted.n, v.assisted.t).normalize().multiplyScalar(attribute.getW(i));
    }

    for (let k = 0; k < indices.length; k += 3) {
      vertex(a, k);
      vertex(b, k + 1);
      vertex(c, k + 2);
      const bx = b.x - a.x, by = b.y - a.y, cx = c.x - a.x, cy = c.y - a.y;
      const area = bx * cy - by * cx;
      if (!area || (area < 0 && material.side === FrontSide)) continue;
      const left = Math.max(0, Math.ceil(Math.min(a.x, b.x, c.x) - 0.5));
      const right = Math.min(width - 1, Math.floor(Math.max(a.x, b.x, c.x) - 0.5));
      const low = Math.max(0, Math.ceil(Math.min(a.y, b.y, c.y) - 0.5));
      const high = Math.min(height - 1, Math.floor(Math.max(a.y, b.y, c.y) - 0.5));
      for (let row = low; row <= high; row++) for (let col = left; col <= right; col++) {
        const dx = col + 0.5 - a.x, dy = row + 0.5 - a.y;
        const v = (dx * cy - dy * cx) / area, w = (bx * dy - by * dx) / area, u = 1 - v - w;
        if (Math.min(u, v, w) < 0) continue;
        const inv = u * a.inv + v * b.inv + w * c.inv, p = row * width + col;
        if (inv <= depth[p]) continue;
        depth[p] = inv;
        owner[p] = id; // Every opaque part occludes, even without a normal map.
        if (!map) continue;
        const x = u * a.inv / inv, y = v * b.inv / inv, z = w * c.inv / inv;
        map.sample(coord.copy(a.uv).multiplyScalar(x).addScaledVector(b.uv, y).addScaledVector(c.uv, z), texel);
        const ok = shade(sdk, a.sdk, b.sdk, c.sdk, x, y, z);
        stock[p] = ok && shade(normal, a.stock, b.stock, c.stock, x, y, z) ? degrees(sdk, normal) : NaN;
        assisted[p] = ok && shade(normal, a.assisted, b.assisted, c.assisted, x, y, z) ? degrees(sdk, normal) : NaN;
      }
    }
  }

  function report() {
    assert.equal(entries.length - 1, corrected.size);
    let coveredPixels = 0;
    for (let p = 0; p < owner.length; p++) {
      if (depth[p]) coveredPixels++;
      if (!owner[p]) continue;
      const [, part] = entries[owner[p]];
      part.visiblePixels++;
      if (part.normalMap) {
        tally(part.stock, stock[p]);
        tally(part.assisted, assisted[p]);
      }
    }
    for (const [, part] of entries.slice(1)) if (part.normalMap) {
      for (const s of [part.stock, part.assisted]) if (!s.validPixels) s.meanDegrees = s.maxDegrees = null;
    }
    return { width, height, coveredPixels, parts: Object.fromEntries(entries.slice(1)) };
  }
  return { add, report };
}
