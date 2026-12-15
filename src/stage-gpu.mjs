// This factory also ships in opt-in game pages. It uses no Node imports.
// Callers keep the WebGL2 renderer available for unsupported scene features.
export async function createGPUStage(canvas, graphics, shader, { antialias = true, readback = false, onFailure, waveSolver } = {}) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return;
  const context = readback ? canvas.getContext('2d', { alpha: false, willReadFrequently: true }) : canvas.getContext('webgpu');
  if (!context) return;
  const device = await adapter.requestDevice();
  const { queue } = device;
  const waves = waveSolver?.(device);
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
  const hdr = 'rgba16float', packed = 'rgb10a2unorm';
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
  const skinPoseLayout = { arrayStride: 44, stepMode: 'instance',
    attributes: [...poseLayout.attributes, { shaderLocation: 14, offset: 40, format: 'float32' }] };
  function vertexLayout(data) {
    const start = data.paint ? 24 : 60;
    const attributes = Array.from({ length: start / 12 }, (_, i) => ({ shaderLocation: i, offset: i * 12, format: 'float32x3' }));
    if (data.textured) attributes.push({ shaderLocation: 5, offset: start, format: 'float32x2' });
    if (data.tangentData) attributes.push({ shaderLocation: 6, offset: start + 8, format: 'float32x4' });
    if (data.channelData) {
      const offset = start + (data.tangentData ? 24 : 8);
      attributes.push({ shaderLocation: 7, offset, format: 'float32x4' }, { shaderLocation: 8, offset: offset + 16, format: 'float32x4' });
    }
    if (data.skinned && !data.rigid) {
      const weights = data.stride * 4 - 16;
      attributes.push({ shaderLocation: 12, offset: weights - (data.paint ? 4 : 16), format: data.paint ? 'uint8x4' : 'float32x4' },
        { shaderLocation: 13, offset: weights, format: 'float32x4' });
    }
    return { arrayStride: data.stride * 4, attributes };
  }
  function buffer(data, usage) {
    // Mapped allocations need whole words, including an odd triangle
    // count with 16-bit indices. The extra half-word is never drawn.
    const size = Math.ceil(data.byteLength / 4) * 4;
    const result = device.createBuffer({ size, usage, mappedAtCreation: true });
    new data.constructor(result.getMappedRange()).set(data);
    result.unmap();
    return result;
  }
  // Three sun maps and up to four spots + two six-sided lamp views.
  const maxLampViews = 16;
  const seaOffset = 59 * 4 + maxLampViews * 16;
  const panelOffset = seaOffset + 12;
  const mirrorOffset = panelOffset + 4 * 16;
  const mistOffset = mirrorOffset + 4;
  const sphereOffset = mistOffset + 12;
  const globals = new Float32Array(sphereOffset + 64);
  let panelTable;
  const camera = device.createBuffer({ size: globals.byteLength, usage: uniform | GPUBufferUsage.COPY_DST });
  const binding = (binding, resource) => ({ binding, resource });
  const constant = (slot, buffer) => binding(slot, { buffer });
  const paletteLayout = { binding: 16, visibility: V, buffer: { type: 'read-only-storage' } };
  const skins = graphics.stageSkins();
  let palette = device.createBuffer({ size: 48, usage: GPUBufferUsage.STORAGE });
  const frameBindings = [
    paletteLayout,
    { binding: 0, visibility: V | F, buffer: {} },
    { binding: 1, visibility: F, texture: {} },
    { binding: 2, visibility: F, sampler: {} },
    { binding: 3, visibility: F, texture: { sampleType: 'depth', viewDimension: '2d-array' } },
    { binding: 4, visibility: F, sampler: { type: 'comparison' } },
    { binding: 5, visibility: F, texture: {} },
    { binding: 6, visibility: F, texture: {} },
    { binding: 7, visibility: F, sampler: {} },
    { binding: 8, visibility: F, texture: { sampleType: 'depth', viewDimension: '2d-array' } },
    { binding: 9, visibility: F, texture: { viewDimension: '2d-array' } },
    { binding: 10, visibility: F, texture: {} },
    { binding: 11, visibility: F, texture: { viewDimension: '2d-array' } },
    { binding: 12, visibility: F, buffer: { type: 'read-only-storage' } },
    { binding: 13, visibility: F, texture: { sampleType: 'depth', viewDimension: '2d-array' } },
    { binding: 14, visibility: F, texture: { sampleType: 'depth', viewDimension: '2d-array' } },
    { binding: 15, visibility: F, texture: { viewDimension: '2d-array' } },
    { binding: 17, visibility: F, buffer: {} },
  ];
  // Keep the sky and display passes independent of the stage maps.
  // The portable limit is sixteen sampled textures per fragment stage.
  const screenOnly = ({ binding }) => [0, 2, 5, 7].includes(binding);
  const mainLayout = device.createBindGroupLayout({ entries: frameBindings });
  const skyLayout = device.createBindGroupLayout({ entries: frameBindings.filter(screenOnly) });
  const screenLayout = device.createPipelineLayout({ bindGroupLayouts: [skyLayout] });
  const depthLayout = device.createBindGroupLayout({ entries: [
    paletteLayout,
    { binding: 0, visibility: V | F, buffer: {} }, { binding: 5, visibility: V | F, buffer: {} },
  ] });
  const depthPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [depthLayout] });
  const layers = Array.from({ length: maxLampViews }, (_, i) => buffer(new Uint32Array([i, 0, 0, 0]), uniform));
  const depthBindings = () => layers.map(layer => device.createBindGroup({ layout: depthLayout, entries: [
    constant(0, camera), constant(5, layer), constant(16, palette),
  ] }));
  let depthGroups = depthBindings();
  function uploadSkins({ joints, actors, poses, data, grow, first, last, bytes, morphs }) {
    if (!actors) return;
    Object.assign(stats, { joints, actors, jointPoses: poses, jointBytes: bytes }, morphs);
    if (grow) {
      resident += data.byteLength - (palette.size === 48 ? 0 : palette.size);
      palette.destroy();
      palette = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      frameGroup = undefined;
      depthGroups = depthBindings();
    }
    if (bytes) queue.writeBuffer(palette, first * 48, data, first * 12, (last - first) * 12);
  }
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
  let post, bloomPrograms, linearProgram, opaqueProgram, refracted;
  function resize(mode) {
    if (canvas.width === targetWidth && canvas.height === targetHeight && mode === (post?.mode ?? '')) return;
    if (post) {
      for (const texture of post.textures) texture.destroy();
      post = undefined;
    }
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
    if (samples > 1) color = device.createTexture({ size, sampleCount: samples,
      format: mode === 'opaque' ? packed : mode ? hdr : format,
      usage: mode === 'opaque' ? render | sampled : render });
    if (mode) post = displayTargets(size, mode);
  }
  function prepareBloom() {
    const compute = GPUShaderStage.COMPUTE;
    const layout = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: compute, buffer: {} },
      { binding: 1, visibility: compute, texture: {} },
      { binding: 2, visibility: compute, storageTexture: { format: hdr } },
      { binding: 3, visibility: compute, sampler: {} },
    ] });
    const pipeline = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const steps = {};
    for (const bloomStep of ['first', 'half', 'horizontal', 'vertical']) {
      const module = device.createShaderModule({ code: shader({ bloomStep }), label: 'bloom ' + bloomStep });
      steps[bloomStep] = device.createComputePipeline({ layout: pipeline, compute: { module, entryPoint: 'bloom' } });
    }
    stats.compilations += 4;
    return { steps, layout, ...prepareDisplay('bloom') };
  }
  function prepareDisplay(mode) {
    const images = device.createBindGroupLayout({ entries: Array.from({ length: mode === 'bloom' ? 6 : 1 },
      (_, binding) => ({ binding, visibility: F, texture: mode === 'opaque'
        ? { multisampled: true, sampleType: 'unfilterable-float' } : {} })) });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [skyLayout, images] });
    function compile(backdrop) {
      const module = device.createShaderModule({ code: shader({ composite: mode, backdrop }), label: mode + ' composite' });
      stats.compilations++;
      return device.createRenderPipeline({
        layout, vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [{ format }] },
      });
    }
    // The opaque pass has to read four samples per pixel. Keep the
    // panorama lookup out of that shader when the sky is a solid color.
    let flat, sky;
    return { images, join: shown => mode === 'opaque' && !shown ? flat ??= compile(false) : sky ??= compile(true) };
  }
  function displayTargets(size, mode) {
    if (mode === 'opaque') {
      const { images, join } = opaqueProgram ??= prepareDisplay(mode);
      const group = device.createBindGroup({ layout: images, entries: [binding(0, color.createView())] });
      return { mode, join, group, passes: [], textures: [] };
    }
    const { steps, images, layout, join } = mode === 'bloom'
      ? bloomPrograms ??= prepareBloom() : linearProgram ??= prepareDisplay(mode);
    const textures = [];
    function target(size, usage) {
      const image = device.createTexture({ size, format: hdr, usage: sampled | usage });
      textures.push(image);
      return image.createView();
    }
    const scene = target(size, render | GPUTextureUsage.COPY_SRC);
    const views = [scene];
    const passes = [];
    let [width, height] = size;
    function step(pipeline, from, to) {
      const group = device.createBindGroup({ layout, entries: [
        constant(0, camera), binding(1, from), binding(2, to), binding(3, smoothRead),
      ] });
      passes.push({ group, pipeline, x: Math.ceil(width / 8), y: Math.ceil(height / 8) });
    }
    for (let i = 0; steps && i < 5; i++) {
      width = Math.ceil(width / 2);
      height = Math.ceil(height / 2);
      const a = target([width, height], GPUTextureUsage.STORAGE_BINDING);
      const b = target([width, height], GPUTextureUsage.STORAGE_BINDING);
      step(i ? steps.half : steps.first, views.at(-1), a);
      step(steps.horizontal, a, b);
      step(steps.vertical, b, a);
      views.push(a);
    }
    return { mode, join, scene, image: textures[0], textures, passes, group: device.createBindGroup({
      layout: images, entries: views.map((view, i) => binding(i, view)),
    }) };
  }
  function displayPass(encoder, screen, shown) {
    if (post.passes.length) {
      const spread = encoder.beginComputePass();
      for (const { pipeline, group, x, y } of post.passes) {
        spread.setPipeline(pipeline);
        spread.setBindGroup(0, group);
        spread.dispatchWorkgroups(x, y);
        stats.dispatches++;
      }
      spread.end();
    }
    stats.resolvePasses = 1;
    stats.resolveMode = post.mode;
    const join = encoder.beginRenderPass({ colorAttachments: [{
      view: screen, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1],
    }] });
    join.setPipeline(post.join(shown));
    join.setBindGroup(0, skyGroup);
    join.setBindGroup(1, post.group);
    join.draw(3);
    join.end();
  }

  const skies = new Map();
  const clearVeil = device.createTexture({ size: [1, 1], format: 'r8unorm', usage: sampled });
  // Reflections and underwater visibility need just one sample per pixel.
  // They share a depth texture. Never bind a layer while drawing into it.
  const curvature = device.createBuffer({ size: 128 * 128 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  let pool, poolDepth, lastLens, currentPool, currentCurvature;
  // Two compute passes, reusing the reflection texture for the result.
  // The filter and its full-size scratch image are lazy.
  let mirrorFilter, mirrorTemp;
  function freeMirrorTemp() {
    mirrorTemp?.image.destroy();
    mirrorTemp = undefined;
  }
  function softenMirror(encoder, blur) {
    const { taps } = graphics.mirrorKernel(blur);
    if (!mirrorFilter) {
      const weights = device.createBuffer({ size: taps.byteLength, usage: uniform | GPUBufferUsage.COPY_DST });
      const steps = ['x', 'y'].map(mirrorBlur => {
        const module = device.createShaderModule({ code: shader({ mirrorBlur }), label: 'reflection blur ' + mirrorBlur });
        return device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'soften' } });
      });
      stats.compilations += steps.length;
      mirrorFilter = { weights, steps };
    }
    const { weights, steps } = mirrorFilter;
    if (!mirrorTemp) {
      const image = device.createTexture({ size: [targetWidth, targetHeight], format: hdr,
        usage: sampled | GPUTextureUsage.STORAGE_BINDING });
      const temp = image.createView(), source = pool.createView({ dimension: '2d' });
      const groups = steps.map((step, i) => device.createBindGroup({ layout: step.getBindGroupLayout(0),
        entries: [constant(0, weights), binding(1, i ? temp : source), binding(2, i ? source : temp), binding(3, smoothRead)] }));
      mirrorTemp = { image, groups };
    }
    queue.writeBuffer(weights, 0, taps);
    const pass = encoder.beginComputePass();
    for (const [i, step] of steps.entries()) {
      pass.setPipeline(step);
      pass.setBindGroup(0, mirrorTemp.groups[i]);
      pass.dispatchWorkgroups(Math.ceil(targetWidth / 8), Math.ceil(targetHeight / 8));
      stats.dispatches++;
    }
    pass.end();
  }
  function waterTargets(layers, lens) {
    if (pool?.width !== targetWidth || pool.height !== targetHeight || pool.depthOrArrayLayers !== layers) {
      pool?.destroy();
      poolDepth?.destroy();
      freeMirrorTemp();
      pool = device.createTexture({ size: [targetWidth, targetHeight, layers], format: hdr,
        usage: render | sampled | (layers === 1 ? GPUTextureUsage.STORAGE_BINDING : 0) });
      poolDepth = device.createTexture({ size: [targetWidth, targetHeight], format: depth, usage: render });
    }
    if (lens?.values && lens.values !== lastLens) queue.writeBuffer(curvature, 0, lens.values);
    lastLens = lens?.values;
  }
  let currentSky, sunMaps, lampMaps, frameGroup, skyGroup;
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
  const mainShadows = {}, mirrorShadows = {};
  function freeShadow(old) {
    old?.solid.destroy();
    old?.panes?.destroy();
    old?.pass?.destroy();
  }
  function freeMirrorShadows() {
    if (mirrorShadows.sun) {
      freeShadow(mirrorShadows.sun);
      freeShadow(mirrorShadows.lamps);
      mirrorShadows.sun = mirrorShadows.lamps = frameGroup = undefined;
    }
  }
  function shadowTextures(old, size, layers, veiled) {
    if (old?.size === size && old.layers === layers && old.veiled === veiled) return old;
    freeShadow(old);
    frameGroup = undefined;
    const settings = { size: [size, size, layers], usage: render | sampled };
    const solid = device.createTexture({ ...settings, format: depth });
    const panes = veiled ? device.createTexture({ ...settings, format: depth }) : undefined;
    const pass = veiled ? device.createTexture({ ...settings, format: 'r8unorm' }) : undefined;
    return { size, layers, solid, panes, pass, veiled, keys: [] };
  }
  function frameTextures(size, layers, lamps, sky, veiled, glass, reflections, capture, lens = curvature) {
    const source = post ? hdr : format;
    if (refracted && (refracted.width !== targetWidth || refracted.height !== targetHeight || refracted.format !== source)) {
      refracted.destroy();
      refracted = frameGroup = undefined;
    }
    if (glass && !refracted) {
      refracted = device.createTexture({ size: [targetWidth, targetHeight], format: source, usage: upload });
      frameGroup = undefined;
    }
    // Mirror views omit the water itself. Keep their caster lists and
    // projections from displacing the main maps on every frame. Cap the
    // extra shadow storage at 64 MiB and reuse one set above that size.
    const lampSize = lamps[0]?.size ?? 1;
    const bytes = (size * size * layers + lampSize * lampSize * (lamps.length || 1)) * (veiled ? 9 : 4);
    const separate = capture && bytes <= 64 * 1024 * 1024;
    if (capture && !separate) freeMirrorShadows();
    const maps = separate ? mirrorShadows : mainShadows;
    if (maps.sun !== sunMaps || maps.lamps !== lampMaps) frameGroup = undefined;
    sunMaps = maps.sun = shadowTextures(maps.sun, size, layers, size > 1 && veiled);
    lampMaps = maps.lamps = shadowTextures(maps.lamps, lampSize, lamps.length || 1, Boolean(lamps.length && veiled));
    if (frameGroup && currentSky === sky && currentPool === reflections && currentCurvature === lens) return;
    currentCurvature = lens;
    currentPool = reflections;
    const array = texture => texture.createView({ dimension: '2d-array' });
    const entries = [
      constant(0, camera), binding(1, reflective.createView()), binding(2, smoothRead),
      binding(3, array(sunMaps.solid)), binding(4, compare),
      binding(5, (sky?.radiance ?? reflective).createView()), binding(6, (sky?.irradiance ?? reflective).createView()),
      binding(7, skySampler),
      binding(8, array(sunMaps.panes ?? sunMaps.solid)), binding(9, array(sunMaps.pass ?? clearVeil)),
      binding(10, (refracted ?? reflective).createView()),
      binding(11, array(reflections ?? reflective)), constant(12, lens),
      binding(13, array(lampMaps.solid)), binding(14, array(lampMaps.panes ?? lampMaps.solid)),
      binding(15, array(lampMaps.pass ?? clearVeil)), constant(16, palette), constant(17, panelTable ?? camera),
    ];
    frameGroup = device.createBindGroup({ layout: mainLayout, entries });
    if (!skyGroup || currentSky !== sky) {
      currentSky = sky;
      skyGroup = device.createBindGroup({ layout: skyLayout, entries: entries.filter(screenOnly) });
    }
  }

  function frameUniforms({ view, light, fieldTime, background, sphereData }, axes, projection, areas, water, views) {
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
    for (const [i, lampView] of views.entries()) {
      const at = 236 + i * 16;
      f.set([...lampView.at, lampView.spread, ...lampView.toward, lampView.reach,
        ...lampView.right, lampView.size, ...lampView.up], at);
    }
    let first = 0;
    for (const [i, lamp] of (light?.lamps ?? []).entries()) {
      const at = 68 + i * 16;
      f.set([...lamp.at, first], at);
      if (lamp.shadows) first += lamp.toward ? 1 : 6;
      f.set(energy(lamp.color, lamp.strength), at + 4);
      f.set([...(lamp.toward ?? [0, -1, 0]), lamp.shadows ?? 0], at + 8);
      const spread = lamp.angle * Math.PI / 180;
      f.set(lamp.toward ? [lamp.reach, Math.cos(spread), Math.cos(spread * (1 - lamp.soft)), 1] : [lamp.reach, 0, 0, 0], at + 12);
    }
    f.set([targetWidth, targetHeight, image?.blur ?? 0, image?.shown ? (image.shownAt ?? image.strength) / image.strength : -1], 196);
    if (currentSky) f.set(currentSky.byRoughness, 200);
    f.set(energy(background), 220);
    f.set([light?.bloom?.threshold ?? 0, light?.bloom?.strength ?? 0], 224);
    if (water) {
      const { level, clear, lens, time } = water;
      f.set(water.plane ?? [0, 1, 0, level], mirrorOffset);
      f[226] = time;
      f[227] = lens?.scale ?? 0;
      f.set([level, clear, lens?.top ?? level, lens?.size ?? 0], 228);
      if (lens?.size) f.set([lens.x, lens.z, lens.width, lens.depth], 232);
    }
    if (light?.panels?.length) f.set(graphics.panels.uniforms(light.panels, graphics.linear), panelOffset);
    if (sphereData) f.set(sphereData, sphereOffset);
    if (light?.mist) f.set(graphics.mist.uniforms(light, graphics.linear, view.mistSample), mistOffset);
    if (light?.water) f.set(graphics.underwater.uniforms(light, fieldTime, graphics.linear), seaOffset);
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
    const veilPipeline = device.createPipelineLayout({ bindGroupLayouts: [depthLayout, layout] });
    const result = { layout, pipeline, veilPipeline };
    layouts.set(mask, result);
    return result;
  }
  function storeImage(image, colorMap, linearFilter) {
    const decode = colorMap && linearFilter;
    const key = image.id + (decode ? ':linear' : colorMap ? ':color' : ':data');
    let stored = textures.get(key);
    if (!stored) {
      const levels = graphics.mipLevels(image, colorMap);
      const texture = device.createTexture({ size: [image.width, image.height], format: decode ? 'rgba8unorm-srgb' : 'rgba8unorm',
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
  function material(range, paint) {
    const { mirror } = range;
    const drift = mirror?.drift;
    const maps = slots.map(slot => Boolean(range[slot] && (slot !== 'normalMap' || range.normalScale > 0 || drift)));
    const mask = maps.reduce((bits, yes, i) => bits | (+yes << i), 0);
    const { layout, pipeline, veilPipeline } = materialLayout(mask, maps);
    const film = range.iridescence, grain = range.anisotropy;
    const base = paint ? 136 : 124;
    const data = new Float32Array(base + (film ? 4 : 0) + (grain ? 4 : 0));
    if (film) data.set([film.thicknessNm, film.ior, film.amount], base);
    if (grain) data.set(graphics.brushing.parameters(grain), data.length - 4);
    if (paint) {
      data.set([...paint.albedo, paint.surface[0], ...paint.glow, paint.surface[1], ...paint.tint], 124);
    }
    const { fields, placements, repeat } = range;
    const field = fields && graphics.fields.shader([fields], 'wgsl');
    const bindingInfo = field?.bindings.get(fields);
    data.set([range.clearcoat ?? 0, range.clearcoatRoughness ?? 0.1, bindingInfo?.slot ?? 0, range.normalScale ?? 0]);
    data.set([...(placements ? [1, 1] : repeat ?? [1, 1]), range.normalRepeat ?? 1, placements ? 1 : 0], 4);
    const linearFilter = Boolean(range.filter?.linear);
    const isotropic = range.filter?.taps === 1;
    data.set([range.soft ? range.filter?.taps ?? 8 : 0, range.opacity ?? 1, 1 - (range.shadowOpacity ?? range.opacity ?? 1)], 8);
    if (bindingInfo) data.set(bindingInfo.data, 16);
    const { glass } = range;
    if (glass) {
      data.set([glass.amount, glass.ior, glass.thickness, glass.dispersion], 12);
      data.set([...energy(glass.tint), glass.distance ? 1 / glass.distance : 0], 112);
    }
    if (mirror) data.set([mirror.ripple, mirror.clear ?? 0, +!!mirror.planar], 116);
    if (drift) data.set([...energy(drift.glitter), drift.speed], 120);
    const parameters = buffer(data, uniform);
    const entries = [constant(0, parameters)];
    const images = [];
    for (const [i, present] of maps.entries()) if (present) {
      const slot = slots[i];
      const stored = storeImage(range[slot], i === 0 || i === 3, linearFilter);
      images.push(stored);
      const coords = placements?.[slot];
      const wrap = Boolean((repeat && coords?.set !== 1) || coords?.wrap || (i === 1 && range.normalRepeat));
      entries.push(binding(i * 2 + 1, stored.view), binding(i * 2 + 2, samplers[drift && i === 1 ? 3 : +range.soft + 2 * +wrap]));
    }
    const group = device.createBindGroup({ layout, entries });
    return { group, maps, mask, pipeline, veilPipeline, parameters, images, field, linearFilter, isotropic, glass: Boolean(glass),
      iridescent: Boolean(film), brushed: Boolean(grain), coated: Boolean(range.clearcoat), noShadow: range.noShadow, doubleSided: Boolean(range.doubleSided),
      mirror: Boolean(mirror), drift: Boolean(drift), pane: Boolean(range.opacity), offset: range.offset, count: range.count };
  }

  function geometry(mesh, dynamic, skinned = false) {
    if (meshes.has(mesh)) {
      const entry = meshes.get(mesh);
      meshes.delete(mesh);
      meshes.set(mesh, entry);
      return entry;
    }
    const data = graphics.drawBuffers(mesh, skinned, dynamic);
    const compact = Boolean(data.paint);
    const ranges = data.ranges.map(range => material(range, data.paint));
    const vertices = buffer(data.vertices, GPUBufferUsage.VERTEX | (dynamic ? GPUBufferUsage.STORAGE : 0));
    const indices = buffer(data.indices, GPUBufferUsage.INDEX | (dynamic ? GPUBufferUsage.STORAGE : 0));
    const motion = dynamic ? waves.prepare(mesh, data, vertices, indices) : undefined;
    const bytes = vertices.size + indices.size + ranges.length * (compact ? 544 : 496) +
      ranges.reduce((bytes, range) => bytes + (range.iridescent ? 16 : 0) + (range.brushed ? 16 : 0), 0) + (motion?.bytes ?? 0);
    const { textured, tangentData, channelData } = data;
    const panes = ranges.filter(range => range.pane);
    const result = { id: ++serial, bytes, ranges, solid: data.solid, shadowSolid: data.shadowSolid ?? data.solid, panes,
      depthSpans: graphics.paneSpans(panes),
      shape: { textured, tangentData, channelData, skinned, compact, morphed: Boolean(data.morphed), morphAxes: data.morphAxes, morphGroups: data.morphGroups,
        rigid: Boolean(data.rigid), vertexColors: Boolean(data.vertexColors),
        dielectricOnly: mesh.every(part => !part.fields && part.material?.metallic === 0),
        matte: !mesh.some(part => part.material),
        faceted: !motion && !skinned && !mesh.some(part => part.normals || part.smooth) },
      vertices, motion, revision: 0,
      indices, indexFormat: data.indices.BYTES_PER_ELEMENT === 2 ? 'uint16' : 'uint32',
      layout: vertexLayout(data), count: data.indices.length,
    };
    stats.geometryBytes += bytes;
    resident += bytes;
    meshes.set(mesh, result);
    return result;
  }
  function discard(entry) {
    entry.motion?.dispose();
    entry.vertices.destroy();
    entry.indices.destroy();
    entry.visible?.buffer.destroy();
    entry.casters?.buffer.destroy();
    if (entry.shadowSubsets) for (const slot of entry.shadowSubsets) entry[slot]?.buffer.destroy();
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
    const skinned = entry.shape.skinned, stride = skinned ? 11 : 10;
    if (!state || list.length * stride > state.values.length) {
      if (state) {
        state.buffer.destroy();
        resident -= state.values.byteLength;
        entry.bytes -= state.values.byteLength;
      }
      const values = new Float32Array(list.length * stride);
      const buffer = device.createBuffer({ size: values.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      entry[name] = state = { buffer, values, count: 0, version: 0 };
      entry.bytes += values.byteLength;
      resident += values.byteLength;
    }
    if (graphics.stageInstances(list, state.values, true, skinned) || state.count !== list.length) {
      state.count = list.length;
      state.version = ++serial;
      stats.poseBytes += state.count * stride * 4;
      queue.writeBuffer(state.buffer, 0, state.values, 0, state.count * stride);
    }
    return state;
  }

  const blend = {
    color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
  };
  function pipeline(entry, range, light, shadow, capture = '', cover = false) {
    const raw = Boolean(post || capture);
    const compactColor = !capture && !shadow && post?.mode === 'opaque';
    const linearDisplay = compactColor || !capture && post?.mode === 'linear';
    const mirror = Boolean(light && range?.mirror);
    const glass = !capture && range?.glass;
    const veil = shadow && Boolean(range);
    const pane = Boolean(!shadow && range?.pane);
    const doubleSided = Boolean(!shadow && range?.doubleSided);
    const film = Boolean(!shadow && light && range?.iridescent);
    const brushed = Boolean(!shadow && light && range?.brushed);
    const filtered = Boolean((sunMaps.veiled || lampMaps.veiled) && !pane && !shadow);
    const localShadows = lampMaps.size > 1;
    const fogged = Boolean(light?.fog), toned = Boolean(light?.tone && light.tone !== 'none');
    const lamps = light?.lamps?.length ?? 0;
    const spheres = shadow ? 0 : (light?.spheres?.length ?? 0);
    const panels = shadow ? 0 : (light?.panels?.length ?? 0);
    const shadowed = light?.shadows > 0;
    const { layout, shape, spinning } = entry;
    const submerged = Boolean(light?.water && !shadow);
    const mist = Boolean(light?.mist && !shadow && !capture);
    const vertexLight = Boolean(light && !spheres && !mist && !submerged && !capture && !mirror && !filtered && !shadow && !light.image && !lamps && !panels && sunMaps.layers === 1 &&
      shape.faceted && shape.matte && !shape.textured && !range.field && !doubleSided);
    const key = [film, brushed, doubleSided, mirror, range?.drift, capture, glass, pane, cover, veil, filtered, raw, linearDisplay, compactColor, Boolean(light?.image), vertexLight, spinning, layout.arrayStride, shape.skinned, shape.compact, shape.morphed, shape.morphAxes, shape.morphGroups, shape.rigid, shape.vertexColors, shape.dielectricOnly, shape.tangentData, shape.channelData, shape.faceted, shape.matte,
      Boolean(light), submerged, mist, lamps, spheres, panels, shadowed, localShadows, shadow, range?.mask, range?.coated, toned, fogged, range?.linearFilter, range?.isotropic, range?.field?.key].join();
    let result = programs.get(key);
    if (result) {
      programs.delete(key);
    } else {
      const air = mist ? graphics.mist.shader('wgsl', shadowed, filtered, lamps, localShadows) : '';
      const medium = submerged ? graphics.underwater.shader('wgsl') : '';
      const sphereProgram = spheres ? graphics.sphereShadows.shader('wgsl', spheres, panels) : '';
      const panelProgram = panels ? graphics.panels.shader('wgsl', panels, spheres) : '';
      const filmProgram = film ? graphics.thinFilm.shader('wgsl') : '';
      const grainProgram = brushed ? graphics.brushing.shader('wgsl') : '';
      const code = shader({ ...shape, medium, air, sphereProgram, panelProgram, filmProgram, grainProgram, doubleSided, capture, mirror, coated: range?.coated, toned, fogged, drift: mirror && range.drift, glass, veil, filtered, raw, linearDisplay, compactColor, imaged: Boolean(light?.image), vertexLight, spinning, lit: Boolean(light), lamps, shadow, shadowed, localShadows, maps: range?.maps, linearFilter: range?.linearFilter, isotropic: range?.isotropic, field: range?.field?.source() });
      const module = device.createShaderModule({ code, label: shadow ? 'stage depth' : 'stage color' });
      result = device.createRenderPipeline({
        label: shadow ? 'stage shadow' : 'stage',
        layout: veil ? range.veilPipeline : shadow ? depthPipelineLayout : range.pipeline,
        vertex: { module, entryPoint: 'vs', buffers: [layout, shape.skinned ? skinPoseLayout : poseLayout] },
        ...((!shadow || veil || shadow === 'local') && { fragment: { module, entryPoint: cover ? 'cover' : 'fs',
          targets: shadow && !veil ? [] : [{ format: veil ? 'r8unorm' : compactColor ? packed : raw ? hdr : format,
            ...(cover ? { writeMask: 0 } : pane ? { blend } : {}) }] } }),
        primitive: { topology: 'triangle-list', cullMode: shadow || doubleSided ? 'none' : 'back', frontFace: capture === 'reflection' ? 'cw' : 'ccw' },
        depthStencil: { format: depth, depthCompare: pane ? 'less-equal' : 'less', depthWriteEnabled: !pane || cover },
        multisample: { count: shadow || capture ? 1 : samples },
      });
      stats.compilations++;
      if (programs.size >= 64) programs.delete(programs.keys().next().value);
    }
    programs.set(key, result);
    return result;
  }

  function drawMist(pass, light) {
    const lamps = light.lamps?.length ?? 0, shadowed = light.shadows > 0;
    const localShadows = lampMaps.size > 1;
    const imaged = Boolean(light.image?.shown), filtered = Boolean(sunMaps.veiled || lampMaps.veiled);
    const key = ['mist', lamps, shadowed, localShadows, imaged, filtered, post?.mode].join();
    let pipeline = programs.get(key);
    if (!pipeline) {
      const compactColor = post?.mode === 'opaque';
      const code = shader({
        air: graphics.mist.shader('wgsl', shadowed, filtered, lamps, localShadows),
        horizon: graphics.mist.horizon(imaged), fogged: false, imaged, filtered, lamps, shadowed, localShadows,
        raw: Boolean(post), linearDisplay: compactColor || post?.mode === 'linear', compactColor,
      });
      const module = device.createShaderModule({ code, label: 'mist horizon' });
      pipeline = device.createRenderPipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [mainLayout] }),
        vertex: { module, entryPoint: 'skyVS' },
        fragment: { module, entryPoint: 'skyFS', targets: [{ format: compactColor ? packed : post ? hdr : format }] },
        depthStencil: { format: depth, depthCompare: 'less-equal', depthWriteEnabled: false },
        multisample: { count: samples },
      });
      if (programs.size >= 64) programs.delete(programs.keys().next().value);
      programs.set(key, pipeline);
      stats.compilations++;
    }
    pass.setPipeline(pipeline);
    pass.draw(3);
    stats.draws++;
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
    pass.setBindGroup(0, skyGroup);
    pass.draw(3);
  }
  const surfaces = new WeakMap(), translucent = new WeakMap();
  function blends({ mesh }) {
    if (!translucent.has(mesh)) translucent.set(mesh, mesh.some(part => part.opacity !== undefined || part.material?.glass));
    return translucent.get(mesh);
  }
  function mirrors({ mesh }) {
    if (!surfaces.has(mesh)) surfaces.set(mesh, mesh.some(part => part.mirror));
    return surfaces.get(mesh);
  }
  function unsupported({ light }) {
    const layers = light?.lamps?.reduce((n, lamp) => n + (lamp.shadows ? lamp.toward ? 1 : 6 : 0), 0);
    if (layers > maxLampViews) return 'more than 16 lamp shadow views';
  }
  const depthTarget = view => ({ view, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' });
  function bindMesh(pass, entry, instances) {
    pass.setVertexBuffer(0, entry.vertices);
    pass.setVertexBuffer(1, instances.buffer);
    pass.setIndexBuffer(entry.indices, entry.indexFormat);
  }

  function shadowPass(encoder, groups, light, maps, i, kind, key, include) {
    if (maps.keys[i] === key) {
      stats.reusedShadowMaps++;
      return;
    }
    maps.keys[i] = key;
    // All passes share the same command buffer. A partial batch needs its
    // own instance stream until submission. Full batches use the shared one.
    let selected = groups;
    if (include) {
      selected = [];
      const slot = kind + i;
      for (const group of groups.values()) {
        const { entry, all } = group;
        const run = graphics.shadowRange(all, include);
        if (!run) continue;
        if (run.poses === all) selected.push({ entry, casters: group.casters, from: run.from, count: run.count });
        else {
          (entry.shadowSubsets ??= new Set()).add(slot);
          selected.push({ entry, casters: poses(entry, run.poses, slot) });
        }
      }
    }
    const layer = { dimension: '2d', baseArrayLayer: i, arrayLayerCount: 1 };
    const pass = encoder.beginRenderPass({ colorAttachments: [],
      depthStencilAttachment: depthTarget(maps.solid.createView(layer)) });
    pass.setBindGroup(0, depthGroups[i]);
    stats.shadowPasses++;
    for (const { entry, casters, from = 0, count = casters.count } of selected.values()) {
      if (!entry.shadowSolid) continue;
      pass.setPipeline(pipeline(entry, undefined, light, kind));
      bindMesh(pass, entry, casters);
      pass.drawIndexed(entry.shadowSolid, count, 0, 0, from);
      stats.shadowDraws++;
      stats.shadowTriangles += count * entry.shadowSolid / 3;
    }
    pass.end();
    if (maps.veiled) {
      const filter = encoder.beginRenderPass({ colorAttachments: [{
        view: maps.pass.createView(layer), clearValue: [1, 1, 1, 1], loadOp: 'clear', storeOp: 'store',
      }], depthStencilAttachment: depthTarget(maps.panes.createView(layer)) });
      filter.setBindGroup(0, depthGroups[i]);
      for (const { entry, casters, from = 0, count = casters.count } of selected.values()) {
        if (!entry.panes.length) continue;
        bindMesh(filter, entry, casters);
        for (const range of entry.panes) {
          if (range.noShadow) continue;
          filter.setPipeline(pipeline(entry, range, light, kind));
          filter.setBindGroup(1, range.group);
          filter.drawIndexed(range.count, count, range.offset, 0, from);
          stats.shadowDraws++;
          stats.shadowTriangles += count * range.count / 3;
        }
      }
      filter.end();
    }
  }

  let skinRevision = 0;
  function draw(scene) {
    if (disposed) throw new Error('WebGPU stage is closed.');
    if (failure) throw failure;
    const reason = unsupported(scene);
    if (reason) throw new Error(`The WebGPU stage does not yet support ${reason}.`);
    const { light } = scene;
    const times = new Map();
    if (light?.spheres) scene = { ...scene, sphereData: graphics.sphereShadows.uniforms(light.spheres, scene.objects) };
    const skin = skins(scene.objects);
    const objects = skin.objects.map(o => {
      const { position, scale, yaw, drift, waved, wave } = o;
      if (waved && waves?.accepts(waved, wave, yaw, graphics.lensCells) && (!times.has(waved) || times.get(waved) === wave)) {
        times.set(waved, wave);
        return { mesh: waved, dynamic: true, wave, position, scale, yaw, drift };
      }
      return o.instance ? { ...o.instance, position, yaw, scale, drift } : o;
    });
    stats = { instances: objects.length, resolvePasses: 0, dispatches: 0, culled: 0, draws: 0, triangles: 0, compilations: 0,
      shadowDraws: 0, shadowTriangles: 0, shadowPasses: 0, reusedShadowMaps: 0,
      geometryBytes: 0, poseBytes: 0, imageBytes: 0 };
    uploadSkins(skin);
    skinRevision = skin.revision;
    // Opaque samples use one bit of coverage. Reading all four together
    // avoids allocating and writing an intermediate single-sample image.
    // Blending needs linear components, and bloom needs full-range light.
    resize(light?.bloom ? 'bloom' : !light || samples === 1 ? '' : objects.some(blends) ? 'linear' : 'opaque');
    const basis = graphics.cameraBasis(scene.view);
    const surface = light && objects.find(mirrors);
    let water;
    if (!surface) freeMirrorShadows();
    if (surface) {
      const level = surface.position[1];
      const clear = surface.mesh.find(part => part.mirror?.clear)?.mirror.clear ?? 0;
      let lens;
      if (clear && surface.dynamic) {
        const entry = geometry(surface.mesh, true);
        if (entry.motion.update(surface.wave, stats)) entry.revision++;
        lens = entry.motion.lens(surface);
      } else if (clear) lens = graphics.waterLens(surface);
      const others = objects.filter(object => !mirrors(object));
      const time = objects.find(object => object.drift !== undefined)?.drift ?? 0;
      const reflection = graphics.reflectedView(surface, scene.view, basis);
      water = { level, clear, lens, time, plane: reflection.plane, blur: reflection.blur };
      waterTargets(clear ? 2 : 1, lens);
      const view = { ...scene.view, eye: reflection.eye };
      drawView({ ...scene, view, objects: others }, reflection, water, 'reflection');
      if (clear) drawView({ ...scene, objects: others }, basis, water, 'below');
      stats.waterPasses = clear ? 2 : 1;
      stats.waterTriangles = stats.triangles;
      stats.triangles = stats.culled = 0;
    }
    if (!water?.blur && mirrorTemp) freeMirrorTemp();
    drawView({ ...scene, objects }, basis, water);
    while (meshes.size && (meshes.size > 256 || resident > 128 * 1024 * 1024)) {
      const oldest = meshes.keys().next().value;
      discard(meshes.get(oldest));
      meshes.delete(oldest);
    }
    stats.residentBytes = resident;
    return stats;
  }

  function drawView(scene, axes, water, capture = '') {
    const { light, view, objects } = scene;
    const inView = graphics.frustum(view, canvas.width / canvas.height, axes);
    const projection = light?.shadows > 0 && objects.length ? graphics.shadowFrame({ view, light, objects }) : undefined;
    const areas = projection ? [projection.focus, projection.around, projection].filter(Boolean) : [];

    const views = (light?.lamps ?? []).flatMap(lamp => lamp.shadows ? graphics.lampFrames(lamp) : []);
    const casting = projection || views.length;
    const groups = new Map();
    const panes = [];
    let veiled = false, glass = false;
    for (const object of objects) {
      const visible = object.dynamic || inView(object);
      if (!visible) {
        stats.culled++;
        if (!casting) continue;
      }
      let group = groups.get(object.mesh);
      if (!group) {
        const mesh = light || object.dynamic || object.jointBase ? object.mesh : graphics.unlitMesh(object.mesh);
        const entry = geometry(mesh, object.dynamic, Boolean(object.jointBase));
        if (object.jointBase) entry.revision = skinRevision;
        if (entry.motion?.update(object.wave, stats)) entry.revision++;
        group = { entry, all: [], seen: [] };
        groups.set(object.mesh, group);
      }
      if (group.entry.panes.length) {
        if (casting && group.entry.panes.some(range => !range.noShadow)) veiled = true;
        if (visible) {
          glass ||= Boolean(!capture && light && group.entry.panes.some(range => range.glass));
          const ahead = object.position.reduce((sum, x, i) => sum + (x - view.eye[i]) * axes.forward[i], 0);
          panes.push({ group, place: group.seen.length, ahead });
        }
      }
      if (visible) group.seen.push(object);
      if (casting) group.all.push(object);
    }
    if (!panelTable && light?.panels?.length) {
      panelTable = buffer(graphics.panels.data(), uniform);
      frameGroup = undefined;
    }
    frameTextures(projection?.size ?? 1, areas.length || 1, views, panorama(light?.image?.texture), veiled, glass,
      water && !capture ? pool : undefined, capture, water?.lens?.map);
    frameUniforms(scene, axes, projection, areas, water, views);
    for (const group of groups.values()) {
      const { entry, all, seen } = group;
      entry.spinning = (all.length ? all : seen).some(object => Boolean(object.spin));
      if (all.length) group.casters = poses(entry, all, 'casters');
      if (seen.length) group.visible = seen.length === all.length ? group.casters : poses(entry, seen, 'visible');
    }
    const encoder = device.createCommandEncoder();
    const casters = casting && Array.from(groups.values(), group => group.casters.version + '.' + group.entry.revision).join('/');
    for (const [i, area] of areas.entries()) {
      const key = [casters, area.center, area.radius, area.deep, light.toSun].join();
      shadowPass(encoder, groups, light, sunMaps, i, 'sun', key,
        area !== projection && graphics.shadowFrustum(projection, area));
    }
    for (const [i, lamp] of views.entries()) {
      const key = [casters, lamp.at, lamp.toward, lamp.reach, lamp.spread].join();
      shadowPass(encoder, groups, light, lampMaps, i, 'local', key, graphics.shadowFrustum(lamp));
    }
    const texture = !capture && (output ?? context.getCurrentTexture());
    const screen = texture && texture.createView();
    const target = capture ? pool.createView({ dimension: '2d', baseArrayLayer: +(capture === 'below'), arrayLayerCount: 1 })
      : post?.scene ?? screen;
    const msaa = !capture && color;
    const direct = msaa && post?.mode === 'opaque';
    const attachment = msaa ? { view: color.createView(), ...(!direct && { resolveTarget: target }) } : { view: target };
    const z = depthTarget((capture ? poolDepth : targetDepth).createView());
    let pass = encoder.beginRenderPass({ colorAttachments: [{
      ...attachment, clearValue: post || capture ? [0, 0, 0, 0] : [...display(scene.background), 1],
      loadOp: 'clear', storeOp: msaa && !direct && !glass ? 'discard' : 'store',
    }], depthStencilAttachment: z });
    pass.setBindGroup(0, frameGroup);
    for (const { entry, visible } of groups.values()) {
      if (!visible) continue;
      bindMesh(pass, entry, visible);
      for (const range of entry.ranges) {
        if (range.pane) continue;
        pass.setPipeline(pipeline(entry, range, light, false, capture));
        pass.setBindGroup(1, range.group);
        pass.drawIndexed(range.count, visible.count, range.offset);
        stats.draws++;
        stats.triangles += visible.count * range.count / 3;
      }
    }
    if (!capture && light?.mist) drawMist(pass, light);
    else if (!capture && light?.image?.shown && !post) drawBackground(pass);
    if (glass) {
      // Refracted rays must see an immutable opaque picture, even when
      // there are several volumes. Preserve individual coverage samples.
      pass.end();
      encoder.copyTextureToTexture({ texture: post?.image ?? texture }, { texture: refracted }, [targetWidth, targetHeight]);
      pass = encoder.beginRenderPass({ colorAttachments: [{
        ...attachment, loadOp: 'load', storeOp: color ? 'discard' : 'store',
      }], depthStencilAttachment: { ...z, depthLoadOp: 'load' } });
      pass.setBindGroup(0, frameGroup);
    }
    // Draw the nearest translucent surface of each object, back to front.
    // firstInstance selects a pose from the same immutable visible buffer.
    for (const { group: { entry, visible }, place } of panes.sort((a, b) => b.ahead - a.ahead)) {
      bindMesh(pass, entry, visible);
      for (const { range, count } of entry.depthSpans) {
        pass.setPipeline(pipeline(entry, range, light, false, capture, true));
        pass.setBindGroup(1, range.group);
        pass.drawIndexed(count, 1, range.offset, 0, place);
        stats.draws++;
      }
      for (const range of entry.panes) {
        pass.setPipeline(pipeline(entry, range, light, false, capture));
        pass.setBindGroup(1, range.group);
        pass.drawIndexed(range.count, 1, range.offset, 0, place);
        stats.draws++;
        stats.triangles += range.count / 3;
      }
    }
    pass.end();
    if (capture === 'reflection' && water.blur) softenMirror(encoder, water.blur);
    if (!capture && post) displayPass(encoder, screen, light?.image?.shown);
    if (!capture && output) encoder.copyTextureToBuffer({ texture: output }, { buffer: staging, bytesPerRow: pitch }, [targetWidth, targetHeight]);
    queue.submit([encoder.finish()]);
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
