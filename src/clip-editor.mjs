// The evaluator owns the weak maps for recorded appearances and object names.
// Standalone games that never edit a clip or take can omit this whole module.
export function createClipEditor({
  fault, charge, builtin, plans, schema, payload, zero, one, fraction, add, sub, mul, div, compare, show, tickTime, timeAt,
  rigChannels, sameRigidRig, reflectionProblem, validSceneMeshes, visibleObject, pathWake, lighting,
  cameraKeys, easings, curvedView, blendView, focusDistance, shutterAngle, validId, validAudioLevels, fullFrame, gainClip,
}) {
  const stageBinding = (take, name) => ({ id: `${take.game}/objects/${name}`, name });
  const shotMethods = new Set([
    'withView', 'withViews', 'onRail', 'aimOnRail', 'aimedAt', 'travelingWith', 'mountedOn',
    'withCamera', 'withCameras', 'withLens', 'withFocus', 'withShutter', 'withShutterTrack', 'focusedOn', 'pathTraced',
    'interpolated', 'onlyObjects', 'withoutObjects', 'withShadowMaps', 'withShadows', 'withShadowSphere', 'withGround',
    'underwater', 'withFog', 'withHaze', 'withMist', 'withLamp', 'withSpot',
    'withPanel', 'withPanelTrack', 'withBloom', 'graded',
  ]);
  const shotLayers = new Set(['trim', 'shot', 'score', 'narration', 'subtitled',
    'audio-route', 'audio-gain', 'audio-automation']);
  const appearances = new WeakMap();
  const eventClocks = new WeakMap();
  const objectNames = new WeakMap();
  function namesIn(clip) {
    const source = clip.take ?? clip.scene;
    if (!objectNames.has(source)) {
      const names = new Set();
      if (clip.take) {
        for (const [, , objects] of source.samples) for (const row of objects) names.add(row[0]);
      } else for (const node of source.nodes) names.add(node.id);
      objectNames.set(source, names);
    }
    return objectNames.get(source);
  }

  function recordedObject(take, index, id, loc) {
    const rows = take.samples[index]?.[2];
    if (!rows) return;
    charge(rows.length, loc);
    return rows.find(row => row[0] === id);
  }

  function measureTake(take, id, time, node) {
    if (take.format !== 'riffglass.stage-take/1') {
      fault('RG305', `${node.name}() needs a captured 3D game.`, node.loc);
    }
    const none = { variant: 'None', values: [] };
    const start = tickTime(take.startTick, take.tickRate), end = tickTime(take.endTick, take.tickRate);
    if (compare(time, start) < 0 || compare(time, end) > 0) return none;
    const index = Number(time.n * BigInt(take.tickRate) / time.d) - take.startTick;
    const before = recordedObject(take, index, id, node.loc);
    if (!before) return none;
    if (node.name === 'positionAt') {
      const [, , x, y, z] = before;
      return { variant: 'Some', values: [{ x, y, z }] };
    }
    const after = recordedObject(take, index + 1, id, node.loc);
    if (!after || before[1] !== after[1]) return none;
    const speed = Math.hypot(after[2] - before[2], after[3] - before[3], after[4] - before[4]) * take.tickRate;
    return { variant: 'Some', values: [speed] };
  }

  function rebindTake(take, entity, mesh, rig, loc) {
    const stage = take.format === 'riffglass.stage-take/1';
    const expectedBinding = stage ? stageBinding(take, entity.name) : take.binding;
    if (entity.id !== expectedBinding.id || entity.name !== expectedBinding.name) {
      fault('RG305', 'Appearance binding does not belong to this take.', loc);
    }
    const entry = take.rigs?.find(binding => binding.name === entity.name);
    if (!entry || entry.channels !== rigChannels(take.format)) {
      fault('RG305', `The take has no compatible recorded rig and pose channels for ${entity.name}.`, loc,
        ['Capture a new take from a game that declares a rigid rig for this binding.']);
    }
    if (entry.rig.id !== rig.id) {
      fault('RG305', `Replacement rig ${rig.id} does not match recorded rig ${entry.rig.id} for ${entity.name}.`, loc);
    }
    if (!sameRigidRig(entry.rig, rig)) {
      const describe = sockets => sockets.map(({ id, position }) => `${id} (${position.join(', ')})`).join('; ') || 'none';
      fault('RG305', `Replacement sockets are incompatible with recorded rig ${rig.id}.`, loc, [
        `Recorded sockets and local positions in meters: ${describe(entry.rig.sockets)}.`,
        `Replacement sockets and local positions in meters: ${describe(rig.sockets)}.`,
      ]);
    }
    const bindings = new Map(appearances.get(take));
    bindings.set(entity.name, { ...entry, id: entity.id, mesh });
    if (stage) {
      charge(take.samples.length, loc);
      for (const [, , objects] of take.samples) {
        charge(objects.length, loc);
        const meshes = objects.map(row => {
          const [id, index] = row, next = bindings.get(id)?.mesh;
          if (next?.[0]?.skin && row[7]?.clip) {
            for (const action of [row[7], row[7].blend]) if (action && !next[0].skin.clips.some(({ name }) => name === action.clip)) {
              fault('RG305', `Replacement mesh for ${id} is missing recorded clip ${action.clip}.`, loc);
            }
          }
          return next ?? take.scene.assets[index];
        });
        const mirrorError = reflectionProblem(meshes);
        if (mirrorError) fault('RG305', mirrorError, loc);
        if (!validSceneMeshes(meshes, objects.length > 256)) fault('RG305', 'The replacement appearance exceeds the mesh budget in a recorded frame.', loc);
      }
    }
    const edit = { ...take };
    appearances.set(edit, bindings);
    return edit;
  }

  // Work in the time of the clip the author sees. Map that interval
  // through any earlier cuts and speed changes, then rebuild the same
  // wrappers around the edited shot. Never descend through a mix of
  // pictures, where the choice of camera would be ambiguous.
  function editShot(node, target, values) {
    const layers = [];
    let source = target, offset = zero, speed = one;
    while (shotLayers.has(source.kind)) {
      charge(1, node.loc);
      layers.push(source);
      const rate = source.speed ?? one;
      offset = add(source.kind === 'trim' ? source.start : zero, mul(offset, rate));
      speed = mul(speed, rate);
      source = source.clip;
    }
    const rate = source.speed ?? one;
    offset = mul(offset, rate);
    speed = mul(speed, rate);
    const clock = { origin: add(source.start ?? zero, offset), speed, duration: mul(target.duration, speed) };
    // Camera, focus and shutter keys are relative to the original source start.
    // Apply the affine map once, preserving exact rational times.
    if (node.name === 'withViews' || node.name === 'withCameras' || node.name === 'withFocus' || node.name === 'withShutterTrack') {
      const [keys, ...rest] = values;
      if (keys.length <= 64 && (offset.n || compare(speed, one))) {
        values = [keys.map(key => ({ ...key, time: add(offset, mul(key.time, speed)) })), ...rest];
      }
    }
    const leaf = method(node, source, values, clock);
    return layers.reduceRight((clip, layer) => ({ ...layer, clip }), leaf);
  }

  function method(node, target, values, clock) {
    if (node.name === 'duration') {
      return node.target.type === 'Take'
        ? tickTime(target.endTick - target.startTick, target.tickRate) : target.duration;
    }
    if (node.target.type === 'AudioLevels') {
      const time = values[0];
      const edge = compare(time, target.duration);
      if (compare(time, zero) < 0 || edge > 0) {
        fault('RG440', `Read audio levels from 0s through ${show(target.duration)}s.`, node.loc);
      }
      const amplitude = edge === 0 ? target.levels.at(-1) : target.levels[Number(time.n * 1000n / time.d)];
      return node.name === 'db' ? 20 * Math.log10(Math.max(amplitude, 1e-6)) : amplitude;
    }
    if (node.name === 'moveView') {
      // Expand on the edited clock before mapping the keys back to source time.
      const [from, to, easing] = values;
      const keys = [builtin('viewKey', [zero, from, 'inOut'], node.loc),
        builtin('viewKey', [target.duration, to, easing], node.loc)];
      return editShot({ ...node, name: 'withViews' }, target, [keys, 'straight']);
    }
    if (node.target.type === 'Clip' && !clock && shotMethods.has(node.name)) return editShot(node, target, values);
    const [a, b, c, d, e, f, g, h, i] = values;
    switch (node.name) {
      case 'entity':
        if (target.binding.name !== a) fault('RG305', `Take has no entity binding named ${a}.`, node.loc, [`Available binding: ${target.binding.name}.`]);
        return target.binding;
      case 'hasObject':
        return target.format === 'riffglass.stage-take/1' && namesIn({ take: target }).has(a);
      case 'positionAt':
      case 'speedAt':
        return measureTake(target, a, b, node);
      case 'object': {
        const names = target.format === 'riffglass.stage-take/1' ? target.rigs?.map(({ name }) => name) ?? [] : [];
        if (!names.includes(a)) fault('RG305', `Take has no captured rigged object named ${a}.`, node.loc,
          [`Available rigged objects: ${names.join(', ') || 'none'}.`]);
        return stageBinding(target, a);
      }
      case 'wakeOf': {
        if (target.format !== 'riffglass.stage-take/1') fault('RG305', 'wakeOf() needs a captured 3D game.', node.loc);
        const path = [];
        let ended = false;
        for (let i = 0; i < target.samples.length; i++) {
          const row = recordedObject(target, i, a, node.loc);
          if (row) {
            if (ended) fault('RG305', `A wake cannot cross a gap in the recorded poses of ${a}.`, node.loc);
            path.push([(i + target.startTick) / target.tickRate, row[2] - d, row[4] - e]);
          } else if (path.length) ended = true;
        }
        if (!path.length) fault('RG305', `No recorded object named ${a} can make a wake.`, node.loc);
        return pathWake(path, false, b, c, node.loc);
      }
      case 'rebind': return rebindTake(target, a, b, c, node.loc);
      case 'events': {
        const id = node.binding;
        const name = plans.get(id).name;
        const recorded = target.schemas.find(entry => entry.id === id);
        if (!recorded || JSON.stringify(recorded.fields) !== JSON.stringify(schema(id))) {
          fault('RG305', `Take event schema for ${name} is missing or incompatible.`);
        }
        const entries = target.events.filter(event => event.id === id).map(event => {
          const entry = Object.fromEntries([
            ...recorded.fields.map(({ name, type }) => [name, payload(event.fields[name], type, false)]),
            ['time', tickTime(event.tick, target.tickRate)],
          ]);
          eventClocks.set(entry, { tick: event.tick, rate: target.tickRate });
          return entry;
        });
        return { name, entries, candidates: entries };
      }
      case 'timeAt': {
        if (!(a >= 0 && a <= 1)) fault('RG306', 'An event fraction runs from 0 to 1 within its tick.', node.loc);
        const { tick, rate } = eventClocks.get(target);
        return timeAt(tick, rate, a);
      }
      case 'length': return target.entries.length;
      case 'where':
        return { ...target, entries: target.entries.filter(a) };
      case 'exactlyOne':
        if (target.entries.length === 1) return target.entries[0];
        fault('RG306', `Expected exactly one ${target.name} after filters, found ${target.entries.length}.`, undefined, [
          `Matching times: ${target.entries.map(event => `${show(event.time)}s`).join(', ') || 'none'}.`,
          `Available times: ${target.candidates.slice(0, 16).map(event => `${show(event.time)}s`).join(', ') || 'none'}${target.candidates.length > 16 ? ', …' : ''}.`,
          'Use occurrence(index) to select a repeated match.',
        ]);
        break;
      case 'occurrence':
        if (a >= 0 && a < target.entries.length) return target.entries[a];
        fault('RG306', `${target.name} occurrence ${a} is outside the ${target.entries.length} matching events.`);
        break;
      case 'startTime': return tickTime(target.startTick, target.tickRate);
      case 'endTime': return tickTime(target.endTick, target.tickRate);
      case 'window': {
        const start = tickTime(target.startTick, target.tickRate);
        const end = tickTime(target.endTick, target.tickRate);
        if (compare(a, start) < 0 || compare(b, end) > 0 || compare(a, b) >= 0) {
          fault('RG307', `Requested take window [${show(a)}s, ${show(b)}s) must fit inside [${show(start)}s, ${show(end)}s).`);
        }
        const bindings = appearances.get(target);
        return { kind: 'take', take: target, start: a, end: b, duration: sub(b, a), ...(bindings && { bindings }) };
      }
      case 'onlyObjects':
      case 'withoutObjects': {
        const stage = target.kind === 'take' && target.take.format === 'riffglass.stage-take/1';
        if (target.kind !== 'scene3d' && !stage) fault('RG305', 'Object selection needs a scene shot or a captured 3D game clip.', node.loc);
        if (!a.length || a.length > 256 || new Set(a).size !== a.length) {
          fault('RG308', 'Select 1–256 distinct object IDs.', node.loc);
        }
        const names = namesIn(target);
        for (const id of a) if (!names.has(id)) fault('RG305', `This clip has no object named ${id}.`, node.loc);
        const selection = { ...target.selection };
        if (node.name === 'onlyObjects') selection.only = new Set(a.filter(id => visibleObject(selection, id)));
        else {
          selection.hidden = new Set([...(selection.hidden ?? []), ...a]);
          if (selection.hidden.size > 256) fault('RG308', 'Hide at most 256 object IDs per clip.', node.loc);
        }
        return { ...target, selection };
      }
      case 'interpolated':
        if (target.kind !== 'take' || target.take.format !== 'riffglass.stage-take/1') {
          fault('RG305', 'Interpolation needs a captured 3D game window.', node.loc);
        }
        if (!(a > 0 && a <= 10_000)) fault('RG308', 'Use a per-tick distance above 0m and up to 10000m.', node.loc);
        return { ...target, interpolation: { distance: a, camera: b } };
      case 'withCamera':
        if (target.kind !== 'take' || target.take.binding.id !== a.binding) {
          fault('RG305', 'Camera binding does not belong to this take clip.');
        }
        if (target.take.format !== 'riffglass.take/1') fault('RG305', 'Follow cameras require a Rover Rally take.');
        if (a.socket) {
          const rig = target.take.rigs?.find(({ name }) => name === target.take.binding.name)?.rig;
          const socket = rig?.sockets.find(({ id }) => id === a.socket);
          if (!socket) fault('RG305', `The recorded rig has no camera socket named ${a.socket}.`, node.loc,
            [`Available sockets: ${rig?.sockets.map(({ id }) => id).join(', ') || 'none'}.`]);
          return { ...target, camera: { ...a, socketOffset: socket.position }, cameraKeys: undefined };
        }
        return { ...target, camera: a, cameraKeys: undefined };
      case 'onRail':
      case 'aimOnRail': {
        const stage = target.kind === 'take' && target.take.format === 'riffglass.stage-take/1';
        if (target.kind !== 'scene3d' && !stage) fault('RG305', 'A camera rail requires a scene shot or a captured 3D game clip.', node.loc);
        if (!(b >= 0 && b <= 1 && c >= 0 && c <= 1)) fault('RG308', 'Rail endpoints must be fractions from 0 to 1.', node.loc);
        if (!Object.hasOwn(easings, d)) fault('RG308', 'Rail easing must be "linear", "in", "out" or "inOut".', node.loc);
        const rail = { path: a, from: b, to: c, easing: d, origin: clock.origin,
          duration: clock.duration, loc: node.loc };
        return node.name === 'onRail' ? { ...target, rail } : { ...target, aim: undefined, aimRail: rail };
      }
      case 'withViews': {
        const stage = target.kind === 'take' && target.take.format === 'riffglass.stage-take/1';
        if (target.kind !== 'scene3d' && !stage) fault('RG305', 'A 3D view requires a scene shot or a captured 3D game clip.', node.loc);
        cameraKeys(a, node.loc);
        if (!['straight', 'curved'].includes(b)) fault('RG308', `A view track's path is "straight" or "curved", not "${b}".`, node.loc);
        const curved = b === 'curved';
        if (a.some(({ view }) => view.mode !== a[0].view.mode)) {
          fault('RG308', 'Every key of a view track needs the same projection: all perspective() or all orthographic().', node.loc);
        }
        for (let index = 1; index < a.length; index++) {
          // A move must not carry the eye through its target.
          for (let step = 1; step < 16; step++) {
            const { eye, target: aim } = curved ? curvedView(a, index, step / 16)
              : blendView(a[index - 1].view, a[index].view, (from, to) => from + (to - from) * step / 16);
            if (Math.hypot(eye[0] - aim[0], eye[1] - aim[1], eye[2] - aim[2]) < 0.001) {
              fault('RG308', `The move into view key ${index + 1} passes the camera through its target. Add a key between them.`, node.loc);
            }
          }
        }
        return { ...target, viewKeys: a, viewCurved: curved, viewOrigin: stage ? target.start : zero };
      }
      case 'withCameras': {
        cameraKeys(a, node.loc);
        if (target.kind !== 'take' || a.some(({ camera }) => camera.binding !== target.take.binding.id)) {
          fault('RG305', 'Camera binding does not belong to this take clip.');
        }
        if (target.take.format !== 'riffglass.take/1') fault('RG305', 'Follow cameras require a Rover Rally take.');
        if (a.some(({ camera }) => camera.socket !== a[0].camera.socket)) {
          fault('RG305', 'Every key of a follow camera track needs the same socket.', node.loc);
        }
        let socketOffset;
        if (a[0].camera.socket) {
          const rig = target.take.rigs?.find(({ name }) => name === target.take.binding.name)?.rig;
          const socket = rig?.sockets.find(({ id }) => id === a[0].camera.socket);
          if (!socket) fault('RG305', `The recorded rig has no camera socket named ${a[0].camera.socket}.`, node.loc,
            [`Available sockets: ${rig?.sockets.map(({ id }) => id).join(', ') || 'none'}.`]);
          socketOffset = socket.position;
        }
        return { ...target, cameraKeys: a.map(key => ({ ...key, camera: { ...key.camera, ...(socketOffset && { socketOffset }) } })), cameraOrigin: target.start };
      }
      case 'pathTraced': {
        const stage = target.kind === 'take' && target.take.format === 'riffglass.stage-take/1';
        if (target.kind !== 'scene3d' && !stage) fault('RG305', 'Path tracing needs a scene shot or a captured 3D game clip.', node.loc);
        if (!stage && !target.scene.light) fault('RG305', 'Use lit() on the scene before tracing its light.', node.loc);
        if (!(a >= 1 && a <= 1024)) fault('RG308', 'Use 1–1024 path samples per pixel.', node.loc);
        if (!(b >= 0 && b <= 12)) fault('RG308', 'Use 0–12 indirect bounces.', node.loc);
        if (!(c >= 0 && c <= 0xffffffff)) fault('RG308', 'Use a path seed from 0 through 4294967295.', node.loc);
        if (!(d >= 0 && d <= 65504)) fault('RG308', 'Use a radiance clamp up to 65504, or 0 to disable it.', node.loc);
        if (f !== 0 && !(f >= 1024 && f <= 524288)) fault('RG308', 'Use 1024–524288 caustic photons or 0 to disable them.', node.loc);
        if (!(g >= 0.001 && g <= 100)) fault('RG308', 'Use a caustic radius from 0.001m through 100m.', node.loc);
        if (h !== 0 && !(h >= 0.001 && h <= 45)) fault('RG308', 'Use a sun diameter of 0.001–45 degrees or 0deg for a point.', node.loc);
        return { ...target, tracing: { samples: a, bounces: b, seed: c, clamp: d, denoise: e,
          ...(f && { photons: f, radius: g }), ...(h && { sunAngle: h }) } };
      }
      case 'withShutter':
      case 'withShutterTrack': {
        const stage = target.kind === 'take' && target.take.format === 'riffglass.stage-take/1';
        if (target.kind !== 'scene3d' && !stage) fault('RG305', 'A shutter needs a scene shot or a captured 3D game clip.', node.loc);
        const keys = node.name === 'withShutter'
          ? [{ time: sub(clock.origin, target.start ?? zero), angle: shutterAngle(a, node.loc), easing: 'linear' }]
          : a;
        cameraKeys(keys, node.loc, 'shutter');
        return { ...target, shutter: { keys, origin: target.start ?? zero } };
      }
      case 'withLens': {
        const stage = target.kind === 'take' && target.take.format === 'riffglass.stage-take/1';
        if (target.kind !== 'scene3d' && !stage) fault('RG305', 'A lens requires a scene shot or a captured 3D game clip.', node.loc);
        if (!(a >= 0.001 && a <= 5)) fault('RG308', 'Use an aperture diameter between 0.001m and 5m.', node.loc);
        if (b !== 0) focusDistance(b, node.loc);
        if (!(c >= 4 && c <= 128)) fault('RG308', 'A lens needs 4–128 samples.', node.loc);
        if (d !== 0 && !(d >= 3 && d <= 16)) fault('RG308', 'Use 0 blades for a round aperture or 3–16 for a polygon.', node.loc);
        if (f !== undefined && f !== 'perPose' && f !== 'joint') fault('RG308', 'Lens sampling is "perPose" or "joint".', node.loc);
        return { ...target, lens: { aperture: a, focus: b, samples: c, blades: d, ...(!e && { raw: true }),
          ...(f === 'joint' && { joint: true }), loc: node.loc } };
      }
      case 'withFocus':
        if (!target.lens) fault('RG305', 'Use withLens() before setting focus.', node.loc);
        cameraKeys(a, node.loc);
        return { ...target, lens: { ...target.lens, subject: undefined, keys: a, origin: target.start ?? zero } };
      case 'focusedOn':
      case 'aimedAt':
      case 'mountedOn':
      case 'travelingWith': {
        const stage = target.kind === 'take' && target.take.format === 'riffglass.stage-take/1';
        if (target.kind !== 'scene3d' && !stage) fault('RG305', 'Following an object with the camera requires a scene shot or a captured 3D game clip.', node.loc);
        const ids = namesIn(target);
        if (!ids.has(a)) {
          const names = [...ids];
          fault('RG305', `This clip has no object named ${a}.`, node.loc, [`It has ${names.slice(0, 12).join(', ') || 'no objects'}${names.length > 12 ? ', …' : ''}.`]);
        }
        if (node.name === 'travelingWith') return { ...target, travel: a, mount: undefined };
        if (node.name === 'mountedOn') return { ...target, travel: a, mount: { loc: node.loc } };
        if (!Number.isFinite(b) || Math.abs(b) > 1000) fault('RG308', 'The lift must be between -1000m and 1000m.', node.loc);
        if (node.name === 'focusedOn') {
          if (!target.lens) fault('RG305', 'Use withLens() before setting focus.', node.loc);
          return { ...target, lens: { ...target.lens, keys: undefined, subject: { object: a, lift: b } } };
        }
        const lag = c || zero;
        if (compare(lag, zero) < 0 || compare(lag, fraction(5n)) > 0) fault('RG308', 'The lag must be between 0s and 5s.', node.loc);
        return { ...target, aimRail: undefined, aim: { object: a, lift: b, lag } };
      }
      case 'withView':
        if (target.kind === 'scene3d' || (target.kind === 'take' && target.take.format === 'riffglass.stage-take/1')) {
          return { ...target, view: a, viewKeys: undefined };
        }
        fault('RG305', 'A 3D view requires a scene shot or a captured 3D game clip.', node.loc);
        break;
      case 'withCaption': return { ...target, caption: a };
      case 'shot':
        if (!/^[a-z][a-z0-9-]{0,31}$/.test(a)) {
          fault('RG308', 'A shot name starts with a lowercase letter and uses up to 32 lowercase letters, digits and hyphens.', node.loc);
        }
        return { kind: 'shot', clip: target, name: a, duration: target.duration, typography: target.typography, loc: node.loc };
      case 'withTypography': return { ...target, typography: a };
      case 'withSubtitles':
        return { kind: 'subtitled', clip: target, cues: a, at: b || zero, burn: c, duration: target.duration, typography: target.typography, loc: node.loc };
      case 'scoreAt': {
        const at = d || zero;
        if (!validId(b)) fault('RG440', 'Use the name of a 3D object or group for the sound source.', node.loc);
        if (!(c >= 0.01 && c <= 20_000)) fault('RG440', 'An audible radius must be between 0.01m and 20000m.', node.loc);
        if (compare(at, zero) < 0 || compare(at, target.duration) >= 0 || !validAudioLevels(e, 0)) {
          fault('RG440', 'Start the sound within the clip and use a gain between 0 and 4.', node.loc);
        }
        return { kind: 'score', clip: target, media: a, at, gain: e, pan: 0, bus: f, duration: target.duration,
          emitter: { object: b, radius: c, loc: node.loc }, loc: node.loc };
      }
      case 'score':
      case 'narrate': {
        const scoring = node.name === 'score';
        const label = scoring ? 'Score' : 'Narration';
        if (!scoring && a.kind !== 'audio') fault('RG307', 'Narration needs an imported WAV source.');
        const at = b || zero;
        if (compare(at, zero) < 0 || compare(at, target.duration) >= 0) {
          fault('RG307', `${label} start must be in [0s, ${show(target.duration)}s).`, node.loc);
        }
        if (!validAudioLevels(c, d)) {
          fault('RG307', `${label} gain must be between 0 and 4, and pan between -1 and 1.`, node.loc);
        }
        return { kind: scoring ? 'score' : 'narration', clip: target, media: a, at, gain: c, pan: d, bus: e, duration: target.duration, loc: node.loc };
      }
      case 'withAudioBus':
        return { kind: 'audio-route', clip: target, bus: a, duration: target.duration, loc: node.loc };
      case 'audioAutomation':
        if (!a.length || a.length > 64 || compare(a.at(-1).time, target.duration) > 0 ||
            a.some((key, index) => index && compare(a[index - 1].time, key.time) >= 0)) {
          fault('RG440', 'Audio automation needs 1–64 strictly increasing keys within the clip.', node.loc);
        }
        return { kind: 'audio-automation', clip: target, keys: a, duration: target.duration };
      case 'overlay':
        if (compare(b, zero) < 0 || compare(b, target.duration) >= 0 ||
            [c, d, e, f, g].some(value => !Number.isFinite(value) || value < 0 || value > 1) || f <= 0 || g <= 0 ||
            d + f > 1 + Number.EPSILON || e + g > 1 + Number.EPSILON) {
          fault('RG307', 'An overlay needs an in-range start time, opacity from 0 to 1, and a positive rectangle inside the frame.', node.loc);
        }
        return {
          kind: 'layered', clip: target, overlay: a, at: b, duration: target.duration,
          rectangle: { x: d, y: e, width: f, height: g }, opacity: c, fade: zero, sound: h, ...(i && { mask: i }),
        };
      case 'withMask':
        return {
          kind: 'layered', clip: { kind: 'transparent', duration: target.duration },
          overlay: target, at: zero, duration: target.duration, rectangle: fullFrame, opacity: 1, fade: zero, sound: true, mask: a,
        };
      case 'audioGain': {
        const fadeIn = b || zero;
        const fadeOut = c || zero;
        if (!Number.isFinite(a) || a < 0 || a > 4 || compare(fadeIn, zero) < 0 || compare(fadeOut, zero) < 0 ||
            compare(add(fadeIn, fadeOut), target.duration) > 0) {
          fault('RG307', 'Audio gain must be from 0 to 4, with nonnegative fades that fit inside the clip.', node.loc);
        }
        return gainClip(target, a, fadeIn, fadeOut);
      }
      case 'trim':
        if (compare(a, zero) < 0 || compare(b, target.duration) > 0 || compare(a, b) >= 0) {
          fault('RG307', `Trim [${show(a)}s, ${show(b)}s) must fit inside [0s, ${show(target.duration)}s).`);
        }
        return { kind: 'trim', clip: target, start: a, duration: sub(b, a) };
      case 'fitDuration':
      case 'retime': {
        // Event windows can include a fraction of a tick. Keep the
        // ratio exact through edits, the sample clock and frame lookup.
        let ratio;
        if (node.name === 'fitDuration') {
          if (compare(a, zero) <= 0) fault('RG307', 'Fit a clip to a positive duration.', node.loc);
          ratio = div(target.duration, a);
        } else {
          if (a < 1 || b < 1 || a > 100_000 || b > 100_000) {
            fault('RG307', 'Retiming needs positive integer terms no larger than 100,000.', node.loc);
          }
          ratio = fraction(BigInt(a), BigInt(b));
        }
        const speed = mul(target.speed ?? one, ratio);
        if (compare(speed, fraction(1n, 20n)) < 0 || compare(speed, fraction(20n)) > 0) {
          fault('RG307', 'Combined clip speed must be between 1/20× and 20×.', node.loc);
        }
        return { ...target, speed, duration: div(target.duration, ratio) };
      }
      case 'withShadowSphere': {
        const clip = lighting(node, target, values, clock);
        if (target.take && !namesIn(target).has(a)) fault('RG305', `This clip has no object named ${a}.`, node.loc);
        return clip;
      }
      default: return lighting(node, target, values, clock);
    }
  }
  return method;
}
