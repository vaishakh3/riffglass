// A subdivision edge is linear, with a separate pair of UVs for each chart.
// Weld positions (including across material boundaries), never UVs. Average
// vertex normals and UV-dependent offsets by the corner angles so a fan
// triangulation of a large planar face cannot bias one of its corners.
export function fieldGeometry(mesh, amount, channels, steps, seconds, {
  fields, graphics, triangleCount, solid, charge, fault, loc,
}) {
  const reject = message => fault('RG302', message, loc);
  if (mesh.some(part => part.skin || part.shapes || part.waves)) reject('Displace a mesh before adding a skin, shapes or waves.');
  if (!(Math.abs(amount) <= 1000)) reject('A deformation amount must be within ±1000m.');
  if (!(steps >= 0 && steps <= 4)) reject('Use 0 to 4 subdivision steps for a deformation.');
  if (!(seconds >= 0 && seconds <= 3600)) reject('Sample a deformation between 0s and 3600s.');
  const total = triangleCount(mesh) * 4 ** steps;
  if (total > 131072) reject(`This deformation needs ${total} triangles. Reduce subdivisions to fit 131,072.`);
  const normalOnly = channels.length === 1;
  const color = normalOnly ? [channels[0], channels[0], channels[0]] : channels;
  const program = fields.compile({ color }, loc);
  if (program.code.some(([op]) => op === 'facing')) reject('A deformation has no camera. Replace facing with a position, normal, time or UV.');
  const uv = program.code.some(([op]) => op === 'u' || op === 'v');
  charge(total + Math.ceil(total * program.code.length * (uv ? 3 : 1) / 32), loc);
  const sample = fields.sampler(program);
  const points = new Map();
  const minus = (a, b) => a.map((v, i) => v - b[i]);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = ([x, y, z], [u, v, w]) => [y * w - z * v, z * u - x * w, x * v - y * u];
  const middle = (a, b) => a.map((v, i) => (v + b[i]) / 2);
  const split = (a, b) => ({ p: middle(a.p, b.p), map: middle(a.map, b.map), second: a.second && middle(a.second, b.second),
    color: a.color && middle(a.color, b.color) });
  function corner(item, left, right) {
    const { p, map } = item;
    const key = p.map(v => Math.round(v * 1e8)).join();
    let vertex = points.get(key);
    if (!vertex) {
      vertex = { p, normal: [0, 0, 0], maps: uv ? [] : undefined };
      points.set(key, vertex);
    }
    const a = minus(left.p, p), b = minus(right.p, p), area = cross(a, b);
    const length = Math.hypot(...area);
    if (!(length > 1e-18)) reject('Cannot deform a triangle with coincident or collinear corners.');
    const angle = Math.atan2(length, dot(a, b));
    for (let i = 0; i < 3; i++) vertex.normal[i] += area[i] * (angle / length);
    if (uv) vertex.maps.push([map, angle]);
    return vertex;
  }

  const parts = [];
  for (const part of mesh) {
    const triangles = [];
    function triangle(a, b, c, level) {
      if (level) {
        const ab = split(a, b), bc = split(b, c), ca = split(c, a);
        triangle(a, ab, ca, level - 1);
        triangle(ab, b, bc, level - 1);
        triangle(ca, bc, c, level - 1);
        triangle(ab, bc, ca, level - 1);
        return;
      }
      triangles.push({ vertices: [corner(a, b, c), corner(b, c, a), corner(c, a, b)],
        color: a.color && [a.color, b.color, c.color],
        map: [a.map, b.map, c.map], second: a.second && [a.second, b.second, c.second] });
    }
    for (const [face, { points, uvs, primary }] of graphics.faces(part, true).entries()) {
      const corners = points.map((p, i) => ({ p, map: (primary ?? uvs)[i], second: part.uvs1?.[face][i], color: part.colors?.[face][i] }));
      for (let i = 2; i < corners.length; i++) triangle(corners[0], corners[i - 1], corners[i], steps);
    }
    const { sides, polygons, normals, tangents, uvs, uvs1, colors, ...base } = part;
    if (base.key && triangles.length > 4096) reject('Keep each named part within 4,096 triangles after deformation.');
    if (!uvs) base.wrapped = true;
    for (let first = 0; first < triangles.length; first += 4096) {
      parts.push({ base, faces: triangles.slice(first, first + 4096) });
    }
  }
  if (parts.length > 512) reject('A deformation can produce up to 512 parts.');

  for (const vertex of points.values()) {
    const { p, normal, maps } = vertex;
    const length = Math.hypot(...normal);
    const n = length > 1e-10 ? normal.map(v => v / length) : [0, 0, 0];
    let value;
    if (!uv) value = sample(0, 0, seconds, p, n, 1, true);
    else {
      value = [0, 0, 0];
      let sum = 0;
      for (const [[u, v], angle] of maps) {
        const delta = sample(u, v, seconds, p, n, 1, true);
        for (let i = 0; i < 3; i++) value[i] += delta[i] * angle;
        sum += angle;
      }
      value = value.map(v => v / sum);
    }
    vertex.moved = p.map((v, i) => v + amount * (normalOnly ? value[0] * n[i] : value[i]));
  }
  return parts.map(({ base, faces }) => {
    const triangles = faces.map(({ vertices }) => {
      const [a, b, c] = vertices.map(v => v.moved);
      if (!(Math.hypot(...cross(minus(b, a), minus(c, a))) > 1e-18)) reject('A deformation collapsed a triangle. Change the field or reduce the amount.');
      return [a, b, c];
    });
    return solid(triangles, { ...base, uvs: faces.map(face => face.map),
      ...(faces[0].color && { colors: faces.map(face => face.color) }),
      ...(faces[0].second && { uvs1: faces.map(face => face.second) }) });
  });
}
