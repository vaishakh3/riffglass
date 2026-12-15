// Optional layout for modelGlb(). The compact build and stage writer
// continue to share one vertex table across all surfaces of a model.
function limits(values, stride) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < values.length; i += stride) {
    for (let c = 0; c < 3; c++) {
      min[c] = Math.min(min[c], values[i + c]);
      max[c] = Math.max(max[c], values[i + c]);
    }
  }
  return { min, max };
}

// Retain the final per-corner shading and deformation basis. Regenerating
// tangents or normals after the split could introduce seams at part edges.
function partBuffers(data, groups, first, sameWinding) {
  const vertices = new Map();
  for (const { indices } of groups) for (const index of indices) {
    if (!vertices.has(index)) vertices.set(index, vertices.size);
  }
  const Index = vertices.size <= 65535 ? Uint16Array : Uint32Array;
  const rows = Array.from(vertices.keys());
  function copy(source, width) {
    if (!source) return;
    const result = new source.constructor(rows.length * width);
    let dest = 0;
    for (const row of rows) {
      for (let i = 0; i < width; i++) result[dest++] = source[row * width + i];
    }
    return result;
  }

  const basis = groups.some(g => g.normalMap || g.storedBasis);
  const secondary = groups.some(g => g.secondary);
  const mapped = secondary || groups.some(g => g.texture || g.normalMap || g.surfaceMap || g.glowMap ||
    g.shadeMap || g.unwrapped || g.material?.anisotropy);
  const local = {
    groups: groups.map(group => ({ ...group, indices: Index.from(group.indices, index => vertices.get(index)) })),
    normals: copy(data.normals, 3), colors: copy(data.colors, 4),
    uvs: mapped && copy(data.uvs, 2), uvs1: secondary && copy(data.uvs1, 2),
    tangents: basis && copy(data.tangents, 4), quantization: data.quantization,
    joints: copy(data.joints, 4), weights: copy(data.weights, 4),
    // The first call writes the shared skeleton, bind matrices and animation samplers.
    skin: first && data.skin, shapeClips: first && data.shapeClips,
    shapes: data.shapes?.map(shape => ({
      name: shape.name, positions: copy(shape.positions, 3), normals: copy(shape.normals, 3),
      tangents: basis && copy(shape.tangents, 3),
    })),
  };
  if (data.grid) {
    // Move the origin by whole grid steps. Keep the original, tested
    // quantization error, signed range, scale and triangle winding.
    const { scale, center } = data.grid;
    const coordinates = copy(data.grid.coordinates, 4);
    const { min, max } = limits(coordinates, 4);
    const offset = min.map((x, i) => Math.round((x + max[i]) / 2));
    for (let i = 0; i < coordinates.length; i += 4) {
      for (let c = 0; c < 3; c++) coordinates[i + c] -= offset[c];
    }
    local.grid = { coordinates, scale,
      center: center.map((x, i) => x + scale[i] * offset[i] / 32767),
      low: min.map((x, i) => x - offset[i]), high: max.map((x, i) => x - offset[i]),
    };
  } else {
    const positions = copy(data.positions, 3);
    const { min, max } = limits(positions, 3);
    Object.assign(local, { positions, min, max });
    // Skinning maps bind coordinates to world space. A quantized file
    // that fell back to floats must keep its zero-error positions.
    if (!data.skin && !data.quantization) {
      const pivot = min.map((x, i) => (x + max[i]) / 2);
      const centered = positions.map((x, i) => x - pivot[i % 3]);
      if (sameWinding(positions, centered, 3, local.groups)) {
        Object.assign(local, { pivot, positions: centered }, limits(centered, 3));
      }
    }
  }
  return local;
}

export function editableModel(data, name, write, sameWinding) {
  const parts = new Map();
  for (const group of data.groups) {
    if (!parts.has(group.key)) parts.set(group.key, []);
    parts.get(group.key).push(group);
  }
  const folders = new Map();
  const meshNodes = [];
  // Three.js removes slashes from node names when resolving animation
  // tracks. Keep display names disjoint from joints and other parts
  // after that step. The full authored key remains in extras.
  const used = new Set([name, ...Object.getOwnPropertyNames(Object.prototype)]);
  function label(key) {
    const simple = key.replaceAll('/', '');
    if (used.has(simple)) return key + ' (part ' + (meshNodes.length + 1) + ')';
    used.add(simple);
    return key;
  }
  let model;
  function parent(prefix) {
    if (!prefix) return 0;
    if (!folders.has(prefix)) {
      const owner = parent(prefix.substring(0, prefix.lastIndexOf('/')));
      const node = model.nodes.push({
        name: prefix + ' (group)', extras: { riffglassNamespace: prefix }, children: [],
      }) - 1;
      folders.set(prefix, node);
      model.nodes[owner].children.push(node);
    }
    return folders.get(prefix);
  }

  for (const [key, groups] of parts) {
    const first = !model;
    const local = partBuffers(data, groups, first, sameWinding);
    const piece = write(local);
    // Include the generated skeleton and any imported transform holders.
    if (first) for (const other of piece.nodes.slice(1)) used.add(other.name);
    const node = piece.nodes[0], mesh = piece.meshes[0];
    node.name = key ? label(key) : name + ' (unnamed)';
    // A loader may produce one child per material and call them x_1,
    // x_2, ... . Those can be actual IDs in a repeated assembly.
    mesh.name = data.shapes ? node.name + ' (geometry)' : node.name;
    if (key) {
      node.extras = { riffglassPart: key };
      // Blender may put a combined skin/shape node's properties on a
      // helper empty. Keep the ID with the mesh data through that edit.
      if (data.skin && data.shapes) mesh.extras.riffglassMeshPart = key;
    }
    if (local.pivot) node.translation = local.pivot;
    if (first) {
      model = piece;
      if (!data.skin) {
        model.nodes[0] = { name, children: [] };
      }
    } else {
      node.mesh = model.meshes.push(mesh) - 1;
    }
    if (data.skin) {
      // A glTF skin ignores all parent transforms. Each bound mesh must
      // remain an untransformed root, sharing the original joint tree.
      node.skin = 0;
      if (first) meshNodes.push(0);
      else {
        const index = model.nodes.push(node) - 1;
        model.roots.push(index);
        meshNodes.push(index);
      }
    } else {
      const owner = parent(key?.substring(0, key.lastIndexOf('/')));
      const index = model.nodes.push(node) - 1;
      model.nodes[owner].children.push(index);
      meshNodes.push(index);
    }
  }

  // One weights channel per mesh. Reuse the sampler, including cubic
  // tangents, and leave any joint channels on their original nodes.
  for (const animation of model.animations ?? []) {
    animation.channels = animation.channels.flatMap(channel => channel.target.path === 'weights'
      ? meshNodes.map(node => ({ sampler: channel.sampler, target: { node, path: 'weights' } }))
      : [channel]);
  }
  return model;
}
