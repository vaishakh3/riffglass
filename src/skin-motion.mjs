// A single rest surface for software, the path tracer and both browser
// backends. Bind at rest so creases and automatic UVs follow the skin.
// Do none of this work when recording a tick or inspecting a camera.
export function createSkinMotion({ createGraphics, weights, skinPoint, solid, sampleMotion, jointTransforms, rigTransforms, triangleCount }) {
  let graphics;
  const surfaces = new WeakMap(), poses = new WeakMap();
  function prepare(mesh) {
    if (surfaces.has(mesh)) return surfaces.get(mesh);
    graphics ??= createGraphics();
    const { joints, blend } = mesh[0].skin;
    const byPoint = new Map();
    function influence(point) {
      const key = point.join(',');
      if (!byPoint.has(key)) byPoint.set(key, weights(joints, point, blend));
      return byPoint.get(key);
    }
    const geometry = mesh.map(part => {
      const { skin, smooth, bind, normals, ...base } = part;
      const faces = graphics.faces(part);
      const surface = normals ?? faces.map(face => face.normals ?? face.points.map(() => face.normal));
      const mapping = bind ?? faces.map(face => face.points.map(influence));
      const uvs = part.uvs ?? (faces[0]?.uvs && faces.map(face => face.primary ?? face.uvs));
      return { ...base, bind: mapping, normals: surface, ...(uvs && { uvs }) };
    });
    surfaces.set(mesh, geometry);
    return geometry;
  }

  // glTF linear-blend skinning rotates a normal or tangent by the weighted
  // linear map (w=0). Ignore translations and keep tangent handedness.
  function direction(v, influences, transforms) {
    const [x, y, z] = v;
    let a = 0, b = 0, c = 0;
    for (const [joint, weight] of influences) {
      const [m] = transforms[joint];
      a += (m[0] * x + m[1] * y + m[2] * z) * weight;
      b += (m[3] * x + m[4] * y + m[5] * z) * weight;
      c += (m[6] * x + m[7] * y + m[8] * z) * weight;
    }
    const length = Math.hypot(a, b, c);
    if (!(length > 1e-7)) return v;
    const turned = [a / length, b / length, c / length];
    if (v.length === 4) turned.push(v[3]);
    return turned;
  }

  function bend({ geometry, transforms }) {
    return geometry.map(part => {
      const { bind, normals, tangents, uvs, uvs1, polygons, ...base } = part;
      const triangles = [];
      const attributes = { normals: [], ...(tangents && { tangents: [] }), ...(uvs && { uvs: [] }), ...(uvs1 && { uvs1: [] }) };
      for (const [face, polygon] of graphics.faces(part).entries()) {
        const influences = bind[face];
        const moved = polygon.points.map((point, i) => skinPoint(point, influences[i], transforms));
        const lean = normals[face].map((v, i) => direction(v, influences[i], transforms));
        const along = tangents?.[face].map((v, i) => direction(v, influences[i], transforms));
        for (let i = 1; i + 1 < moved.length; i++) {
          triangles.push([moved[0], moved[i], moved[i + 1]]);
          attributes.normals.push([lean[0], lean[i], lean[i + 1]]);
          if (along) attributes.tangents.push([along[0], along[i], along[i + 1]]);
          if (uvs) attributes.uvs.push([uvs[face][0], uvs[face][i], uvs[face][i + 1]]);
          if (uvs1) attributes.uvs1.push([uvs1[face][0], uvs1[face][i], uvs1[face][i + 1]]);
        }
      }
      return solid(triangles, { ...base, ...attributes });
    });
  }

  function sample(rest, clip, seconds) {
    if (!poses.has(rest)) poses.set(rest, new Map());
    const cache = poses.get(rest);
    const key = `${clip.name}:${seconds}`;
    if (cache.has(key)) return cache.get(key);
    // Poses retain at most 65,536 posed triangles per character (or one
    // larger pose). The shared rest mesh persists for the life of the asset.
    const keep = Math.max(1, Math.min(64, Math.floor(65536 / triangleCount(rest))));
    if (cache.size >= keep) cache.delete(cache.keys().next().value);
    const skin = rest[0].skin;
    let palette, mesh;
    const value = {
      get geometry() { return prepare(rest); },
      get transforms() {
        return palette ??= skin.rig ? rigTransforms(skin, clip, seconds)
          : jointTransforms(skin.joints, sampleMotion(skin.joints, clip, seconds));
      },
      get mesh() { return mesh ??= bend(value); },
    };
    cache.set(key, value);
    return value;
  }

  return (rest, { clip, seconds }, from) => {
    let result;
    // A reflecting surface needs its moved positions to build the lens grid.
    return { rest, clip, seconds, from, mirror: rest.some(part => part.mirror), get pose() { return result ??= sample(rest, clip, seconds); } };
  };
}
