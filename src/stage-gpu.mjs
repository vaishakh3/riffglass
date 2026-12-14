// This factory also ships in opt-in game pages. It uses no Node imports.
// Callers keep the WebGL2 renderer available for unsupported scene features.
export async function createGPUStage(canvas, graphics, shader, { antialias = true, readback = false, onFailure } = {}) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return;
  const context = readback ? canvas.getContext('2d', { alpha: false, willReadFrequently: true }) : canvas.getContext('webgpu');
  if (!context) return;
  const device = await adapter.requestDevice();
  const { queue } = device;
  const format = readback ? 'rgba8unorm' : navigator.gpu.getPreferredCanvasFormat();
  const samples = antialias ? 4 : 1;
  let disposed = false, failure;
  function failed(reason) {
    if (disposed || failure) return;
    failure = new Error(reason || 'The WebGPU device was lost.');
    onFailure?.(failure);
  }
  device.lost.then(info => failed(info.message));
  device.addEventListener('uncapturederror', event => {
    event.preventDefault();
    failed(event.error.message);
  });
  if (!readback) context.configure({ device, format, alphaMode: 'opaque', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  const info = adapter.info ?? {};
  const profile = { backend: 'webgpu', canvas: format, samples,
    device: [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' / ') || 'WebGPU adapter' };

  const V = GPUShaderStage.VERTEX, F = GPUShaderStage.FRAGMENT;
  const render = GPUTextureUsage.RENDER_ATTACHMENT;
  const sampled = GPUTextureUsage.TEXTURE_BINDING;
  const upload = GPUTextureUsage.COPY_DST | sampled;
  const uniform = GPUBufferUsage.UNIFORM;
  const depth = 'depth32float';
  const white = '#ffffff';
  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const energy = (hex, strength = 1) => rgb(hex).map(code => graphics.linear[code] * strength);
  const display = hex => rgb(hex).map(code => code / 255);
  const slots = ['texture', 'normalMap', 'surfaceMap', 'glowMap', 'shadeMap'];
  const poseLayout = {
    arrayStride: 40, stepMode: 'instance', attributes: [
      { shaderLocation: 9, offset: 0, format: 'float32x3' },
      { shaderLocation: 10, offset: 12, format: 'float32x3' },
      { shaderLocation: 11, offset: 24, format: 'float32x4' },
    ],
  };
  function vertexLayout(data) {
    const attributes = Array.from({ length: 5 }, (_, i) => ({ shaderLocation: i, offset: i * 12, format: 'float32x3' }));
    if (data.textured) attributes.push({ shaderLocation: 5, offset: 60, format: 'float32x2' });
    if (data.tangentData) attributes.push({ shaderLocation: 6, offset: 68, format: 'float32x4' });
    if (data.channelData) {
      const offset = data.tangentData ? 84 : 68;
      attributes.push({ shaderLocation: 7, offset, format: 'float32x4' }, { shaderLocation: 8, offset: offset + 16, format: 'float32x4' });
    }
    return { arrayStride: data.stride * 4, attributes };
  }
  function buffer(data, usage) {
    const result = device.createBuffer({ size: data.byteLength, usage, mappedAtCreation: true });
    new data.constructor(result.getMappedRange()).set(data);
    result.unmap();
    return result;
  }
  const globals = new Float32Array(55 * 4);
  const camera = device.createBuffer({ size: globals.byteLength, usage: uniform | GPUBufferUsage.COPY_DST });
  const binding = (binding, resource) => ({ binding, resource });
  const constant = (slot, buffer) => binding(slot, { buffer });
  const mainLayout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: V | F, buffer: {} },
    { binding: 1, visibility: F, texture: {} },
    { binding: 2, visibility: F, sampler: {} },
    { binding: 3, visibility: F, texture: { sampleType: 'depth', viewDimension: '2d-array' } },
    { binding: 4, visibility: F, sampler: { type: 'comparison' } },
    { binding: 5, visibility: F, texture: {} },
    { binding: 6, visibility: F, texture: {} },
    { binding: 7, visibility: F, sampler: {} },
  ] });
  const screenLayout = device.createPipelineLayout({ bindGroupLayouts: [mainLayout] });
  const depthLayout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: V, buffer: {} }, { binding: 5, visibility: V, buffer: {} },
  ] });
  const depthPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [depthLayout] });
  const depthGroups = Array.from({ length: 3 }, (_, i) => device.createBindGroup({ layout: depthLayout, entries: [
    constant(0, camera), constant(5, buffer(new Uint32Array([i, 0, 0, 0]), uniform)),
  ] }));
  const reflective = device.createTexture({ size: [16, 16], format: 'rg16float', usage: upload });
  // The BRDF and HDR sky tables are nonnegative and bounded by 65504.
  function half(pixels) {
    return typeof Float16Array === 'function' ? new Float16Array(pixels) : Uint16Array.from(pixels, x => {
      if (x < 2 ** -14) return Math.round(x * 2 ** 24);
      const e = Math.floor(Math.log2(x));
      return (e + 14) * 1024 + Math.round(x * 2 ** (10 - e));
    });
  }
  queue.writeTexture({ texture: reflective }, half(graphics.skyReflectance()), { bytesPerRow: 64 }, [16, 16]);
  const linear = { magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' };
  const smoothRead = device.createSampler(linear);
  const skySampler = device.createSampler({ ...linear, addressModeU: 'repeat' });
  const compare = device.createSampler({ ...linear, compare: 'less-equal' });
  const samplers = Array.from({ length: 4 }, (_, id) => {
    const mode = id & 2 ? 'repeat' : 'clamp-to-edge';
    return device.createSampler({ ...(id & 1 ? linear : {}), addressModeU: mode, addressModeV: mode });
  });
  let targetDepth, color, output, staging, pitch, targetWidth = 0, targetHeight = 0;
  function resize() {
    if (canvas.width === targetWidth && canvas.height === targetHeight) return;
    const size = [targetWidth = canvas.width, targetHeight = canvas.height];
    color?.destroy();
    if (readback) {
      output?.destroy();
      staging?.destroy();
      pitch = Math.ceil(targetWidth / 64) * 256;
      output = device.createTexture({ size, format, usage: render | GPUTextureUsage.COPY_SRC });
      staging = device.createBuffer({ size: pitch * targetHeight, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    }
    targetDepth?.destroy();
    targetDepth = device.createTexture({ size, format: depth, sampleCount: samples, usage: render });
    if (samples > 1) color = device.createTexture({ size, format, sampleCount: samples, usage: render });
  }
  const skies = new Map();
  let currentSky, sun, frameGroup, lastShadows = [];
  function skyTexture(levels) {
    const texture = device.createTexture({ size: [levels[0].width, levels[0].height],
      format: 'rgba16float', mipLevelCount: levels.length, usage: upload });
    for (const [mipLevel, { width, height, pixels }] of levels.entries()) {
      queue.writeTexture({ texture, mipLevel }, half(pixels), { bytesPerRow: width * 8 }, [width, height]);
      stats.imageBytes += width * height * 8;
    }
    return texture;
  }
  function panorama(image) {
    if (!image) return;
    const { id } = image;
    let stored = skies.get(id);
    if (stored) skies.delete(id);
    else {
      if (skies.size >= 4) {
        const [key, old] = skies.entries().next().value;
        old.radiance.destroy();
        old.irradiance.destroy();
        skies.delete(key);
      }
      const { levels, glow, byRoughness } = graphics.skyLevels(image);
      stored = { radiance: skyTexture(levels), irradiance: skyTexture([glow]), byRoughness };
    }
    skies.set(id, stored);
    return stored;
  }
  function frameTextures(size, layers, sky) {
    if (sun?.width !== size || sun.depthOrArrayLayers !== layers) {
      sun?.destroy();
      lastShadows = [];
      sun = device.createTexture({ size: [size, size, layers], format: depth, usage: render | sampled });
    } else if (currentSky === sky) return;
    currentSky = sky;
    frameGroup = device.createBindGroup({ layout: mainLayout, entries: [
      constant(0, camera), binding(1, reflective.createView()), binding(2, smoothRead),
      binding(3, sun.createView({ dimension: '2d-array' })), binding(4, compare),
      binding(5, (sky?.radiance ?? reflective).createView()), binding(6, (sky?.irradiance ?? reflective).createView()),
      binding(7, skySampler),
    ] });
  }

  function frameUniforms({ view, light, fieldTime }, axes, projection, areas) {
    const f = globals;
    const { forward, right, up } = axes;
    const perspective = view.mode === 'perspective';
    const focal = perspective ? 1 / Math.tan(view.size * Math.PI / 360) : 2 / view.size;
    f.set([...view.eye, +perspective, ...forward, 0, ...right, 0, ...up, fieldTime ?? 0]);
    f.set([focal * targetHeight / targetWidth, focal, ...(view.shift ?? [0, 0])], 16);
    const fog = light?.fog;
    const fogCode = !fog ? 0 : fog.space === 'display' ? 3 : fog.space === 'srgb' ? 2 : 1;
    f.set([...(light?.toSun ?? [0, 1, 0]), light?.shadows ?? 0], 20);
    f.set([...energy(light?.sun ?? white, light?.sunStrength ?? 0), ['none', 'aces', 'neutral'].indexOf(light?.tone ?? 'none')], 24);
    const image = light?.image;
    f.set([...energy(light?.sky ?? white, (light?.skyStrength ?? 0) * (image?.strength ?? 1)), light?.exposure ?? 1], 28);
    f.set(energy(light?.ground ?? light?.sky ?? white, light?.skyStrength ?? 0), 32);
    f.set([...(fogCode > 1 ? display : energy)(fog?.color ?? white), fogCode], 36);
    f.set([fog?.density ?? fog?.start ?? 0, fog?.density ? 0 : fog?.end ?? 1, +(fog?.falloff === 'smooth')], 40);
    if (projection) {
      f.set([...projection.right, projection.size, ...projection.up, areas.length], 44);
      for (const [i, area] of areas.entries()) {
        f.set([...area.center, area.radius], 52 + i * 4);
        f[64 + i] = area.deep;
      }
    }
    for (const [i, lamp] of (light?.lamps ?? []).entries()) {
      const at = 68 + i * 16;
      f.set(lamp.at, at);
      f.set(energy(lamp.color, lamp.strength), at + 4);
      f.set(lamp.toward ?? [0, -1, 0], at + 8);
      const spread = lamp.angle * Math.PI / 180;
      f.set(lamp.toward ? [lamp.reach, Math.cos(spread), Math.cos(spread * (1 - lamp.soft)), 1] : [lamp.reach, 0, 0, 0], at + 12);
    }
    f.set([targetWidth, targetHeight, image?.blur ?? 0, image?.shown ? (image.shownAt ?? image.strength) / image.strength : -1], 196);
    if (currentSky) f.set(currentSky.byRoughness, 200);
    queue.writeBuffer(camera, 0, f);
  }

  const textures = new Map();
  const layouts = new Map();
  const programs = new Map();
  const meshes = new Map();
  let serial = 0, resident = 0, stats;
  function materialLayout(mask, maps) {
    if (layouts.has(mask)) return layouts.get(mask);
    const entries = [{ binding: 0, visibility: V | F, buffer: {} }];
    for (const [i, mapped] of maps.entries()) if (mapped) {
      entries.push({ binding: i * 2 + 1, visibility: F, texture: {} }, { binding: i * 2 + 2, visibility: F, sampler: {} });
    }
    const layout = device.createBindGroupLayout({ entries });
    const pipeline = device.createPipelineLayout({ bindGroupLayouts: [mainLayout, layout] });
    const result = { layout, pipeline };
    layouts.set(mask, result);
    return result;
  }
  function storeImage(image, colorMap) {
    const key = image.id + (colorMap ? ':color' : ':data');
    let stored = textures.get(key);
    if (!stored) {
      const levels = graphics.mipLevels(image, colorMap);
      const texture = device.createTexture({ size: [image.width, image.height], format: 'rgba8unorm',
        mipLevelCount: levels.length, usage: upload });
      let bytes = 0;
      for (const [mipLevel, { width, height, pixels }] of levels.entries()) {
        queue.writeTexture({ texture, mipLevel }, pixels, { bytesPerRow: 4 * width }, [width, height]);
        bytes += pixels.byteLength;
      }
      resident += bytes;
      stats.imageBytes += bytes;
      stored = { key, texture, view: texture.createView(), bytes, references: 0 };
      textures.set(key, stored);
    }
    stored.references++;
    return stored;
  }
  function material(range) {
    const maps = slots.map(slot => Boolean(range[slot] && (slot !== 'normalMap' || range.normalScale > 0)));
    const mask = maps.reduce((bits, yes, i) => bits | (+yes << i), 0);
    const { layout, pipeline } = materialLayout(mask, maps);
    const data = new Float32Array(112);
    const { fields, placements, repeat } = range;
    const field = fields && graphics.fields.shader([fields], 'wgsl');
    const bindingInfo = field?.bindings.get(fields);
    data.set([range.clearcoat ?? 0, range.clearcoatRoughness ?? 0.1, bindingInfo?.slot ?? 0, range.normalScale ?? 0]);
    data.set([...(placements ? [1, 1] : repeat ?? [1, 1]), range.normalRepeat ?? 1, placements ? 1 : 0], 4);
    data.set([+range.soft, range.opacity ?? 1], 8);
    if (bindingInfo) data.set(bindingInfo.data, 16);
    const parameters = buffer(data, uniform);
    const entries = [constant(0, parameters)];
    const images = [];
    for (const [i, present] of maps.entries()) if (present) {
      const slot = slots[i];
      const stored = storeImage(range[slot], i === 0 || i === 3);
      images.push(stored);
      const coords = placements?.[slot];
      const wrap = Boolean((repeat && coords?.set !== 1) || coords?.wrap || (i === 1 && range.normalRepeat));
      entries.push(binding(i * 2 + 1, stored.view), binding(i * 2 + 2, samplers[+range.soft + 2 * +wrap]));
    }
    const group = device.createBindGroup({ layout, entries });
    return { group, maps, mask, pipeline, parameters, images, field, offset: range.offset, count: range.count };
  }

  function geometry(mesh) {
    if (meshes.has(mesh)) {
      const entry = meshes.get(mesh);
      meshes.delete(mesh);
      meshes.set(mesh, entry);
      return entry;
    }
    const data = graphics.stageGeometry(mesh);
    const ranges = data.ranges.map(material);
    const bytes = data.vertices.byteLength + data.indices.byteLength + ranges.length * 448;
    const { textured, tangentData, channelData } = data;
    const result = { id: ++serial, bytes, ranges,
      shape: { textured, tangentData, channelData, matte: !mesh.some(part => part.material),
        faceted: !mesh.some(part => part.normals || part.smooth) },
      vertices: buffer(data.vertices, GPUBufferUsage.VERTEX),
      indices: buffer(data.indices, GPUBufferUsage.INDEX),
      layout: vertexLayout(data), count: data.indices.length,
    };
    stats.geometryBytes += bytes;
    resident += bytes;
    meshes.set(mesh, result);
    return result;
  }
  function discard(entry) {
    entry.vertices.destroy();
    entry.indices.destroy();
    entry.visible?.buffer.destroy();
    entry.casters?.buffer.destroy();
    for (const range of entry.ranges) {
      range.parameters.destroy();
      for (const image of range.images) if (--image.references === 0) {
        image.texture.destroy();
        textures.delete(image.key);
        resident -= image.bytes;
      }
    }
    resident -= entry.bytes;
  }
  function poses(entry, list, name) {
    let state = entry[name];
    if (!state || list.length * 10 > state.values.length) {
      if (state) {
        state.buffer.destroy();
        resident -= state.values.byteLength;
        entry.bytes -= state.values.byteLength;
      }
      const values = new Float32Array(list.length * 10);
      const buffer = device.createBuffer({ size: values.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      entry[name] = state = { buffer, values, count: 0, version: 0 };
      entry.bytes += values.byteLength;
      resident += values.byteLength;
    }
    if (graphics.stageInstances(list, state.values, true) || state.count !== list.length) {
      state.count = list.length;
      state.version = ++serial;
      stats.poseBytes += state.count * 40;
      queue.writeBuffer(state.buffer, 0, state.values, 0, state.count * 10);
    }
    return state;
  }

  function pipeline(entry, range, light, shadow) {
    const lamps = light?.lamps?.length ?? 0;
    const shadowed = light?.shadows > 0;
    const { layout, shape, spinning } = entry;
    const vertexLight = Boolean(light && !shadow && !light.image && !lamps && sun.depthOrArrayLayers === 1 &&
      shape.faceted && shape.matte && !shape.textured && !range.field);
    const key = [Boolean(light?.image), vertexLight, spinning, layout.arrayStride, shape.tangentData, shape.channelData, shape.faceted, shape.matte,
      Boolean(light), lamps, shadowed, shadow, range?.mask, range?.field?.key].join();
    let result = programs.get(key);
    if (result) {
      programs.delete(key);
    } else {
      const code = shader({ ...shape, imaged: Boolean(light?.image), vertexLight, spinning, lit: Boolean(light), lamps, shadow, shadowed, maps: range?.maps, field: range?.field?.source() });
      const module = device.createShaderModule({ code, label: shadow ? 'stage depth' : 'stage color' });
      result = device.createRenderPipeline({
        label: shadow ? 'stage shadow' : 'stage',
        layout: shadow ? depthPipelineLayout : range.pipeline,
        vertex: { module, entryPoint: 'vs', buffers: [layout, poseLayout] },
        ...(!shadow && { fragment: { module, entryPoint: 'fs', targets: [{ format }] } }),
        primitive: { topology: 'triangle-list', cullMode: shadow ? 'none' : 'back', frontFace: 'ccw' },
        depthStencil: { format: depth, depthCompare: 'less', depthWriteEnabled: true },
        multisample: { count: shadow ? 1 : samples },
      });
      stats.compilations++;
      if (programs.size >= 64) programs.delete(programs.keys().next().value);
    }
    programs.set(key, result);
    return result;
  }

  let backdrop;
  function drawBackground(pass) {
    if (!backdrop) {
      const module = device.createShaderModule({ code: shader({ backdrop: true }), label: 'sky' });
      backdrop = device.createRenderPipeline({
        layout: screenLayout, vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fs', targets: [{ format }] },
        depthStencil: { format: depth, depthCompare: 'less-equal', depthWriteEnabled: false },
        multisample: { count: samples },
      });
      stats.compilations++;
    }
    pass.setPipeline(backdrop);
    pass.setBindGroup(0, frameGroup);
    pass.draw(3);
  }
  const exclusions = new WeakMap();
  function unsupported({ light, objects }) {
    if (light?.bloom) return 'bloom';
    if (light?.lamps?.some(lamp => lamp.shadows)) return 'lamp shadows';
    for (const object of objects) {
      const mesh = (object.instance ?? object).mesh;
      if (!exclusions.has(mesh)) {
        let reason;
        for (const part of mesh) {
          if (part.material?.glass) reason = 'glass';
          if (part.mirror) reason = 'mirrors';
          if (part.opacity) reason = 'translucent parts';
        }
        exclusions.set(mesh, reason);
      }
      const reason = exclusions.get(mesh);
      if (reason) return reason;
    }
  }
  const depthTarget = view => ({ view, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' });
  function bindMesh(pass, entry, instances) {
    pass.setVertexBuffer(0, entry.vertices);
    pass.setVertexBuffer(1, instances.buffer);
    pass.setIndexBuffer(entry.indices, 'uint32');
  }

  function draw(scene) {
    if (disposed) throw new Error('WebGPU stage is closed.');
    if (failure) throw failure;
    const reason = unsupported(scene);
    if (reason) throw new Error(`The WebGPU stage does not yet support ${reason}.`);
    const { light, view } = scene;
    const objects = scene.objects.map(o => o.instance
      ? { ...o.instance, position: o.position, yaw: o.yaw, scale: o.scale, drift: o.drift } : o);
    stats = { instances: objects.length, culled: 0, draws: 0, triangles: 0, compilations: 0,
      shadowDraws: 0, shadowTriangles: 0, shadowPasses: 0, reusedShadowMaps: 0,
      geometryBytes: 0, poseBytes: 0, imageBytes: 0 };
    resize();
    const axes = graphics.cameraBasis(view);
    const inView = graphics.frustum(view, canvas.width / canvas.height, axes);
    const projection = light?.shadows > 0 && objects.length ? graphics.shadowFrame({ view, light, objects }) : undefined;
    const areas = projection ? [projection.focus, projection.around, projection].filter(Boolean) : [];
    frameTextures(projection?.size ?? 1, areas.length || 1, panorama(light?.image?.texture));
    frameUniforms(scene, axes, projection, areas);

    const groups = new Map();
    for (const object of objects) {
      const visible = inView(object);
      if (!visible) {
        stats.culled++;
        if (!projection) continue;
      }
      let group = groups.get(object.mesh);
      if (!group) {
        group = { entry: geometry(object.mesh), all: [], seen: [] };
        groups.set(object.mesh, group);
      }
      if (visible) group.seen.push(object);
      if (projection) group.all.push(object);
    }
    for (const group of groups.values()) {
      const { entry, all, seen } = group;
      entry.spinning = (all.length ? all : seen).some(object => Boolean(object.spin));
      if (all.length) group.casters = poses(entry, all, 'casters');
      if (seen.length) group.visible = seen.length === all.length ? group.casters : poses(entry, seen, 'visible');
    }
    const encoder = device.createCommandEncoder();
    const casters = areas.length && Array.from(groups.values(), group => group.casters.version).join('/');
    const shadowKeys = [];
    for (const [i, area] of areas.entries()) {
      const key = [casters, area.center, area.radius, area.deep, light.toSun].join();
      shadowKeys.push(key);
      if (lastShadows[i] === key) {
        stats.reusedShadowMaps++;
        continue;
      }
      const pass = encoder.beginRenderPass({ colorAttachments: [],
        depthStencilAttachment: depthTarget(sun.createView({ dimension: '2d', baseArrayLayer: i, arrayLayerCount: 1 })) });
      pass.setBindGroup(0, depthGroups[i]);
      stats.shadowPasses++;
      for (const { entry, casters } of groups.values()) {
        pass.setPipeline(pipeline(entry, undefined, light, true));
        bindMesh(pass, entry, casters);
        pass.drawIndexed(entry.count, casters.count);
        stats.shadowDraws++;
        stats.shadowTriangles += casters.count * entry.count / 3;
      }
      pass.end();
    }
    const screen = (output ?? context.getCurrentTexture()).createView();
    const pass = encoder.beginRenderPass({ colorAttachments: [{
      view: color ? color.createView() : screen, ...(color && { resolveTarget: screen }),
      clearValue: [...display(scene.background), 1], loadOp: 'clear', storeOp: color ? 'discard' : 'store',
    }], depthStencilAttachment: depthTarget(targetDepth.createView()) });
    pass.setBindGroup(0, frameGroup);
    for (const { entry, visible } of groups.values()) {
      if (!visible) continue;
      bindMesh(pass, entry, visible);
      for (const range of entry.ranges) {
        pass.setPipeline(pipeline(entry, range, light, false));
        pass.setBindGroup(1, range.group);
        pass.drawIndexed(range.count, visible.count, range.offset);
        stats.draws++;
        stats.triangles += visible.count * range.count / 3;
      }
    }
    if (light?.image?.shown) drawBackground(pass);
    pass.end();
    if (output) encoder.copyTextureToBuffer({ texture: output }, { buffer: staging, bytesPerRow: pitch }, [targetWidth, targetHeight]);
    queue.submit([encoder.finish()]);
    lastShadows = shadowKeys;
    while (meshes.size && (meshes.size > 256 || resident > 128 * 1024 * 1024)) {
      const oldest = meshes.keys().next().value;
      discard(meshes.get(oldest));
      meshes.delete(oldest);
    }
    stats.residentBytes = resident;
    return stats;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const entry of meshes.values()) discard(entry);
    meshes.clear();
    programs.clear();
    skies.clear();
    layouts.clear();
    if (!readback) context.unconfigure();
    device.destroy();
  }

  let validation;
  function renderStage(scene) {
    device.pushErrorScope('validation');
    try { return draw(scene); }
    finally {
      validation = device.popErrorScope().then(error => { if (error) failed(error.message); }, error => failed(error.message));
    }
  }
  async function ready() {
    await Promise.all([queue.onSubmittedWorkDone(), validation]);
    if (failure) throw failure;
  }
  // Offline exports use an owned texture. Reading the swap chain after
  // returning to the event loop can capture the next (cleared) frame.
  async function capture(scene) {
    if (!readback) throw new Error('The WebGPU stage was not opened for capture.');
    const stats = renderStage(scene);
    await Promise.all([staging.mapAsync(GPUMapMode.READ), validation]);
    try {
      if (failure) throw failure;
      const bytes = new Uint8Array(staging.getMappedRange());
      const image = context.createImageData(targetWidth, targetHeight);
      const line = targetWidth * 4;
      if (line === pitch) image.data.set(bytes);
      else for (let y = 0; y < targetHeight; y++) image.data.set(bytes.subarray(y * pitch, y * pitch + line), y * line);
      context.putImageData(image, 0, 0);
      return stats;
    } finally { staging.unmap(); }
  }
  return { canvas, profile, render: renderStage, ready, capture, dispose, unsupported,
    get stats() { return stats; }, get failure() { return failure; } };
}
