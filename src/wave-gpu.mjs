// Optional presentation of a waved horizontal surface. The CPU solver
// remains authoritative for floaters, collision, recorded poses and export.
// Shipped as source in offline pages, with both time helpers from waves.mjs.
export function createGPUWaves(device, waterGrid, waterPulses) {
  const { queue } = device;
  const { COPY_DST, COPY_SRC, UNIFORM, STORAGE } = GPUBufferUsage;
  const batch = 128;
  const spacing = device.limits.minUniformBufferOffsetAlignment;
  const maxSteps = 8192;
  const base = `
struct Sheet {
  grid: vec2u, count: u32, stride: u32,
  extent: vec2f, cell: f32, hold: f32,
  between: f32, plain: f32, waves: u32, parts: u32,
}
@group(0) @binding(0) var<uniform> sheet: Sheet;
`;
  const stepCode = base + `
// Each cell carries this height and its immediate predecessor.
// Reflecting walls repeat the boundary value outside the domain.
struct Step { begin: u32, end: u32, lift: f32, pad: f32 }
@group(0) @binding(1) var<storage, read> inputGrid: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> outputGrid: array<vec2f>;
@group(0) @binding(3) var<storage, read> pulses: array<vec4f>;
@group(0) @binding(4) var<uniform> task: Step;
@compute @workgroup_size(8, 8)
fn advance(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= sheet.grid)) { return; }
  let width = sheet.grid.x;
  let at = id.y * width + id.x;
  let up = select(width, 0u, id.y == 0u);
  let down = select(width, 0u, id.y + 1u == sheet.grid.y);
  let left = min(id.x, 1u);
  let right = min(width - 1u - id.x, 1u);
  let center = inputGrid[at];
  let adjacent = inputGrid[at - up] + inputGrid[at + down] + inputGrid[at - left] + inputGrid[at + right];
  var next = (adjacent.x * 0.5 - center.y) * sheet.hold;
  if (sheet.plain == 0.0) {
    let bend = (4.0 * adjacent + inputGrid[at - up - left] + inputGrid[at - up + right] +
      inputGrid[at + down - left] + inputGrid[at + down + right] - 20.0 * center) / 6.0;
    next = center.x + (center.x - center.y) * sheet.hold + bend.x * 0.25 + (bend.x - bend.y) * 0.08;
  }
  var heights = vec2f(next, center.x);
  let point = (vec2f(id.xy) + 0.5) * sheet.cell - sheet.extent * 0.5;
  for (var k = task.begin; k < task.end; k++) {
    // A negative radius marks a velocity impulse. Its balancing volume
    // appears as a uniform lift of the top layer over the entire pool.
    let pulse = pulses[k];
    let delta = point - pulse.xy;
    let square = dot(delta, delta);
    if (square < pulse.z * pulse.z) {
      let more = pulse.w * (cos(sqrt(square) * (3.141592653589793 / abs(pulse.z))) + 1.0) * 0.5;
      heights += vec2f(more, select(0.0, more, pulse.z > 0.0));
    }
  }
  outputGrid[at] = heights + vec2f(task.lift, 0.0);
}
`;
  const deformCode = base + `
@group(0) @binding(1) var<storage, read> rest: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> vertices: array<f32>;
@group(0) @binding(3) var<storage, read> heights: array<vec2f>;
@group(0) @binding(4) var<storage, read> terms: array<vec4f>;
fn level(point: vec2f) -> f32 {
  let inside = select(point, sign(point) * max(vec2f(0.0), sheet.extent - abs(point)), abs(point) > sheet.extent * 0.5);
  let p = clamp((inside + sheet.extent * 0.5) / sheet.cell - 0.5, vec2f(0.0), vec2f(sheet.grid - 1u));
  let cell = min(sheet.grid - 2u, vec2u(p));
  let share = p - vec2f(cell);
  let at = cell.y * sheet.grid.x + cell.x;
  let next = at + sheet.grid.x;
  let height = mix(mix(heights[at], heights[at + 1u], share.x),
    mix(heights[next], heights[next + 1u], share.x), share.y);
  return mix(height.y, height.x, sheet.between);
}

@compute @workgroup_size(128)
fn deform(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= sheet.count) { return; }
  let p = rest[id.x].xyz;
  var shift = vec3f(0.0);
  var n = vec3f(0.0, 1.0, 0.0);
  if (sheet.grid.x > 0u) {
    let step = vec2f(sheet.cell, 0.0);
    shift.y = level(p.xz);
    n.x = (level(p.xz - step) - level(p.xz + step)) / (2.0 * sheet.cell);
    n.z = (level(p.xz - step.yx) - level(p.xz + step.yx)) / (2.0 * sheet.cell);
  } else {
    for (var k = 0u; k < sheet.waves; k++) {
      let w = terms[2u * k];
      let detail = terms[2u * k + 1u];
      if (detail.z > 0.0) {
        if (detail.y < 0.0) { continue; }
        let d = p.xz - w.xy;
        let reach = length(d);
        let behind = reach - detail.x * detail.y;
        let range = behind / detail.z;
        let strength = w.w * exp(-detail.y / detail.w - range * range);
        let phase = w.z * behind;
        shift.y += strength * cos(phase);
        if (reach > 1e-9) {
          let slope = strength * (-2.0 * range / detail.z * cos(phase) - w.z * sin(phase));
          n -= vec3f(d.x, 0.0, d.y) * (slope / reach);
        }
      } else {
        let phase = w.z * dot(w.xy, p.xz) + detail.y;
        let lean = detail.x * cos(phase);
        shift += vec3f(w.x * lean, w.w * sin(phase), w.y * lean);
        let rise = w.z * w.w * cos(phase);
        n -= vec3f(w.x * rise, detail.x * w.z * sin(phase), w.y * rise);
      }
    }
  }
  let point = p + shift;
  let normal = round(normalize(n) * 1e5) * 1e-5;
  let at = id.x * sheet.stride;
  vertices[at] = point.x;
  vertices[at + 1u] = point.y;
  vertices[at + 2u] = point.z;
  vertices[at + 3u] = normal.x;
  vertices[at + 4u] = normal.y;
  vertices[at + 5u] = normal.z;
}
`;

  // Precompute the list of quads contributing to each receiver cell.
  // The first 16,385 entries are list offsets, then one triangle-index
  // range per solid, then the offsets of the quads in those lists.
  function chart(mesh, lensCells) {
    if (!lensCells) return;
    let x = Infinity, z = Infinity, farX = -Infinity, farZ = -Infinity;
    for (const part of mesh) {
      if (!part.mirror?.clear || part.opacity || part.material?.glass) return;
      const [cx, , cz] = part.center;
      for (const [a, b, c, d, more] of part.polygons) {
        if (more || !d || a[0] !== b[0] || c[0] !== d[0] || a[2] !== d[2] || b[2] !== c[2] ||
            Math.fround(a[0] + cx) >= Math.fround(c[0] + cx) || Math.fround(a[2] + cz) >= Math.fround(c[2] + cz)) return;
        x = Math.min(x, a[0] + cx);
        z = Math.min(z, a[2] + cz);
        farX = Math.max(farX, c[0] + cx);
        farZ = Math.max(farZ, c[2] + cz);
      }
    }
    const lens = { size: 128, x, z, width: farX - x, depth: farZ - z };
    const cells = Array.from({ length: lens.size ** 2 }, () => []);
    const ends = [0];
    let start = 0, length = 0;
    for (const part of mesh) {
      const [cx, , cz] = part.center;
      for (const [a, , c] of part.polygons) {
        lensCells(lens, [a[0] + cx, a[2] + cz], [c[0] + cx, c[2] + cz], at => {
          cells[at].push(start);
          length++;
        });
        if (length > 1048576) return;
        start += 6;
      }
      ends.push(start);
    }
    const order = new Uint32Array(cells.length + 1 + ends.length + length);
    order.set(ends, cells.length + 1);
    let cursor = cells.length + 1 + ends.length;
    for (let i = 0; i < cells.length; i++) {
      order[i] = cursor;
      order.set(cells[i], cursor);
      cursor += cells[i].length;
    }
    order[cells.length] = cursor;
    return { lens, order };
  }

  const supported = new WeakMap();
  function definition(mesh, lensCells) {
    const waves = mesh[0]?.waves;
    if (!waves || !waves.length || waves.length > 128) return;
    // A single surface can span many solid parts. Deform the shared
    // horizontal sheet, but let the CPU handle mixed and arbitrary meshes.
    let key, count = 0;
    for (const part of mesh) {
      if (part.kind !== 'solid' || part.tangents || !part.waves) return;
      if (part.waves !== waves && (key ??= JSON.stringify(waves)) !== JSON.stringify(part.waves)) return;
      for (const face of part.polygons) {
        if (!face.every(p => Math.abs(p[1] - face[0][1]) < 1e-9) ||
            (face[1][2] - face[0][2]) * (face[2][0] - face[0][0]) <= (face[1][0] - face[0][0]) * (face[2][2] - face[0][2])) return;
        count += face.length;
      }
    }
    // Allow for the widest available layout without exceeding the
    // device's storage binding limit or the dispatch dimensions.
    if (count * 116 > device.limits.maxStorageBufferBindingSize || count > device.limits.maxComputeWorkgroupsPerDimension * 128) return;
    if (!mesh.some(part => part.mirror?.clear)) return { waves };
    if (!waves[0].pool) return;
    const layout = chart(mesh, lensCells);
    if (layout) return { waves, layout };
  }
  function accepts(mesh, seconds, yaw = 0, lensCells) {
    if (!supported.has(mesh)) supported.set(mesh, definition(mesh, lensCells));
    const info = supported.get(mesh);
    if (!info || (info.layout && yaw !== 0)) return false;
    const pool = info.waves[0].pool;
    return !pool || waterGrid(pool, seconds).target <= maxSteps;
  }

  const lensCode = base + `
@group(0) @binding(1) var<storage, read> vertices: array<f32>;
@group(0) @binding(2) var<storage, read> indices: array<u32>;
@group(0) @binding(3) var<storage, read> chart: array<u32>;
@group(0) @binding(4) var<storage, read_write> lens: array<f32>;
const count = 128u * 128u;
var<workgroup> bounds: array<vec2f, 128>;

// Match the top of the CPU bounds, including the minimum 1 mm extent.
@compute @workgroup_size(128)
fn ceiling(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) i: u32) {
  let part = group.x;
  let begin = chart[count + 1u + part];
  let end = chart[count + 2u + part];
  var found = vec2f(-3e38);
  for (var k = begin + i; k < end; k += 128u) {
    let y = vertices[indices[k] * sheet.stride + 1u];
    found = max(found, vec2f(-y, y));
  }
  bounds[i] = found;
  for (var n = 64u; n > 0u; n >>= 1u) {
    workgroupBarrier();
    if (i < n) { bounds[i] = max(bounds[i], bounds[i + n]); }
  }
  if (i == 0u) {
    let extremes = bounds[0];
    lens[count + 1u + part] = 0.5 * (extremes.y - extremes.x + max(0.001, extremes.y + extremes.x));
  }
}

fn corner(at: u32) -> vec4f {
  let index = indices[at] * sheet.stride;
  let p = vec2f(vertices[index], vertices[index + 2u]);
  let slope = -vec2f(vertices[index + 3u], vertices[index + 5u]) / max(vertices[index + 4u], 0.05);
  return vec4f(p, slope);
}

// Green's theorem on an axis-aligned quad. Endpoints along a side
// contribute equally. Each thread owns its sum, including uncovered cells.
@compute @workgroup_size(128)
fn focus(@builtin(global_invocation_id) id: vec3u) {
  if (id.x == 0u) {
    var top = lens[count + 1u];
    for (var part = 1u; part < sheet.parts; part++) { top = max(top, lens[count + 1u + part]); }
    lens[count] = top;
  }
  let begin = chart[id.x];
  let end = chart[id.x + 1u];
  var sum = 0.0;
  for (var k = begin; k < end; k++) {
    let at = chart[k];
    let a = corner(at);
    let b = corner(at + 1u);
    let c = corner(at + 2u);
    let d = corner(at + 5u);
    let slope = vec2f(c.z + d.z - a.z - b.z, b.w + c.w - a.w - d.w) / (c.xy - a.xy);
    sum += (slope.x + slope.y) * 0.5;
  }
  lens[id.x] = sum / f32(max(end - begin, 1u));
}
`;

  let advance, deform, ceiling, focus;
  function compute(code, entryPoint, types) {
    const entries = types.map((type, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE,
      buffer: type === 'offset' ? { hasDynamicOffset: true, minBindingSize: 16 } : { type } }));
    const layout = device.createBindGroupLayout({ entries });
    const program = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      compute: { entryPoint, module: device.createShaderModule({ code, label: 'wave ' + entryPoint }) },
    });
    function bind(...buffers) {
      const entries = buffers.map((buffer, binding) => ({ binding,
        resource: types[binding] === 'offset' ? { buffer, size: 16 } : { buffer } }));
      return device.createBindGroup({ layout, entries });
    }
    return { program, bind };
  }
  // A splash only alters velocity. Its integrated volume is independent
  // of the current heights and can be balanced without GPU readback.
  function integral({ width, depth, cell, across, along }, x, z, reach) {
    let volume = 0;
    const x0 = Math.max(0, Math.ceil((x - reach + width / 2) / cell - 0.5));
    const x1 = Math.min(across - 1, (x + reach + width / 2) / cell - 0.5);
    const z0 = Math.max(0, Math.ceil((z - reach + depth / 2) / cell - 0.5));
    const z1 = Math.min(along - 1, (z + reach + depth / 2) / cell - 0.5);
    for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) {
      const r = Math.hypot((i + 0.5) * cell - width / 2 - x, (j + 0.5) * cell - depth / 2 - z) / reach;
      if (r < 1) volume += (Math.cos(r * Math.PI) + 1) * 0.5;
    }
    return volume / (across * along);
  }

  function prepare(mesh, { vertices, stride }, output, indices) {
    const { waves, layout } = supported.get(mesh);
    const pool = waves[0].pool;
    const allocated = [];
    let bytes = 0;
    function buffer(size, usage) {
      const b = device.createBuffer({ size, usage });
      allocated.push(b);
      bytes += size;
      return b;
    }
    const count = vertices.length / stride;
    const positions = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const start = i * stride;
      positions[i * 4] = vertices[start];
      positions[i * 4 + 1] = vertices[start + 1];
      positions[i * 4 + 2] = vertices[start + 2];
    }
    const config = buffer(48, UNIFORM | COPY_DST);
    const rest = buffer(positions.byteLength, STORAGE | COPY_DST);
    queue.writeBuffer(rest, 0, positions);
    const values = new Float32Array(12);
    const words = new Uint32Array(values.buffer);
    words.set([count, stride], 2);
    const field = pool && waterGrid(pool, 0);
    const gridBytes = (field?.size ?? 1) * 8;
    const grids = Array.from({ length: field ? 2 : 1 }, () => buffer(gridBytes, STORAGE | COPY_DST | COPY_SRC));
    const terms = new Float32Array(field ? 4 : waves.length * 8);
    const data = buffer(terms.byteLength, STORAGE | COPY_DST);
    deform ??= compute(deformCode, 'deform', ['uniform', 'read-only-storage', 'storage', 'read-only-storage', 'read-only-storage']);
    const move = grids.map(grid => deform.bind(config, rest, output, grid, data));
    let active = 0, step = 0, lastTime;
    let saved, capacity, spacingSteps = 8, history, uniforms, ids, pulses, events, tasks, bindings;
    const volumes = new Map();
    let lens, tops, cells;
    if (layout) {
      const types = ['uniform', 'read-only-storage', 'read-only-storage', 'read-only-storage', 'storage'];
      ceiling ??= compute(lensCode, 'ceiling', types);
      focus ??= compute(lensCode, 'focus', types);
      words[11] = mesh.length;
      const spans = buffer(layout.order.byteLength, STORAGE | COPY_DST);
      queue.writeBuffer(spans, 0, layout.order);
      const map = buffer((128 ** 2 + 1 + mesh.length) * 4, STORAGE);
      tops = ceiling.bind(config, output, indices, spans, map);
      cells = focus.bind(config, output, indices, spans, map);
      const grid = layout.lens;
      lens = ({ position, scale }) => ({
        map, size: grid.size, scale, x: grid.x * scale + position[0], z: grid.z * scale + position[2],
        width: grid.width * scale, depth: grid.depth * scale,
      });
    }
    if (field) {
      words.set([field.across, field.along]);
      values.set([field.width, field.depth, field.cell, field.hold, 0, field.plain ? 1 : 0], 4);
      saved = new Map();
      capacity = Math.min(32, Math.floor(8 * 1024 * 1024 / gridBytes));
      history = buffer(capacity * gridBytes, COPY_SRC | COPY_DST);
      uniforms = new Float32Array(batch * spacing / 4);
      ids = new Uint32Array(uniforms.buffer);
      pulses = new Float32Array(batch * 4 * 2 * (waves.length - 1));
      events = buffer(pulses.byteLength, STORAGE | COPY_DST);
      tasks = buffer(uniforms.byteLength, UNIFORM | COPY_DST);
      advance ??= compute(stepCode, 'advance', ['uniform', 'read-only-storage', 'storage', 'read-only-storage', 'offset']);
      bindings = grids.map((grid, i) => advance.bind(config, grid, grids[1 - i], events, tasks));
    } else words[10] = waves.length;

    function checkpoint() {
      if (step % spacingSteps || saved.has(step)) return;
      if (saved.size >= capacity) {
        spacingSteps *= 2;
        for (const k of saved.keys()) if (k % spacingSteps) saved.delete(k);
        if (step % spacingSteps) return;
      }
      const taken = new Set(saved.values());
      let slot = 0;
      while (taken.has(slot)) slot++;
      saved.set(step, slot);
      return slot;
    }

    function run(steps, stats) {
      let length = 0;
      for (let j = 0; j < steps; j++) {
        const at = j * spacing / 4;
        ids[at] = length;
        let lift = 0;
        waterPulses(waves, step + j, field.tick, (x, z, radius, amount, both = true) => {
          if (!both) {
            const key = [x, z, radius].join();
            if (!volumes.has(key)) volumes.set(key, integral(field, x, z, radius));
            lift -= amount * volumes.get(key);
          }
          pulses.set([x, z, both ? radius : -radius, amount], length++ * 4);
        });
        ids[at + 1] = length;
        uniforms[at + 2] = lift;
      }
      if (length) queue.writeBuffer(events, 0, pulses, 0, length * 4);
      queue.writeBuffer(tasks, 0, uniforms, 0, (steps - 1) * spacing / 4 + 4);
      const encoder = device.createCommandEncoder();
      let pass;
      for (let j = 0; j < steps; j++) {
        if (!pass) {
          pass = encoder.beginComputePass();
          pass.setPipeline(advance.program);
        }
        pass.setBindGroup(0, bindings[active], [j * spacing]);
        pass.dispatchWorkgroups(Math.ceil(field.across / 8), Math.ceil(field.along / 8));
        active = 1 - active;
        step++;
        const slot = checkpoint();
        if (slot !== undefined) {
          pass.end();
          pass = undefined;
          encoder.copyBufferToBuffer(grids[active], 0, history, slot * gridBytes, gridBytes);
        }
      }
      pass?.end();
      queue.submit([encoder.finish()]);
      stats.waveSteps = (stats.waveSteps ?? 0) + steps;
    }

    function update(seconds, stats) {
      if (seconds === lastTime) return false;
      let target;
      if (field) {
        const time = waterGrid(pool, seconds);
        target = time.target;
        values[8] = time.wanted - (target - 1);
        let best = step <= target ? step : 0;
        for (const k of saved.keys()) if (k <= target && k > best) best = k;
        if (best !== step) {
          const restore = device.createCommandEncoder();
          if (best) {
            restore.copyBufferToBuffer(history, saved.get(best) * gridBytes, grids[active], 0, gridBytes);
            stats.waveRestores = (stats.waveRestores ?? 0) + 1;
          } else restore.clearBuffer(grids[active]);
          queue.submit([restore.finish()]);
          step = best;
        }
      } else {
        for (const [i, wave] of waves.entries()) {
          const { x, z, k, amplitude, pinch, rate, speed, start, width, fade } = wave;
          terms.set([x, z, k, amplitude], i * 8);
          terms.set(start === undefined ? [pinch, -rate * seconds % (2 * Math.PI), 0, 0] :
            [speed, seconds - start, width, fade], i * 8 + 4);
        }
        queue.writeBuffer(data, 0, terms);
      }
      queue.writeBuffer(config, 0, values);
      if (field) while (step < target) run(Math.min(target - step, batch), stats);
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(deform.program);
      pass.setBindGroup(0, move[active]);
      pass.dispatchWorkgroups(Math.ceil(count / 128));
      if (lens) {
        pass.setPipeline(ceiling.program);
        pass.setBindGroup(0, tops);
        pass.dispatchWorkgroups(mesh.length);
        pass.setPipeline(focus.program);
        pass.setBindGroup(0, cells);
        pass.dispatchWorkgroups(128);
        stats.waveLenses = (stats.waveLenses ?? 0) + 1;
      }
      pass.end();
      queue.submit([encoder.finish()]);
      stats.waveVertices = (stats.waveVertices ?? 0) + count;
      lastTime = seconds;
      return true;
    }
    return { update, bytes, lens, dispose() { for (const b of allocated) b.destroy(); } };
  }
  return { accepts, prepare };
}
