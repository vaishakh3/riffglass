// Offline color passes have rest meshes plus joint palettes and instance
// quaternions. The lens filter needs a depth silhouette in the *same*
// pose. Expand positions only, once per pose, for the five depth probes.
// The page has the original rest geometry, so no vertices cross the wire.
export function lensGeometry(scene, graphics, skinPoint) {
  if (!scene.view.lens || scene.view.lens.raw) return scene;
  const cache = new Map();
  function localMesh(object) {
    const { spin, morph } = object;
    const pose = morph ? object.actor?.drawPose : object.actor?.pose;
    if (!pose && !spin && !morph) return object.mesh;
    const source = pose ?? morph?.rest ?? object.mesh;
    if (!cache.has(source)) cache.set(source, new Map());
    const variants = cache.get(source);
    const key = morph ? [spin, ...morph.amounts].join('|') : spin?.join();
    if (variants.has(key)) return variants.get(key);

    const rotate = spin && (([a, b, c]) => {
      const [x, y, z, w] = spin;
      const u = 2 * (y * c - z * b), v = 2 * (z * a - x * c), s = 2 * (x * b - y * a);
      return [a + w * u + y * s - z * v, b + w * v + z * u - x * s, c + w * s + x * v - y * u];
    });
    const mesh = (pose?.geometry ?? source).map(part => {
      const polygons = [];
      const moves = morph && part.shapes && morph.amounts.map(([name, weight]) =>
        [part.shapes.find(s => s.name === name)?.moves, weight]).filter(([positions, weight]) => positions && weight);
      for (const [face, { points }] of graphics.faces(part).entries()) {
        let moved = points;
        if (moves?.length) moved = points.map((p, i) => p.map((value, axis) => {
          for (const [positions, weight] of moves) value += positions[face][i][axis] * weight;
          return value;
        }));
        if (pose) moved = moved.map((p, i) => skinPoint(p, part.bind[face][i], pose.transforms));
        if (rotate) moved = moved.map(rotate);
        // A deformed polygon need not be planar. Use the same fan as the
        // GPU index buffer so back-face tests follow the bent surface.
        if (pose || morph) {
          for (let i = 1; i + 1 < moved.length; i++) polygons.push([moved[0], moved[i], moved[i + 1]]);
        } else polygons.push(moved);
      }
      return { kind: 'solid', center: [0, 0, 0], size: part.size, polygons,
        opacity: part.opacity, doubleSided: part.doubleSided };
    });
    variants.set(key, mesh);
    return mesh;
  }

  return { ...scene, objects: scene.objects.map(object => ({
    mesh: localMesh(object), yaw: object.yaw, position: object.position, scale: object.scale,
  })) };
}
