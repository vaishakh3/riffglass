// Riffglass *scene* GLBs, after GLTFLoader r187 has loaded a trusted file.
// Play the lens and lamp tracks it skips alongside your AnimationMixer.
// The exporter writes one scene, one linear clip and one shared time grid.
export async function scenePointers({ parser, scene, animations }) {
  const json = parser.json;
  function check(ok, message) {
    if (!ok) throw new Error('Riffglass scene GLB: ' + message);
  }
  const animation = json.animations?.[0];
  const channels = animation?.channels ?? [];
  check((json.animations?.length ?? 0) <= 1 && Array.isArray(channels) && channels.length <= 65_536, 'expected one clip');
  const tracks = channels.filter(c => c.target.path === 'pointer');
  const updates = [], finish = [];
  let duration = animations[0]?.duration ?? 0, time;

  function seek(seconds) {
    check(Number.isFinite(seconds), 'use finite seconds');
    if (!time) return;
    const t = Math.max(0, Math.min(duration, seconds));
    let left = 0, right = time.length - 1;
    while (right - left > 1) {
      const mid = (left + right) >>> 1;
      if (t < time[mid]) right = mid;
      else left = mid;
    }
    const phase = (t - time[left]) / (time[right] - time[left]);
    for (const update of updates) update(left, phase);
    for (const complete of finish) complete();
  }
  if (!tracks.length) return { duration, seek };

  // Two lens values, two sun values and at most five per local lamp.
  check(tracks.length <= 2 + 2 + 8 * 5 && scene.children.length <= 1024, 'too many channels or root nodes');
  const pointers = new Set();
  for (const { target } of tracks) {
    const path = target.extensions?.KHR_animation_pointer?.pointer;
    check(typeof path === 'string' && path.length <= 80 && !pointers.has(path) &&
      target.node === undefined, 'invalid or duplicate pointer');
    pointers.add(path);
  }

  // The glTF indices survive renaming. Bind only exact destinations. Never
  // interpret a JSON pointer as a JavaScript property chain or track name.
  const bindings = new Map();
  function bind(path, valid, set, size = 1) {
    if (!pointers.has(path)) return;
    check(!bindings.has(path), 'ambiguous node');
    bindings.set(path, { valid, set, size });
  }
  const spots = [];
  for (const node of scene.children) {
    if (!node.isCamera && !node.isLight) continue;
    const index = parser.associations.get(node)?.nodes;
    check(Number.isSafeInteger(index) && index >= 0 && index < json.nodes.length, 'missing glTF node index');
    const definition = json.nodes[index];
    if (node.isCamera) {
      const count = bindings.size;
      check(definition.camera === 0, 'expected one camera');
      if (node.isPerspectiveCamera) {
        const fov = v => v >= Math.fround(10 * Math.PI / 180) && v <= Math.fround(140 * Math.PI / 180);
        bind('/cameras/0/perspective/yfov', fov, v => { node.fov = v * 180 / Math.PI; });
      } else {
        check(node.isOrthographicCamera, 'unsupported projection');
        // Half the allowed orthographic height, adjusted by the widest aspect.
        const magnitude = v => v >= Math.fround(0.005 / 8192) && v <= 10000 * 8192;
        bind('/cameras/0/orthographic/xmag', magnitude, v => { node.right = v; node.left = -v; });
        bind('/cameras/0/orthographic/ymag', magnitude, v => { node.top = v; node.bottom = -v; });
      }
      if (bindings.size > count) finish.push(() => node.updateProjectionMatrix());
    } else {
      const i = definition.extensions?.KHR_lights_punctual?.light;
      check(Number.isInteger(i) && i >= 0 && i < 9, 'bad lamp index');
      const path = '/extensions/KHR_lights_punctual/lights/' + i + '/';
      bind(path + 'intensity', v => v >= 0 && v <= Math.fround(4096 * Math.PI), v => { node.intensity = v; });
      bind(path + 'color', v => v >= 0 && v <= 1, (r, g, b) => node.color.setRGB(r, g, b, 'srgb-linear'), 3);
      if (node.isSpotLight || node.isPointLight) {
        bind(path + 'range', v => v > 0 && v <= 50000, v => { node.distance = v; });
      }
      if (node.isSpotLight) {
        const spot = json.extensions.KHR_lights_punctual.lights[i].spot;
        const inner = path + 'spot/innerConeAngle', outer = path + 'spot/outerConeAngle';
        if (!pointers.has(inner) && !pointers.has(outer)) continue;
        let a = spot.innerConeAngle, b = spot.outerConeAngle;
        bind(inner, v => v >= 0, v => { a = v; });
        bind(outer, v => v > 0 && v <= Math.fround(Math.PI / 2), v => { b = v; });
        spots.push({ inner, outer, spot });
        finish.push(() => { node.angle = b; node.penumbra = 1 - a / b; });
      }
    }
  }

  // Read only tightly packed float32 tracks in the embedded GLB buffer.
  check(bindings.size === pointers.size, 'unsupported target or missing root node');
  check(json.buffers.length === 1 && json.buffers[0].uri === undefined, 'expected an embedded buffer');
  const binary = await parser.getDependency('buffer', 0);
  let budget = 16 * 1024 * 1024; // 64 MiB of float32 values, including time.
  function read(index, width) {
    const a = Number.isInteger(index) && index >= 0 && json.accessors[index];
    const view = a && Number.isInteger(a.bufferView) && a.bufferView >= 0 && json.bufferViews[a.bufferView];
    check(view && view.buffer === 0 && view.byteStride === undefined && !view.extensions &&
      !a.sparse && (a.byteOffset ?? 0) === 0 && !a.normalized && a.componentType === 5126 &&
      a.type === (width === 1 ? 'SCALAR' : 'VEC3'), 'expected tightly packed float32 values');
    check(Number.isInteger(a.count) && a.count >= 2 && a.count <= 1_048_576 &&
      a.count * width <= budget, 'invalid or oversized accessor');
    budget -= a.count * width;
    const start = view.byteOffset ?? 0;
    check(Number.isSafeInteger(start) && start >= 0 && start % 4 === 0 &&
      view.byteLength === 4 * a.count * width && start + view.byteLength <= binary.byteLength, 'invalid buffer view');
    const bytes = new DataView(binary, start, view.byteLength);
    const data = new Float32Array(a.count * width);
    for (let i = 0; i < data.length; i++) data[i] = bytes.getFloat32(i * 4, true);
    return data;
  }
  const samples = new Map();
  let input;
  for (const track of tracks) {
    const path = track.target.extensions.KHR_animation_pointer.pointer;
    const sampler = Number.isInteger(track.sampler) && track.sampler >= 0 && animation.samplers[track.sampler];
    check(sampler && sampler.interpolation === 'LINEAR', 'expected linear keys');
    if (!time) {
      input = sampler.input;
      time = read(input, 1);
      check(time[0] === 0 && time.every((v, i) => Number.isFinite(v) && (!i || v > time[i - 1])), 'invalid clock');
      duration = time.at(-1);
    }
    const { size, valid, set } = bindings.get(path);
    const data = read(sampler.output, size);
    check(input === sampler.input && data.length === size * time.length &&
      data.every(v => Number.isFinite(v) && valid(v)), 'invalid samples');
    samples.set(path, data);
    const mix = (i, t) => data[i] + (data[i + size] - data[i]) * t;
    updates.push(size === 1 ? (i, t) => set(mix(i, t)) :
      (i, t) => set(mix(i * 3, t), mix(i * 3 + 1, t), mix(i * 3 + 2, t)));
  }
  // If just one angle changes, the other still comes from the original lamp.
  for (const { inner, outer, spot } of spots) {
    const a = samples.get(inner), b = samples.get(outer);
    check(time.every((_, i) => {
      const small = a?.[i] ?? spot.innerConeAngle, large = b?.[i] ?? spot.outerConeAngle;
      return small >= 0 && small < large && large <= Math.fround(Math.PI / 2);
    }), 'invalid cone');
  }
  return { duration, seek };
}
