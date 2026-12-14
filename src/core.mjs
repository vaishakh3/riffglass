import { createCollision3d } from './collision3d.mjs';
import * as deform from './deform.mjs';
import * as fields from './fields.mjs';
import * as curves from './curves.mjs';
import * as loft from './loft.mjs';
import * as rounding from './rounded-box.mjs';
import * as csg from './csg.mjs';
import * as unwrapping from './unwrap.mjs';
import * as simplifying from './simplify.mjs';
import * as skeleton from './skeleton.mjs';
import { createLighting } from './scene-lighting.mjs';
import { createGraphics } from './graphics.mjs';
import { createShapeMotion } from './shape-motion.mjs';
import { createSkinMotion, bindInfluences } from './skin-motion.mjs';
import * as baking from './bake.mjs';
import * as terrain from './terrain.mjs';
import { poseIndex, areaVector } from './ray-index.mjs';
import { createScreenTools } from './picking.mjs';
import * as objects from './object-grid.mjs';
import { walkGround } from './ground-walk.mjs';
import * as waving from './waves.mjs';
import { audioLevels } from './audio-mix.mjs';
import { synthesizeSound } from './web-audio.mjs';

// The names createCore() takes from each mesh module. The browser package passes the same ones, built from the module sources.
export const coreTools = { 'scene-lighting.mjs': ['createLighting'], 'fields.mjs': ['createFields'], 'csg.mjs': ['boolean'], 'unwrap.mjs': ['unwrap'], 'simplify.mjs': ['simplify'],
  'ray-index.mjs': ['poseIndex', 'areaVector'], 'picking.mjs': ['createScreenTools'],
  'object-grid.mjs': ['makeObjectGrid', 'gridObjects'],
  'deform.mjs': ['fieldGeometry'], 'ground-walk.mjs': ['walkGround'],
  'curves.mjs': ['createCurves'], 'loft.mjs': ['loftGeometry'], 'rounded-box.mjs': ['roundedBoxGeometry'], 'terrain.mjs': ['fieldGrid', 'heightAt', 'terrainMesh', 'terrainRay', 'terrainSurface', 'terrainSpans', 'terrainTrail'],
  'shape-motion.mjs': ['createShapeMotion'],
  'skin-motion.mjs': ['createSkinMotion', 'bindInfluences'],
  'skeleton.mjs': ['clipLimit', 'jointKeyLimit', 'jointTransforms', 'createMotionSampler', 'rowTransforms', 'rigTransforms', 'sampleMotion', 'slerp', 'skeletonProblem', 'skinPoint', 'weights'], 'bake.mjs': ['bakeFaceLimit', 'bakeOcclusion', 'bakePattern', 'bakeRelief', 'bakeSunlit', 'bakeRipples', 'noiseShare'], 'waves.mjs': ['waveMesh'] };

// This factory also runs verbatim in the standalone browser package.
export function createCore(collisionFactory = createCollision3d, tools = { ...fields, ...deform, ...curves, ...loft, ...rounding, ...csg, ...unwrapping, ...simplifying, ...skeleton, ...baking, ...terrain, ...objects, poseIndex, areaVector, createScreenTools, walkGround, ...waving, synthesizeSound, createShapeMotion, createSkinMotion, bindInfluences, createGraphics, createLighting, createTimeline, audioLevels }) {
  const { loftGeometry, roundedBoxGeometry, boolean, unwrap, simplify, clipLimit, jointKeyLimit, jointTransforms, createMotionSampler, rowTransforms, rigTransforms, sampleMotion, slerp, skeletonProblem, skinPoint, weights, bakeFaceLimit, bakeOcclusion, bakePattern, bakeRelief, bakeSunlit, bakeRipples, noiseShare, heightAt, terrainMesh, terrainRay, terrainSurface, terrainSpans, waveMesh } = tools;
  function fault(code, message, location, notes = []) {
    throw Object.assign(new Error(message), { code, location, notes });
  }
  const collision = collisionFactory(fault);
  const curveTools = tools.createCurves?.(fault);
  const fieldTools = tools.createFields?.();
  let coordinateTools;

  function gcd(a, b) {
    if (a < 0n) a = -a;
    while (b !== 0n) {
      const r = a % b;
      a = b;
      b = r;
    }
    return a;
  }

  function fraction(n, d = 1n) {
    if (d === 0n) fault('RG301', 'Division by zero.');
    if (d < 0n) [n, d] = [-n, -d];
    const a = gcd(n, d);
    return { n: n / a, d: d / a };
  }

  function decimal(value) {
    const [whole, exponent = '0'] = String(value).toLowerCase().split('e');
    const places = (whole.split('.')[1]?.length ?? 0) - Number(exponent);
    const digits = BigInt(whole.replace('.', ''));
    return places > 0 ? fraction(digits, 10n ** BigInt(places)) : fraction(digits * 10n ** BigInt(-places));
  }

  const add = (a, b) => fraction(a.n * b.d + b.n * a.d, a.d * b.d);
  const neg = value => fraction(-value.n, value.d);
  const sub = (a, b) => add(a, neg(b));
  const mul = (a, b) => fraction(a.n * b.n, a.d * b.d);
  const div = (a, b) => fraction(a.n * b.d, a.d * b.n);
  const compare = (a, b) => {
    const diff = a.n * b.d - b.n * a.d;
    return diff < 0n ? -1 : diff > 0n ? 1 : 0;
  };
  const asNumber = ({ n, d }) => Number(n) / Number(d);
  const show = ({ n, d }) => d === 1n ? String(n) : `${n}/${d}`;
  const zero = fraction(0n);
  const one = fraction(1n);
  const ceil = ({ n, d }) => n / d + (n % d > 0n ? 1n : 0n);
  const frameTime = (frame, fps) => div(fraction(BigInt(frame)), fps);
  const tickTime = (tick, rate) => fraction(BigInt(tick), BigInt(rate));
  const maxSubtitleCues = 4096;
  function subtitleCue(start, end, text, location) {
    const lines = text.split('\n');
    if (compare(start, zero) < 0 || compare(start, end) >= 0 || compare(end, fraction(86_400n)) > 0 ||
        !text.isWellFormed() || text.length > 2048 || lines.length > 4 || lines.some(line => !line.trim()) ||
        /[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029]/.test(text)) {
      fault('RG439', 'A subtitle needs an increasing time range within 24 hours and up to four nonempty lines totaling no more than 2048 UTF-16 code units.', location);
    }
    return { start, end, text };
  }

  function subtitleTrack(cues, location) {
    if (cues.length > maxSubtitleCues) fault('RG439', 'A subtitle track supports at most 4096 cues.', location);
    const ordered = cues.toSorted((a, b) => compare(a.start, b.start));
    if (ordered.some((cue, index) => index > 0 && compare(ordered[index - 1].end, cue.start) > 0)) {
      fault('RG439', 'Subtitle cues overlap. Move or trim them to fit one subtitle track.', location);
    }
    return ordered;
  }
  const truth = (op, cmp) => {
    switch (op) {
      case '==': return cmp === 0;
      case '!=': return cmp !== 0;
      case '<': return cmp < 0;
      case '<=': return cmp <= 0;
      case '>': return cmp > 0;
      case '>=': return cmp >= 0;
    }
  };

  function random(seed, index) {
    let value = (seed + Math.imul(index + 1, 0x9e3779b9)) >>> 0;
    value = Math.imul(value ^ (value >>> 16), 0x21f0aaad);
    value = Math.imul(value ^ (value >>> 15), 0x735a2d97);
    return ((value ^ (value >>> 15)) >>> 0) / 4294967296;
  }

  const decimalTypes = ['Time', 'Fps'];
  function payload(value, type, encode) {
    if (type.startsWith('List<')) return value.map(item => payload(item, type.slice(5, -1), encode));
    if (!decimalTypes.includes(type)) return value;
    if (encode) return show(value);
    const [n, d = '1'] = value.split('/');
    return fraction(BigInt(n), BigInt(d));
  }
  const defaultColor = '#cbff65';
  const colorPattern = /^#[\da-f]{6}$/i;
  const stableId = /^[A-Za-z_][\w-]{0,63}$/;
  const validId = value => typeof value === 'string' && stableId.test(value);
  const validPartKey = key => typeof key === 'string' && key.length <= 128 && key.split('/').every(validId);
  const validSocket = socket => validId(socket?.id) && Array.isArray(socket.position) && socket.position.length === 3 &&
    socket.position.every(axis => Number.isFinite(axis) && Math.abs(axis) <= 10_000);
  const validRigidRig = rig => validId(rig?.id) && Array.isArray(rig.sockets) && rig.sockets.length <= 64 &&
    rig.sockets.every((socket, index) => validSocket(socket) && (!index || rig.sockets[index - 1].id < socket.id));
  const sameSocket = (a, b) => a.id === b?.id && a.position.every((axis, index) => axis === b.position[index]);
  const sameRigidRig = (a, b) => a?.id === b?.id && a?.sockets.length === b?.sockets.length &&
    (!a || a.sockets.every((socket, index) => sameSocket(socket, b.sockets[index])));
  const rigChannels = format => ({ 'riffglass.take/1': 'rally-root/1', 'riffglass.stage-take/1': 'stage-world/1' })[format];
  const stageBinding = (take, name) => ({ id: `${take.game}/objects/${name}`, name });
  const radians = Math.PI / 180;
  const normalizedYaw = value => (value % 360 + 360) % 360;
  const fullFrame = { x: 0, y: 0, width: 1, height: 1 };
  const gainClip = (clip, gain, fadeIn, fadeOut) => ({ kind: 'audio-gain', clip, gain, fadeIn, fadeOut, duration: clip.duration });
  const validAudioLevels = (gain, pan) => Number.isFinite(gain) && gain >= 0 && gain <= 4 &&
    Number.isFinite(pan) && pan >= -1 && pan <= 1;
  const normalized = value => Number.isFinite(value) && value >= 0 && value <= 1;
  const validFeather = value => normalized(value) && value <= 0.25;

  function rectangularMask(kind, x, y, width, height, radius, feather, invert, loc) {
    if (![x, y, width, height].every(normalized) || width <= 0 || height <= 0 ||
        x + width > 1 + Number.EPSILON || y + height > 1 + Number.EPSILON ||
        !validFeather(feather) || (radius !== undefined && (!normalized(radius) || radius > 0.5))) {
      fault('RG441', 'A mask needs a positive rectangle inside the clip, feather 0–0.25, and optional corner radius 0–0.5.', loc);
    }
    return { kind, bounds: { x, y, width, height }, feather, invert, ...(radius !== undefined && { radius }) };
  }

  function validMaskPolygon(points) {
    if (points.length < 3 || points.length > 32) return false;
    const turn = ([ax, ay], [bx, by], [cx, cy]) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const nearZero = value => Math.abs(value) <= 1e-10;
    const straddles = (a, b) => !nearZero(a) && !nearZero(b) && Math.sign(a) !== Math.sign(b);
    const between = (a, b, p) => p >= Math.min(a, b) - 1e-10 && p <= Math.max(a, b) + 1e-10;
    const onEdge = (a, b, p, side) => nearZero(side) && between(a[0], b[0], p[0]) && between(a[1], b[1], p[1]);
    let area = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      const next = points[(i + 2) % points.length];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= 1e-10 ||
          nearZero(turn(a, b, next)) && (b[0] - a[0]) * (next[0] - b[0]) + (b[1] - a[1]) * (next[1] - b[1]) < 0) return false;
      area += a[0] * b[1] - a[1] * b[0];
      for (let j = i + 2; j < points.length; j++) {
        if (i === 0 && j === points.length - 1) continue;
        const c = points[j];
        const d = points[(j + 1) % points.length];
        const [p, q, r, s] = [turn(a, b, c), turn(a, b, d), turn(c, d, a), turn(c, d, b)];
        if (straddles(p, q) && straddles(r, s) || onEdge(a, b, c, p) || onEdge(a, b, d, q) ||
            onEdge(c, d, a, r) || onEdge(c, d, b, s)) return false;
      }
    }
    return !nearZero(area);
  }

  // Yaw remains a separate axis for compact instances and existing yaw-only recordings.
  // A unit quaternion [x,y,z,w] holds the remaining rotation, applied before yaw.
  function product([x, y, z, w], [a, b, c, d]) {
    return [w * a + x * d + y * c - z * b, w * b - x * c + y * d + z * a,
      w * c + x * b - y * a + z * d, w * d - x * a - y * b - z * c];
  }
  function rotated([x, y, z, w], [a, b, c]) {
    const u = 2 * (y * c - z * b), v = 2 * (z * a - x * c), s = 2 * (x * b - y * a);
    return [a + w * u + y * s - z * v, b + w * v + z * u - x * s, c + w * s + x * v - y * u];
  }
  // Cameras and lights face -Z. Choose the largest component of the
  // quaternion as divisor so that half turns and top views are well defined.
  function basisTurn(axes) {
    const { right: [a, d, g], up: [b, e, h], forward } = axes;
    const [c, f, i] = forward.map(value => -value);
    const trace = a + e + i;
    const q = trace > 0 ? [h - f, c - g, d - b, 1 + trace] :
      a > e && a > i ? [1 + a - e - i, b + d, c + g, h - f] :
        e > i ? [b + d, 1 - a + e - i, f + h, c - g] : [c + g, f + h, 1 - a - e + i, d - b];
    const length = Math.hypot(...q);
    return q.map(value => value / length);
  }

  function makePanel(position, aim, width, height, color, strength, roll, loc, key = false) {
    const at = [position.x, position.y, position.z], toward = [aim.x, aim.y, aim.z];
    const number = value => typeof value === 'number' ? value : asNumber(value);
    width = number(width);
    height = number(height);
    if (Math.hypot(...toward.map((v, i) => v - at[i])) < 1e-6) fault('RG308', 'A panel needs an aim away from its centre.', loc);
    if (![width, height].every(v => v >= 0.001 && v <= 1000)) fault('RG308', 'Panel dimensions must be between 1mm and 1000m.', loc);
    if (!colorPattern.test(color)) fault('RG308', 'A panel needs a six-digit hex color.', loc);
    if (!(strength >= 0 && strength <= 4096)) fault('RG308', 'Panel strength must be between 0 and 4096.', loc);
    const axes = (coordinateTools ??= tools.createGraphics()).cameraBasis({ eye: at, target: toward, roll: number(roll) });
    if (key) return { at, width, height, color, strength, turn: basisTurn(axes) };
    return { at, right: axes.right.map(v => v * width / 2), up: axes.up.map(v => v * height / 2), color, strength };
  }

  function samplePanel(keys, time) {
    const sample = sampleKeys(keys, time, 'panel', (a, b, mix) => {
      const phase = mix(0, 1);
      if (!phase) return a;
      const strength = mix(a.strength, b.strength);
      const panel = { at: a.at.map((value, i) => mix(value, b.at[i])), width: mix(a.width, b.width), height: mix(a.height, b.height),
        turn: slerp(a.turn, b.turn, phase), color: a.color, strength };
      if (a.color !== b.color && strength > 0) {
        const { linear, srgb } = coordinateTools ??= tools.createGraphics();
        const channel = (key, i) => linear[Number.parseInt(key.color.slice(i, i + 2), 16)] * key.strength;
        // Interpolate emitted light, retaining full precision through shading.
        // Only the inspector's swatch rounds back to an sRGB hex string.
        panel.radiance = [1, 3, 5].map(i => mix(channel(a, i), channel(b, i)));
        panel.color = '#' + panel.radiance.map(x => Math.round(srgb(x / strength)).toString(16).padStart(2, '0')).join('');
      }
      return panel;
    });
    const { turn, width, height, ...panel } = sample;
    return { ...panel, right: rotated(turn, [width / 2, 0, 0]), up: rotated(turn, [0, height / 2, 0]) };
  }

  const heading = yaw => [0, Math.sin(yaw * radians / 2), 0, Math.cos(yaw * radians / 2)];
  const rotation = (yaw, tilt) => tilt ? product(heading(yaw), tilt) : heading(yaw);
  function mixTilt(fromYaw, from, toYaw, to, yaw, phase) {
    if (!from && !to) return undefined;
    if (fromYaw === toYaw && from && to && from.every((value, i) => value === to[i])) return from;
    const blended = slerp(rotation(fromYaw, from), rotation(toYaw, to), phase);
    return product(heading(-yaw), blended);
  }
  function localTurn(pitch, roll) {
    const x = pitch * radians / 2, z = roll * radians / 2;
    return [Math.sin(x) * Math.cos(z), -Math.sin(x) * Math.sin(z), Math.cos(x) * Math.sin(z), Math.cos(x) * Math.cos(z)];
  }
  function spatialPose(point, yaw, scale, pitch = 0, roll = 0, loc) {
    if (!Number.isFinite(yaw) || !Number.isFinite(scale) || scale < 0.001 || scale > 100) {
      fault('RG308', 'A scene pose needs a finite yaw and a uniform scale from 0.001 to 100.', loc);
    }
    if (!Number.isFinite(pitch) || !Number.isFinite(roll)) fault('RG308', 'A scene pose needs finite pitch and roll.', loc);
    return orientedPose([point.x, point.y, point.z], yaw, scale, pitch, roll);
  }
  function orientedPose(position, yaw, scale, pitch, roll) {
    const pose = { position, yaw: normalizedYaw(yaw), scale };
    if (pitch % 360 || roll % 360) pose.tilt = localTurn(signedAngle(pitch), signedAngle(roll));
    return pose;
  }

  function transformNode(id, mesh, point, parent, yaw, scale, pitch, roll, loc) {
    if (!stableId.test(id) || (parent && !stableId.test(parent))) {
      fault('RG308', 'Object IDs and parent IDs need 1–64 letters, digits, underscores or dashes, starting with a letter or underscore.', loc);
    }
    return { id, parent, mesh, pose: spatialPose(point, yaw, scale, pitch, roll, loc) };
  }

  // Keep the original profile for all scenes up to 1024 parts. When a stage
  // instantiates shared meshes, bound distinct storage and expanded work separately.
  const meshTriangles = new WeakMap();
  function triangleCount(mesh) {
    if (!meshTriangles.has(mesh)) {
      let count = 0;
      for (const part of mesh) {
        if (part.kind === 'box') count += 12;
        else if (part.kind === 'wheel') count += part.sides * 4 - 4;
        else for (const polygon of part.polygons) count += polygon.length - 2;
      }
      meshTriangles.set(mesh, count);
    }
    return meshTriangles.get(mesh);
  }
  function validSceneMeshes(meshes) {
    let expanded = 0;
    for (const mesh of meshes) expanded += mesh.length;
    if (expanded <= 1024) return true;
    if (expanded > 16_384) return false;
    let distinct = 0;
    for (const mesh of new Set(meshes)) if ((distinct += mesh.length) > 1024) return false;
    let triangles = 0;
    for (const mesh of meshes) {
      if ((triangles += triangleCount(mesh)) > 4_194_304) return false;
    }
    return true;
  }

  // A camera pass can show one plane. Existing pools share one water
  // level. Check all possible detail levels and each captured frame.
  const reflectionKinds = new WeakMap();
  function reflectionKind(mesh) {
    if (!mesh) return 0;
    if (reflectionKinds.has(mesh)) return reflectionKinds.get(mesh);
    let kind = 0;
    for (const part of mesh) if (part.mirror) kind |= part.mirror.planar ? 2 : 1;
    if (kind === 2 && !(coordinateTools ??= tools.createGraphics()).mirrorPlane(mesh)) kind = -1;
    reflectionKinds.set(mesh, kind);
    return kind;
  }
  function reflectionProblem(items) {
    let mirrors = 0, plane = false;
    for (const item of items) {
      let kind = reflectionKind(Array.isArray(item) ? item : item.mesh);
      if (item.detail) for (const { mesh } of item.detail) kind |= reflectionKind(mesh);
      if (kind < 0) return 'Keep all reflecting faces of the object in one plane with the same blur.';
      if (kind) mirrors++;
      if (kind & 2) plane = true;
      if (kind === 3 || plane && mirrors > 1) return 'Use one reflecting object per scene. Water and a tilted mirror require separate views.';
    }
  }

  const fieldUsage = new WeakMap();
  function meshFields(mesh) {
    if (!fieldUsage.has(mesh)) {
      let usage = 0;
      for (const { fields } of mesh) if (fields) {
        usage = fields.code.some(row => row[0] === 'time') ? 2 : 1;
        if (usage === 2) break;
      }
      fieldUsage.set(mesh, usage);
    }
    return fieldUsage.get(mesh);
  }
  function fieldClock(usage, time, light) {
    if (light?.water?.speed && (light.water.caustics || light.water.shafts)) return { fieldTime: time };
    if (!usage) return;
    if (!light) fault('RG308', 'A programmable surface needs a lit scene. Use lit() or withLights().');
    if (usage === 2) return { fieldTime: time };
  }

  function sceneGraph(nodes, view, background, loc) {
    if (!nodes.length || nodes.length > 256) fault('RG308', 'A scene needs 1–256 nodes.', loc);
    const meshes = [];
    for (const node of nodes) {
      if (node.mesh) meshes.push(node.mesh);
      if (node.detail) for (const level of node.detail) meshes.push(level.mesh);
    }
    if (!validSceneMeshes(meshes)) {
      fault('RG308', 'A scene supports 1024 distinct mesh parts. Reuse a shared mesh for up to 16,384 placed parts and 4,194,304 triangles.', loc);
    }
    const mirrorError = reflectionProblem(nodes);
    if (mirrorError) fault('RG308', mirrorError, loc);
    if (!colorPattern.test(background)) fault('RG308', 'A scene background needs a six-digit hex color.', loc);
    const byId = new Map();
    for (const node of nodes) {
      if (byId.has(node.id)) fault('RG308', `Duplicate object ID ${node.id}.`, loc);
      byId.set(node.id, node);
    }
    const ordered = [];
    const done = new Set();
    const visiting = new Set();
    function visit(node) {
      if (done.has(node.id)) return;
      if (visiting.has(node.id)) fault('RG308', `Scene parent cycle reaches ${node.id}.`, loc);
      visiting.add(node.id);
      if (node.parent) {
        const parent = byId.get(node.parent);
        if (!parent) fault('RG308', `${node.id} has unknown parent ${node.parent}.`, loc);
        visit(parent);
      }
      visiting.delete(node.id);
      done.add(node.id);
      ordered.push(node);
    }
    for (const node of nodes) visit(node);
    const fields = fieldTools && meshes.reduce((usage, mesh) => Math.max(usage, meshFields(mesh)), 0);
    return { nodes: ordered, view, background, ...(fields && { fields }) };
  }

  const signedAngle = angle => normalizedYaw(angle + 180) - 180;
  function rolledView(view, angle, loc) {
    if (!Number.isFinite(angle)) fault('RG308', 'A view needs a finite roll angle.', loc);
    const roll = signedAngle(angle);
    const { roll: prior, ...rest } = view;
    return roll ? { ...rest, roll } : rest;
  }
  function view3d(mode, eye, target, size, loc) {
    const validSize = mode === 'perspective' ? size >= 10 && size <= 140 : size >= 0.01 && size <= 20_000;
    if (!validSize || Math.hypot(target.x - eye.x, target.y - eye.y, target.z - eye.z) < 0.001) {
      fault('RG308', 'Use different camera and target positions, with a 10–140 degree field of view or 0.01–20,000m orthographic height.', loc);
    }
    return { mode, eye: [eye.x, eye.y, eye.z], target: [target.x, target.y, target.z], size };
  }

  const easings = {
    linear: t => t,
    in: t => t * t * t,
    out: t => 1 - (1 - t) ** 3,
    inOut: t => t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2,
  };

  // The value of a camera track at a time: the first key before it, the last key after it,
  // and between two keys a blend eased by the later key.
  function sampleKeys(keys, time, field, blend) {
    const next = firstAfter(keys, key => compare(key.time, time) <= 0);
    if (next === 0 || next === keys.length) return keys[Math.max(0, next - 1)][field];
    const before = keys[next - 1];
    const after = keys[next];
    const phase = easings[after.easing](asNumber(div(sub(time, before.time), sub(after.time, before.time))));
    return blend(before[field], after[field], (a, b) => a + (b - a) * phase);
  }
  function blendView(a, b, mix) {
    const view = { mode: a.mode, eye: a.eye.map((value, axis) => mix(value, b.eye[axis])),
      target: a.target.map((value, axis) => mix(value, b.target[axis])), size: mix(a.size, b.size) };
    if (!a.roll && !b.roll) return view;
    const start = a.roll ?? 0;
    return rolledView(view, start + mix(0, signedAngle((b.roll ?? 0) - start)));
  }
  // The view at a time on a view track. On a curved track the eye and the target pass through every key along a
  // smooth line (a Catmull-Rom spline timed by the keys); the size always goes straight, so it cannot overshoot.
  function sampleViews(keys, time, curved) {
    if (!curved) return sampleKeys(keys, time, 'view', blendView);
    const next = firstAfter(keys, key => compare(key.time, time) <= 0);
    if (next === 0 || next === keys.length) return keys[Math.max(0, next - 1)].view;
    const before = keys[next - 1];
    const after = keys[next];
    return curvedView(keys, next, easings[after.easing](asNumber(div(sub(time, before.time), sub(after.time, before.time)))));
  }
  function curvedView(keys, next, phase) {
    const at = index => asNumber(keys[index].time);
    const span = at(next) - at(next - 1);
    const along = field => keys[next].view[field].map((_, axis) => {
      const point = index => keys[index].view[field][axis];
      // The speed through a key is the average over its two neighbours; an end key takes the speed of its one move.
      const speed = index => {
        const [low, high] = [Math.max(0, index - 1), Math.min(keys.length - 1, index + 1)];
        return (point(high) - point(low)) / (at(high) - at(low));
      };
      const [u, u2, u3] = [phase, phase * phase, phase * phase * phase];
      return (2 * u3 - 3 * u2 + 1) * point(next - 1) + (u3 - 2 * u2 + u) * span * speed(next - 1)
        + (-2 * u3 + 3 * u2) * point(next) + (u3 - u2) * span * speed(next);
    });
    const [from, to] = [keys[next - 1].view, keys[next].view];
    return { ...blendView(from, to, (a, b) => a + (b - a) * phase), eye: along('eye'), target: along('target') };
  }
  const blendCamera = (a, b, mix) => ({ ...a, distance: mix(a.distance, b.distance), angle: mix(a.angle, b.angle) });
  function focusDistance(distance, loc) {
    if (!(distance >= 0.05 && distance <= 50_000)) fault('RG308', 'Focus distance must be between 0.05m and 50000m.', loc);
    return distance;
  }
  function cameraKeys(keys, loc, kind = 'camera') {
    if (!keys.length || keys.length > 64 || keys.some((key, index) => index > 0 && compare(keys[index - 1].time, key.time) >= 0)) {
      fault('RG308', `A ${kind} track needs 1–64 keys with increasing times.`, loc);
    }
  }

  function samplePose(node, time) {
    if (!node.keys) return node.pose;
    const next = firstAfter(node.keys, key => compare(key.time, time) <= 0);
    if (next === 0 || next === node.keys.length) return node.keys[Math.max(0, next - 1)].pose;
    const before = node.keys[next - 1];
    const after = node.keys[next];
    let phase = asNumber(div(sub(time, before.time), sub(after.time, before.time)));
    if (node.easing === 'smooth') phase = phase * phase * (3 - 2 * phase);
    const blend = (a, b) => a + (b - a) * phase;
    const position = before.pose.position.map((value, axis) => blend(value, after.pose.position[axis]));
    const scale = blend(before.pose.scale, after.pose.scale);
    if (node.rotation === 'unwrapped') {
      // Blend the authored channels first. Wrap only when producing the
      // pose, so repeats, shutter samples and seeks see the same phase.
      const angle = i => {
        const start = before.angles[i], end = after.angles[i];
        return Number.isFinite(end - start) ? blend(start, end) : start * (1 - phase) + end * phase;
      };
      return orientedPose(position, angle(0), scale, angle(1), angle(2));
    }
    const yawDelta = ((after.pose.yaw - before.pose.yaw + 540) % 360) - 180;
    const yaw = normalizedYaw(before.pose.yaw + yawDelta * phase);
    const tilt = mixTilt(before.pose.yaw, before.pose.tilt, after.pose.yaw, after.pose.tilt, yaw, phase);
    return { position, yaw, scale, ...(tilt && { tilt }) };
  }

  // Bending leaves larger faces non-planar, so every face becomes triangles first.
  // Explicit per-corner weights take precedence over distance to the bones.
  function bent(mesh, joints, motion, seconds, blend, loc, rigged) {
    const transforms = rigged ? rigTransforms(rigged, motion, seconds) : jointTransforms(joints, sampleMotion(joints, motion, seconds));
    const bound = new Map();
    const move = point => {
      const id = point.join(',');
      if (!bound.has(id)) bound.set(id, weights(joints, point, blend));
      return skinPoint(point, bound.get(id), transforms);
    };
    return mesh.map(({ sides, polygons, uvs, uvs1, colors, skin, bind, normals: _, tangents: _t, ...part }) => {
      const triangles = [];
      const corners = [], secondary = [], paint = [];
      partPolygons({ ...part, sides, polygons }).forEach((polygon, face) => {
        const moved = bind ? polygon.map((point, corner) => skinPoint(point, bind[face][corner], transforms)) : polygon.map(move);
        for (let index = 1; index + 1 < polygon.length; index++) {
          triangles.push([moved[0], moved[index], moved[index + 1]]);
          if (uvs) corners.push([uvs[face][0], uvs[face][index], uvs[face][index + 1]]);
          if (colors) paint.push([colors[face][0], colors[face][index], colors[face][index + 1]]);
          if (uvs1) secondary.push([uvs1[face][0], uvs1[face][index], uvs1[face][index + 1]]);
        }
      });
      if (triangles.length > 4096) fault('RG302', 'A posed part can have up to 4,096 triangles.', loc);
      return solid(triangles, { ...part, ...(colors && { colors: paint }), ...(uvs && { uvs: corners }), ...(uvs1 && { uvs1: secondary }) });
    });
  }

  // A playing object shows its skinned mesh bent at the scene time; equal times share one mesh so renderers can reuse it.
  const actorAt = tools.createSkinMotion?.({ createGraphics: tools.createGraphics, weights, skinPoint, solid,
    createMotionSampler, rowTransforms, rigTransforms, triangleCount });
  // A lower-detail skin reuses the full character's clip. Require the
  // same ordered joint hierarchy and rest transforms, but allow different
  // topology and vertex weights. Validate each immutable pair only once.
  const compatibleSkins = new WeakMap();
  function matchesSkin(a, b) {
    if (a === b) return true;
    if (!a || !b || a.joints.length !== b.joints.length || Boolean(a.rig) !== Boolean(b.rig)) return false;
    if (compatibleSkins.get(a)?.has(b)) return true;
    const same = (x, y) => x === y || (x && y && x.length === y.length && x.every((v, i) => v === y[i]));
    for (let i = 0; i < a.joints.length; i++) {
      const left = a.joints[i], right = b.joints[i];
      if (left.name !== right.name || left.parent !== right.parent || !same(left.at, right.at)) return false;
      if (a.rig) for (const key of ['rest', 'before', 'inverse']) if (!same(a.rig[key][i], b.rig[key][i])) return false;
    }
    if (!compatibleSkins.has(a)) compatibleSkins.set(a, new WeakSet());
    compatibleSkins.get(a).add(b);
    return true;
  }
  const played = new WeakMap();
  const { shapeClip, loopClip, allShapes, sampleShapes, shapeAmount, shapeSlope, shapeTrack, shapeBase, morphPart, shapeFrame, morphNormals,
    checkShapeCount, mergeShapes, transformShapes, shapeOffsets } = tools.createShapeMotion?.({
    asNumber, compare, fault, clipLimit, actorAt, weights, partPolygons, solid, triangleCount, createGraphics: tools.createGraphics,
  }) ?? { shapeClip: () => undefined, allShapes: () => undefined, mergeShapes: parts => parts };
  // A decimal period such as 0.3 s does not divide its own multiple
  // exactly in binary64. Resolve a wrap within roundoff to the first key.
  function clipPhase(seconds, duration, loop) {
    if (seconds <= 0) return 0;
    if (!loop || duration <= 0) return Math.min(seconds, duration);
    const phase = seconds % duration;
    return Math.min(phase, duration - phase) <= Number.EPSILON * seconds * 2 ? 0 : phase;
  }
  // t and from are reduced fractions. After cancelling the common
  // denominator in the cross products, any remaining common factor
  // divides that same small gcd. Preserve exactly the binary64 result
  // of asNumber(sub(t, from)), even for long decimal start offsets.
  function secondsSince(t, from) {
    if (!from?.n) return asNumber(t);
    const g = gcd(from.d, t.d);
    let n = t.n * from.d - from.n * t.d, d = from.d * t.d;
    if (g > 1n) {
      const divisor = g * gcd(n / g, g);
      n /= divisor;
      d /= divisor;
    }
    return Number(n) / Number(d);
  }
  function playClock(mesh, { clip: name, from }, time) {
    const curves = shapeClip(mesh, name);
    const clip = curves?.joint ?? mesh[0].skin.clips.find(entry => entry.name === name);
    const seconds = clipPhase(secondsSince(time, from), clip.duration, clip.loop);
    if (!curves) return { clip, seconds };
    return { clip, seconds, amounts: sampleShapes(curves.tracks, seconds) };
  }
  function playbackPose(mesh, action, time) {
    const current = playClock(mesh, action, time);
    const blend = action.blend;
    if (!blend) return current;
    let amount = blend.amount;
    if (blend.duration) {
      const elapsed = sub(time, blend.from);
      const t = elapsed.n <= 0n ? 0 : compare(elapsed, blend.duration) >= 0 ? 1 : asNumber(div(elapsed, blend.duration));
      amount = t * t * (3 - 2 * t);
    }
    return { ...current, blend: { ...playClock(mesh, blend, time), from: blend.from, duration: blend.duration, amount } };
  }
  function recordedAction({ clip, from, blend }) {
    const readTime = stamp => fraction(...stamp.split('/').map(BigInt));
    return { clip, from: readTime(from), ...(blend && { blend: {
      clip: blend.clip, from: readTime(blend.from),
      ...(blend.duration ? { duration: readTime(blend.duration) } : { amount: blend.amount }),
    } }) };
  }
  function playedMesh(mesh, { clip, seconds, pose }) {
    if (pose) return pose.mesh;
    // Pre-trajectory and trajectory/1 replay digests use the old baked geometry.
    const { joints, blend } = mesh[0].skin;
    const name = clip.name;
    if (!played.has(mesh)) played.set(mesh, new Map());
    const poses = played.get(mesh);
    const id = `${name}:${seconds}`;
    if (!poses.has(id)) {
      // Never hold hundreds of copies of a full character in a loop.
      const keep = Math.max(1, Math.min(64, Math.floor(65536 / triangleCount(mesh))));
      if (poses.size >= keep) poses.delete(poses.keys().next().value);
      poses.set(id, bent(mesh, joints, clip, seconds, blend, undefined, mesh[0].skin.rig && mesh[0].skin));
    }
    return poses.get(id);
  }

  // Daylight for a sun direction: the Preetham model as the Three.js `Sky` object computes it, sun disc included, one
  // pixel per direction of a full turn across and straight up to straight down, in a sky file's bytes.
  // The sky Three.js's Sky object draws (examples/jsm/objects/Sky.js, r187), as light for each direction of a full turn.
  function bakeSky(width, height, sun, turbidity, rayleigh, haze, coverage) {
    const pixels = new Uint8Array(width * height * 4);
    const sunLight = 1000 * Math.max(0, 1 - Math.exp(-((1.6110731556870734 - Math.acos(Math.max(-1, Math.min(1, sun[1])))) / 1.5)));
    const fade = 1 - Math.max(0, Math.min(1, 1 - Math.exp(sun[1] / 450000)));
    const betaR = [5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5].map(value => value * (rayleigh - (1 - fade)));
    const betaM = [1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14].map(value => 0.434 * 0.2 * turbidity * 10e-18 * value * haze);
    const g = 0.8;
    const low = Math.max(0, Math.min(1, (1 - sun[1]) ** 5));
    // The sun's disc is half a degree across, less than a pixel here: it is drawn a pixel and a half wide and that much dimmer.
    const pixel = Math.PI / height;
    const [rim, core] = [Math.cos(1.25 * pixel), Math.cos(0.25 * pixel)];
    const dimmed = Math.min(1, (0.00930842 / (0.75 * pixel)) ** 2);
    const fract = value => value - Math.floor(value);
    const clamp = value => Math.max(0, Math.min(1, value));
    const smooth = (from, to, value) => { const t = clamp((value - from) / (to - from)); return t * t * (3 - 2 * t); };
    const gradient = (x, y) => {
      let [a, b, c] = [fract(x * 0.1031), fract(y * 0.103), fract(x * 0.0973)];
      const dot = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
      [a, b, c] = [a + dot, b + dot, c + dot];
      return [fract((a + b) * c) * 2 - 1, fract((a + c) * b) * 2 - 1];
    };
    const noise = (x, y) => {
      const [ix, iy] = [Math.floor(x), Math.floor(y)];
      const [fx, fy] = [x - ix, y - iy];
      const [ux, uy] = [fx, fy].map(f => f * f * f * (f * (f * 6 - 15) + 10));
      const corner = (cx, cy) => { const [gx, gy] = gradient(ix + cx, iy + cy); return gx * (fx - cx) + gy * (fy - cy); };
      const [a, b, c, d] = [corner(0, 0), corner(1, 0), corner(0, 1), corner(1, 1)];
      return (a + (b - a) * ux + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uy) * 1.6;
    };
    const billows = (x, y) => {
      let [result, amplitude] = [0, 1];
      for (let octave = 0; octave < 4; octave++) {
        result += amplitude * noise(x, y);
        amplitude *= 0.5;
        [x, y] = [x * 2, y * 2];
      }
      return result;
    };
    for (let row = 0; row < height; row++) {
      const lift = (0.5 - (row + 0.5) / height) * Math.PI;
      for (let column = 0; column < width; column++) {
        const turn = ((column + 0.5) / width - 0.5) * 2 * Math.PI;
        const direction = [Math.sin(turn) * Math.cos(lift), Math.sin(lift), -Math.cos(turn) * Math.cos(lift)];
        const zenith = Math.acos(Math.max(0, direction[1]));
        const inverse = 1 / (Math.cos(zenith) + 0.15 * (93.885 - zenith * 180 / Math.PI) ** -1.253);
        const toward = direction[0] * sun[0] + direction[1] * sun[1] + direction[2] * sun[2];
        const rayleighPhase = 0.05968310365946075 * (1 + (toward * 0.5 + 0.5) ** 2);
        const hazePhase = 0.07957747154594767 * (1 - g * g) / (1 - 2 * g * toward + g * g) ** 1.5;
        const disc = clamp((toward - rim) / (core - rim)) * dimmed;
        // Clouds lie on a plane overhead; where the noise rises above the coverage, the sky's own light shades them.
        let [cloud, alpha, shade, silver, edge] = [false, 0, 0, 0, 0];
        if (coverage > 0 && direction[1] > 0) {
          const [cx, cz] = [direction[0] / (direction[1] * 0.55) * 0.0002, direction[2] / (direction[1] * 0.55) * 0.0002];
          const density = clamp(billows(cx * 1000, cz * 1000) * 0.7 + 0.5);
          const threshold = 1 - clamp(coverage + (noise(cx * 300, cz * 300) * 0.37) * 0.6);
          const mask = smooth(threshold, threshold + 0.3, density);
          const horizon = smooth(0, 0.06, direction[1]);
          const depth = Math.max(0, density - threshold);
          const beer = Math.exp(depth * -4);
          cloud = true;
          shade = 0.45 + 0.55 * clamp(beer * (1 - beer * beer) * 2.6);
          silver = Math.max(0, Math.min(3, 0.51 / (1.49 - toward * 1.4) ** 1.5));
          edge = mask * horizon * (1 - mask * horizon) * 4;
          alpha = (1 - Math.exp(depth * 0.4 * -12)) * horizon;
        }
        const day = Math.max(smooth(-0.08, 0.3, sun[1]), 0.03);
        const at = (row * width + column) * 4;
        const light = [0, 1, 2].map(channel => {
          const through = Math.exp(-(betaR[channel] * 8400 * inverse + betaM[channel] * 1250 * inverse));
          const share = sunLight * (betaR[channel] * rayleighPhase + betaM[channel] * hazePhase) / (betaR[channel] + betaM[channel]);
          const scattered = (share * (1 - through)) ** 1.5 * (1 + low * ((share * through) ** 0.5 - 1));
          const tint = [0, 0.0003, 0.00075][channel];
          let seen = (scattered + 0.1 * through) * 0.04 + 760 * disc * Math.min(sunLight * through, 80) + tint;
          if (cloud) {
            const lit = sunLight * through * 0.22 * 0.04;
            const colored = (scattered * 0.04 + tint + lit * shade + lit * silver * edge * 0.6) * day;
            seen -= 0.1 * through * 0.04 * alpha;
            seen += (seen + (colored - seen) * through - seen) * alpha;
          }
          return Math.max(0, seen);
        });
        const most = Math.max(...light);
        if (!(most > 1e-32)) continue;
        const exponent = Math.floor(Math.log2(most)) + 1;
        const scale = 2 ** (8 - exponent);
        for (let channel = 0; channel < 3; channel++) pixels[at + channel] = Math.min(255, Math.floor(light[channel] * scale));
        pixels[at + 3] = exponent + 128;
      }
    }
    return pixels;
  }

  // A mesh given waves shows them at the scene time; a part of another kind becomes a solid first.
  const wavedAt = new WeakMap();
  function wavedMesh(mesh, seconds) {
    if (!wavedAt.has(mesh)) wavedAt.set(mesh, new Map());
    const made = wavedAt.get(mesh);
    if (!made.has(seconds)) {
      if (made.size >= 8) made.delete(made.keys().next().value);
      made.set(seconds, mesh.map(part => !part.waves ? part : waveMesh(part.kind === 'solid' ? part : (({ sides, polygons, ...kept }) => solid(partPolygons(part), kept))(part), seconds)));
    }
    return made.get(seconds);
  }

  // Apply the same local turns in the game, film, and rebound take, always from the undeformed pose.
  const tumbledAt = new WeakMap();
  function turnedMesh(mesh, key, turn) {
    if (!tumbledAt.has(mesh)) tumbledAt.set(mesh, new Map());
    const made = tumbledAt.get(mesh);
    if (!made.has(key)) {
      if (made.size >= 8) made.delete(made.keys().next().value);
      made.set(key, transformed(mesh, turn, true, turn));
    }
    return made.get(key);
  }
  function tumble(mesh, rates, seconds) {
    const [sx, cx, sz, cz] = rates.flatMap(rate => [Math.sin(rate * seconds * radians), Math.cos(rate * seconds * radians)]);
    return turnedMesh(mesh, `${rates}/${seconds}`, ([x, y, z]) => {
      [x, y] = [x * cz - y * sz, x * sz + y * cz];
      return [x, y * cx - z * sx, y * sx + z * cx];
    });
  }
  function visualSpin(turns, seconds) {
    const { tumble, lean, tilt } = turns;
    let spin = tumble && localTurn(tumble[0] * seconds, tumble[1] * seconds);
    if (lean) spin = spin ? product(localTurn(...lean), spin) : localTurn(...lean);
    if (tilt) spin = spin ? product(tilt, spin) : tilt;
    return spin;
  }
  function poseMesh(mesh, turns, seconds) {
    if (turns.tumble) mesh = tumble(mesh, turns.tumble, seconds);
    if (turns.lean) mesh = tumble(mesh, turns.lean, 1);
    if (turns.tilt) mesh = turnedMesh(mesh, turns.tilt.join(), point => rotated(turns.tilt, point));
    return mesh;
  }

  // WebGL draws a rigid mesh in its original coordinates, including normals. Software,
  // inspection and the replay digest can still request the fully posed geometry.
  const morphMesh = { enumerable: true, configurable: true, get() { return this.morph.mesh; } };
  const actorMesh = { enumerable: true, get() { return playedMesh(this.actor.rest, this.actor); } };
  function posedObject(object, turns, seconds, actor) {
    // Keep the live channels off the serialized picture. The software renderer
    // (or an older replay digest) can still request the exact triangle mesh.
    const morph = object.shaped && 'mesh' in object.shaped && object.shaped;
    if (morph) Object.defineProperty(object, 'morph', { value: morph });
    if (actor) Object.defineProperty(object, 'actor', { value: actor });
    if (actor?.full) {
      let high;
      Object.defineProperty(object, 'full', { enumerable: true, get() {
        return high ??= actorAt(actor.full, actor, actor.from).pose.mesh;
      } });
    }
    if (!turns) {
      // Offline WebGL steps this mesh in its own page from the shared rest pose.
      // A recording or a camera query also needs only the rest pose and time.
      if (actor) {
        Object.defineProperty(object, 'mesh', actorMesh);
      } else if (morph) {
        Object.defineProperty(object, 'mesh', morphMesh);
      } else if (object.waved) {
        let result;
        Object.defineProperty(object, 'mesh', { enumerable: true, get: () => result ??= wavedMesh(object.waved, object.wave) });
      }
      return object;
    }
    let baked;
    const original = object.mesh;
    const source = actor ? () => baked ??= playedMesh(original, actor) : morph ? () => morph.mesh : () => original;
    if (actor && !actor.full && object.full) Object.defineProperty(object, 'full', { enumerable: true, get: source });
    if (!original.some(part => part.mirror)) {
      const spin = visualSpin(turns, seconds);
      Object.defineProperty(object, 'instance', { value: actor || morph ? { get mesh() { return source(); }, spin } : { mesh: original, spin } });
    }
    let shown;
    Object.defineProperty(object, 'mesh', { enumerable: true, get: () => shown ??= poseMesh(source(), turns, seconds) });
    return object;
  }

  // Where a drifting floater stands at a time: every floater that drifts on the same water is stepped together from 0s, sixty times a second,
  // so the water is stepped through once. Each is pulled down the water's slope under it, loses 6% of its speed a second,
  // and comes back from a pool wall with three tenths of its speed. Keep bounded checkpoints like the water grid.
  const driftStates = new Map();
  function driftedPlace(scene, node, seconds) {
    const all = scene.nodes.filter(other => other.float?.drift && other.float.waves === node.float.waves);
    const key = JSON.stringify([node.float.waves, node.float.at, all.map(other => [other.pose.position, other.float.drift, other.pose.yaw, other.float.turn])]);
    const wanted = Math.max(0, Math.round(seconds * 60));
    const initial = () => all.map(other => [other.pose.position[0], other.pose.position[2], 0, 0, other.pose.yaw]);
    let state = driftStates.get(key);
    if (!state) {
      state = { steps: 0, places: initial(), saved: new Map(), stride: 15 };
      if (driftStates.size >= 4) driftStates.delete(driftStates.keys().next().value);
      driftStates.set(key, state);
    }
    let best = state.steps <= wanted ? state.steps : 0;
    if (state.steps > wanted || wanted - state.steps >= state.stride) {
      for (const step of state.saved.keys()) if (step > best && step <= wanted) best = step;
    }
    if (best !== state.steps) {
      state.places = best ? state.saved.get(best).map(place => place.slice()) : initial();
      state.steps = best;
    }
    const pool = node.float.waves[0]?.pool;
    const [ox, , oz] = node.float.at;
    for (; state.steps < wanted; state.steps++) {
      state.places.forEach((place, index) => {
        const [nx, ny, nz] = waveMesh({ waves: node.float.waves, polygons: [[[0, 0, 0], [0, 0, 1e-3], [1e-3, 0, 0]]], center: [place[0] - ox, 0, place[1] - oz] }, state.steps / 60).normals[0][0];
        const pull = all[index].float.drift / 60;
        [place[2], place[3]] = [(place[2] + nx / ny * pull) * 0.94 ** (1 / 60), (place[3] + nz / ny * pull) * 0.94 ** (1 / 60)];
        place[0] += place[2] / 60;
        // A turning floater brings its front, its +z side, round toward the way it moves, by the same share of what is left every step.
        const turn = all[index].float.turn;
        if (turn && Math.hypot(place[2], place[3]) > 1e-9) {
          const aside = Math.atan2(place[2], place[3]) / radians - place[4];
          place[4] += (aside - 360 * Math.round(aside / 360)) * (1 - Math.exp(-turn / 60));
        }
        place[1] += place[3] / 60;
        if (pool) [[0, ox, pool.width / 2], [1, oz, pool.depth / 2]].forEach(([axis, middle, half]) => {
          if (Math.abs(place[axis] - middle) <= half) return;
          place[axis] = middle + Math.sign(place[axis] - middle) * half;
          place[axis + 2] *= -0.3;
        });
      });
      const step = state.steps + 1;
      if (step % state.stride === 0 && !state.saved.has(step)) {
        if (state.saved.size === 32) {
          state.stride *= 2;
          for (const older of state.saved.keys()) if (older % state.stride) state.saved.delete(older);
        }
        if (step % state.stride === 0) state.saved.set(step, state.places.map(place => place.slice()));
      }
    }
    return state.places[all.indexOf(node)];
  }

  const visibleObject = (selection, id) => !selection ||
    (!selection.only || selection.only.has(id)) && !selection.hidden?.has(id);
  // `world` receives every node's world pose, including groups. Choose levels of detail against `view`.
  // Add the accessor directly. Replacing a mesh data property with
  // an accessor on every instance moves live objects off the fast path.
  function shapeObject(id, shaped, position, yaw, scale) {
    const object = { id };
    Object.defineProperty(object, 'mesh', morphMesh);
    object.shaped = shaped;
    object.position = position;
    object.yaw = yaw;
    object.scale = scale;
    Object.defineProperty(object, 'morph', { value: shaped });
    return object;
  }
  function sampleScene(scene, time, world, view = scene.view, posesOnly = false, animated = false, legacy = false, selection, mount) {
    const objects = [];
    // A flat display list does not need an id map. Tracking and inspection
    // pass their own map and still receive every pose, including groups.
    if (!world && scene.nodes.some(node => node.parent !== undefined)) world = new Map();
    let previousMesh, drift, waves;
    for (const node of scene.nodes) {
      const local = samplePose(node, time);
      const parent = world?.get(node.parent);
      let pose = local;
      if (parent) {
        const offset = local.position.map(value => value * parent.scale);
        const [x, y, z] = parent.tilt ? rotated(parent.tilt, offset) : offset;
        const cosine = Math.cos(parent.yaw * radians);
        const sine = Math.sin(parent.yaw * radians);
        pose = { position: [
          parent.position[0] + x * cosine + z * sine,
          parent.position[1] + y,
          parent.position[2] - x * sine + z * cosine,
        ], yaw: normalizedYaw(parent.yaw + local.yaw), scale: parent.scale * local.scale };
        // Separate the combined heading from the parent's tilt in the child's local axes.
        if (parent.tilt) pose.tilt = product(heading(-local.yaw), product(parent.tilt, rotation(local.yaw, local.tilt)));
        else if (local.tilt) pose.tilt = local.tilt;
      }
      if (!Number.isFinite(pose.scale) || pose.scale > 1e6 || pose.scale < 1e-9 || pose.position.some(value => Math.abs(value) > 1e7)) {
        fault('RG308', `World transform for ${node.id} exceeds the scene coordinate limits.`);
      }
      world?.set(node.id, pose);
      if (!node.mesh) continue;
      let lean;
      if (node.float) {
        if (node.float.drift) {
          const [x, z, , , yaw] = driftedPlace(scene, node, asNumber(time));
          pose = { ...pose, position: [x, pose.position[1], z], yaw };
        }
        // The water's height and slope under the object's own place: it rises by the one and leans by the other.
        const [x, y, z] = pose.position.map((value, axis) => value - node.float.at[axis]);
        const under = waveMesh({ waves: node.float.waves, polygons: [[[0, 0, 0], [0, 0, 1e-3], [1e-3, 0, 0]]], center: [x, 0, z] }, asNumber(time));
        pose = { ...pose, position: [pose.position[0], pose.position[1] + under.center[1] + under.polygons[0][0][1], pose.position[2]] };
        world?.set(node.id, pose);
        const [nx, ny, nz] = under.normals[0][0];
        const [cosine, sine] = [Math.cos(pose.yaw * radians), Math.sin(pose.yaw * radians)];
        // The slope as the object's own axes see it, which its yaw has turned.
        const [ox, oz] = [nx * cosine - nz * sine, nx * sine + nz * cosine];
        const [pitch, roll] = [Math.atan2(oz, ny) / radians * node.float.lean, -Math.asin(Math.max(-1, Math.min(1, ox))) / radians * node.float.lean];
        if (pitch || roll) lean = [Math.round(pitch * 100) / 100, Math.round(roll * 100) / 100];
      }
      const { tilt, position, yaw, scale } = pose;
      const turns = (tilt || node.tumble || lean) && { ...(tilt && { tilt }),
        ...(node.tumble && { tumble: [node.tumble.pitch, node.tumble.roll] }), ...(lean && { lean }) };
      if (mount && node.id === mount && (node.tumble || lean)) {
        // Keep secondary spin local to the mount. A mesh-only tumble
        // must not change the node transform inherited by children.
        world.set(node.id, { ...pose, mountTilt: visualSpin(turns, asNumber(time)) });
      }
      // Tracking and inspection only need world coordinates. Avoid deforming,
      // skinning or baking the entire shot just to read a subject position.
      // Resolve transforms first. A hidden parent or tracking point still
      // moves its children, the camera, the lens and any lagged aim.
      if (posesOnly || !visibleObject(selection, node.id)) continue;
      const playback = node.play && playbackPose(node.mesh, node.play, time);
      const elapsed = node.shaping && secondsSince(time, node.shapingFrom);
      const phase = node.shapePeriod ? clipPhase(elapsed, node.shapePeriod, true) : elapsed;
      const keyed = node.shaping && sampleShapes(node.shaping, phase);
      const amounts = allShapes(playback, keyed);
      const shaped = amounts && shapeFrame(node.mesh, amounts, playback && keyed, animated);
      let mesh = node.mesh;
      if (mesh !== previousMesh) {
        previousMesh = mesh;
        drift = mesh.some(part => part.mirror?.drift);
        waves = undefined;
      }
      const waved = !amounts && !node.detail && (waves ??= mesh.some(part => part.waves));
      // Keep animated GLB topology stable over camera moves. A single
      // frame can still freeze the mesh chosen by its own camera.
      if (node.detail && !(animated && playback) && view.mode === 'perspective') {
        // An object twice the size reads as one at half the distance.
        const distance = Math.hypot(...pose.position.map((value, axis) => value - view.eye[axis])) / pose.scale;
        for (const level of node.detail) if (distance >= level.beyond) mesh = level.mesh;
      }
      const actor = playback && !animated && (legacy && !playback.blend && !shaped && mesh === node.mesh ? { rest: mesh, ...playback }
        : actorAt(mesh, playback, node.play.from, mesh === node.mesh ? undefined : node.mesh, shaped));
      if (shaped && !animated && !actor && !turns && !node.rig && !drift) {
        objects.push(shapeObject(node.id, shaped, position, yaw, scale));
        continue;
      }
      // Store the full-resolution source before applying rotations.
      if (waved && turns && !animated) mesh = wavedMesh(mesh, asNumber(time));
      const full = node.mesh;
      objects.push(posedObject({ id: node.id, mesh, ...((turns || waved || mesh !== full) && !amounts && { full }),
        ...(shaped && { shaped }), ...(turns && { turns }),
        ...(animated && playback && { playback }),
        ...(waved && !turns && { waved: node.mesh, wave: asNumber(time) }),
        ...(drift && { drift: asNumber(time) }), position, yaw, scale,
        ...(node.rig && { rig: node.rig }) }, turns, asNumber(time), actor));
    }
    return { kind: 'scene3d', view: scene.view, background: scene.background, ...(scene.light && { light: scene.light }),
      ...((scene.fields || scene.light?.water) && fieldClock(scene.fields, asNumber(time), scene.light)), objects };
  }
  function part(kind, size, sides) {
    if (size.some(value => !Number.isFinite(value) || value < 0.001 || value > 1000)) {
      fault('RG302', 'Mesh dimensions must be between 0.001m and 1000m.');
    }
    return [{ kind, size, center: [0, 0, 0], color: defaultColor, ...(sides ? { sides } : {}) }];
  }

  // A solid is a closed set of planar convex polygons around its bounding-box centre.
  function solid(polygons, base = {}) {
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    for (const polygon of polygons) for (const point of polygon) for (let axis = 0; axis < 3; axis++) {
      low[axis] = Math.min(low[axis], point[axis]);
      high[axis] = Math.max(high[axis], point[axis]);
    }
    const center = low.map((value, axis) => (value + high[axis]) / 2);
    const size = low.map((value, axis) => Math.max(high[axis] - value, 0.001));
    if (polygons.length > 4096) fault('RG302', 'A solid can have up to 4,096 faces.');
    if (size.some(value => !Number.isFinite(value) || value > 1000) || center.some(value => Math.abs(value) > 10000)) {
      fault('RG302', 'Mesh dimensions must stay within 1000m and 10,000m of the origin.');
    }
    return {
      ...base, kind: 'solid', size, center,
      polygons: polygons.map(polygon => polygon.map(point => point.map((value, axis) => value - center[axis]))),
    };
  }

  function partPolygons({ kind, size, sides, polygons, center }) {
    const [x, y, z] = size.map(value => value / 2);
    let local = polygons;
    if (kind === 'box') {
      const points = [[-x, -y, -z], [x, -y, -z], [x, y, -z], [-x, y, -z], [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]];
      local = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 4, 7, 3], [1, 2, 6, 5], [3, 7, 6, 2], [0, 1, 5, 4]]
        .map(indices => indices.map(index => points[index]));
    } else if (kind === 'wheel') {
      const ring = Array.from({ length: sides }, (_, index) => {
        const angle = index * 2 * Math.PI / sides;
        return [y * Math.cos(angle), z * Math.sin(angle)];
      });
      const left = ring.map(point => [-x, ...point]);
      const right = ring.map(point => [x, ...point]);
      local = [left.toReversed(), right];
      for (let index = 0; index < sides; index++) {
        const next = (index + 1) % sides;
        local.push([left[index], left[next], right[next], right[index]]);
      }
    }
    return local.map(polygon => polygon.map(point => point.map((value, axis) => value + center[axis])));
  }

  // `turns` says the move is a turn or stretch about the origin, which the moves of a shape then follow.
  // `lean` turns a stored normal the way `move` moves a point; without it stored normals are dropped.
  function transformed(mesh, move, turns = false, lean) {
    return mesh.map(({ sides, polygons, normals, tangents, ...kept }) => {
      const part = !normals || !lean ? kept : { ...kept, normals: normals.map(face => face.map(normal => {
        const turned = lean(normal);
        const length = Math.hypot(...turned);
        return turned.map(value => Math.round(value / length * 1e5) / 1e5);
      })) };
      if (tangents && turns && lean) {
        part.tangents = tangents.map(face => face.map(([x, y, z, hand]) => {
          const t = move([x, y, z]);
          const length = Math.hypot(...t);
          return [...t.map(value => value / length), hand];
        }));
      }
      if (part.shapes) transformShapes(part, normals, tangents, move, turns, lean);
      return solid(partPolygons({ ...part, sides, polygons }).map(polygon => polygon.map(move)), part);
    });
  }

  // Returns the outline counter-clockwise, or reports why it cannot bound a solid.
  function outline(profile, what) {
    if (profile.length < 3 || profile.length > 256) fault('RG302', `${what} needs a profile of 3–256 points.`);
    let points = profile.map(point => [point.x, point.y]);
    const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const count = points.length;
    let area = 0;
    for (let index = 0; index < count; index++) {
      const [a, b] = [points[index], points[(index + 1) % count]];
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6) fault('RG302', `${what} profile repeats point ${index + 1}.`);
      area += a[0] * b[1] - b[0] * a[1];
    }
    for (let first = 0; first < count; first++) for (let second = first + 2; second < count; second++) {
      if (first === 0 && second === count - 1) continue;
      const [a, b, c, d] = [points[first], points[(first + 1) % count], points[second], points[(second + 1) % count]];
      // Orientations alone cannot tell two disjoint collinear spans from overlapping edges.
      if (Math.max(a[0], b[0]) < Math.min(c[0], d[0]) || Math.max(c[0], d[0]) < Math.min(a[0], b[0]) ||
          Math.max(a[1], b[1]) < Math.min(c[1], d[1]) || Math.max(c[1], d[1]) < Math.min(a[1], b[1])) continue;
      if (turn(a, b, c) * turn(a, b, d) <= 0 && turn(c, d, a) * turn(c, d, b) <= 0) {
        fault('RG302', `${what} profile crosses itself between edges ${first + 1} and ${second + 1}.`);
      }
    }
    if (Math.abs(area) < 2e-6) fault('RG302', `${what} profile encloses no area.`);
    if (area < 0) points = points.toReversed();
    return { points, turn };
  }

  function triangulate(points, turn) {
    const left = points.map((_, index) => index);
    const triangles = [];
    const inside = (p, a, b, c) => turn(a, b, p) >= 0 && turn(b, c, p) >= 0 && turn(c, a, p) >= 0;
    while (left.length > 3) {
      const ear = left.findIndex((at, index) => {
        const before = left.at(index - 1);
        const after = left[(index + 1) % left.length];
        const [a, b, c] = [points[before], points[at], points[after]];
        return turn(a, b, c) > 1e-12 &&
          !left.some(other => ![before, at, after].includes(other) && inside(points[other], a, b, c));
      });
      // Collinear leftovers have no ear; dropping one keeps the covered area.
      const index = ear < 0 ? 0 : ear;
      if (ear >= 0) triangles.push([left.at(index - 1), left[index], left[(index + 1) % left.length]]);
      left.splice(index, 1);
    }
    if (turn(...left.map(index => points[index])) > 1e-12) triangles.push(left);
    return triangles;
  }

  function meshColor(hex, loc) {
    if (!colorPattern.test(hex)) fault('RG302', 'Use a six-digit hex color such as "#bcff62".', loc);
    return hex.toLowerCase();
  }

  // The fields of a mesh part that hold an image.
  const mapNames = ['texture', 'normalMap', 'surfaceMap', 'glowMap', 'shadeMap'];
  function packTextureMeshes(meshes) {
    const assets = new Map();
    const packed = meshes.map(mesh => {
      if (!mesh.some(part => mapNames.some(name => part[name]))) return mesh;
      return mesh.map(part => {
        if (!mapNames.some(name => part[name])) return part;
        const packed = { ...part };
        for (const name of mapNames) if (part[name]) { assets.set(part[name].id, part[name]); packed[name] = part[name].id; }
        return packed;
      });
    });
    return { meshes: packed, ...(assets.size && { textures: [...assets.values()] }) };
  }

  function hydrateTextureMeshes(meshes, textures = []) {
    if (!textures.length) return meshes;
    const assets = new Map(textures.map(texture => [texture.id, texture]));
    return meshes.map(mesh => mesh.map(part => mapNames.some(name => part[name])
      ? { ...part, ...Object.fromEntries(mapNames.filter(name => part[name]).map(name => [name, assets.get(part[name])])) } : part));
  }

  function track(gates, width, finish, seed) {
    if (!(width >= 2 && width <= 60) || !(finish >= 3 && finish <= 2000) || gates.length < 1 || gates.length > 64) {
      fault('RG302', 'A track needs 1–64 gates, width 2–60m and finish 3–2000m.');
    }
    if (gates.some((gate, index) => gate <= (gates[index - 1] ?? 0) || gate >= finish)) {
      fault('RG302', 'Gates must be in increasing order between the start and finish.');
    }
    gates = gates.map(gate => Math.round(gate * 1000));
    if (gates.some((gate, index) => gate <= (gates[index - 1] ?? 0) || gate >= Math.round(finish * 1000))) {
      fault('RG302', 'Gates must remain distinct after millimeter quantization.');
    }
    const obstacles = [];
    for (let z = 4800, index = 0; z < finish * 1000 - 700; z += 3350, index++) {
      const x = Math.round(width * (0.28 + random(seed, index) * 0.14) * 1000) * (index % 2 ? 1 : -1);
      if (gates.every(gate => Math.abs(gate - z) > 700)) obstacles.push([x, z]);
    }
    return { gates, width: Math.round(width * 1000), finish: Math.round(finish * 1000), seed, obstacles };
  }

  // Whether two values of one type are the same all the way down: every item, field and payload.
  // Each list item, field and payload looked at is paid for from the evaluation budget.
  function same(a, b, pay) {
    if (a === b) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
    if (Array.isArray(a)) {
      if (a.length !== b.length) return false;
      pay(a.length);
      return a.every((item, index) => same(item, b[index], pay));
    }
    const names = Object.keys(a);
    return names.length === Object.keys(b).length && names.every(name => same(a[name], b[name], pay));
  }

  function calculate(node, left, right, pay) {
    if (node.op === '&&' || node.op === '||') return right;
    const rational = decimalTypes.includes(node.left.type) || decimalTypes.includes(node.right.type);
    if (node.whole) return same(left, right, pay) === (node.op === '==');
    if (['==', '!=', '<', '<=', '>', '>='].includes(node.op)) {
      const cmp = rational ? compare(left, right) : left === right ? 0 : left < right ? -1 : 1;
      return truth(node.op, cmp);
    }
    if (rational) {
      const a = decimalTypes.includes(node.left.type) ? left : decimal(left);
      const b = decimalTypes.includes(node.right.type) ? right : decimal(right);
      if (node.op === '+') return add(a, b);
      if (node.op === '-') return sub(a, b);
      if (node.op === '*') return mul(a, b);
      const quotient = div(a, b);
      return node.type === 'Time' ? quotient : asNumber(quotient);
    }
    switch (node.op) {
      case '+': return left + right;
      case '-': return left - right;
      case '*': return left * right;
      case '/': return left / right;
      case '%': return left % right;
    }
  }

  // Words a message from its parsed parts: the source template, or a translation of it for another locale.
  function formatMessage(parts, values, locale) {
    return parts.map(part => {
      if (part.text !== undefined) return part.text;
      const value = values[part.name];
      if (part.plural) {
        const choice = part.plural[`=${value}`] ?? part.plural[new Intl.PluralRules(locale).select(value)] ?? part.plural.other;
        return formatMessage(choice, values, locale);
      }
      if (typeof value !== 'number') return value;
      return new Intl.NumberFormat(locale, part.digits === undefined ? { maximumFractionDigits: 2 } :
        { minimumFractionDigits: part.digits, maximumFractionDigits: part.digits }).format(value);
    }).join('');
  }

  const lighting = tools.createLighting?.({ asNumber, fault, makePanel, cameraKeys, colorPattern });

  const shotMethods = new Set([
    'withView', 'withViews', 'onRail', 'aimOnRail', 'aimedAt', 'travelingWith', 'mountedOn',
    'withCamera', 'withCameras', 'withLens', 'withFocus', 'focusedOn', 'pathTraced',
    'interpolated', 'onlyObjects', 'withoutObjects', 'withShadowMaps', 'withShadows', 'withGround',
    'underwater', 'withFog', 'withHaze', 'withMist', 'withLamp', 'withSpot',
    'withPanel', 'withPanelTrack', 'withBloom', 'graded',
  ]);
  const shotLayers = new Set(['trim', 'shot', 'score', 'narration', 'subtitled',
    'audio-route', 'audio-gain', 'audio-automation']);

  function createEvaluator(declarations, host = {}) {
    function pitchHz(name) {
      const pitch = /^([A-G])([#b]?)(\d)$/.exec(name);
      if (!pitch) return;
      const semitone = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[pitch[1]] + (pitch[2] === '#' ? 1 : pitch[2] === 'b' ? -1 : 0);
      return 440 * 2 ** ((semitone + 12 * (Number(pitch[3]) + 1) - 69) / 12);
    }
    const appearances = new WeakMap();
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
    const plans = new Map(declarations);
    const cache = new Map();
    let budget = 0, meshUnits = 0;
    let screenTools;
    function begin(limit) {
      screenTools?.begin();
      budget = limit;
      meshUnits = 0;
    }
    // How many function calls are running inside one another.
    let depth = 0;
    const empty = () => Object.create(null);
    // The source language of a project is written in English number and plural conventions unless it says otherwise.
    function wording({ message, values }, catalog, locale = host.sourceLocale ?? 'en') {
      const decl = plans.get(message);
      return formatMessage(catalog?.[message] ?? decl.parts, Object.fromEntries(decl.params.map(({ name }, index) => [name, values[index]])), locale);
    }
    const child = locals => Object.create(locals);
    const schema = id => plans.get(id).params.map(({ name, annotation }) => ({ name, type: annotation }));

    function args(node, locals) {
      const values = [];
      for (const { index, value } of node.bound) values[index] = expr(value, locals);
      return values;
    }

    function invoke(id, values, emit) {
      const decl = plans.get(id);
      const locals = empty();
      for (const [index, parameter] of decl.params.entries()) {
        locals[parameter.name] = values[index] === undefined ? expr(parameter.fallback, locals) : values[index];
      }
      if (decl.kind === 'record') return Object.fromEntries(decl.params.map(({ name }) => [name, locals[name]]));
      // A message value names its declaration and values; the words are chosen where it is shown.
      if (decl.kind === 'message') return { message: id, values: decl.params.map(({ name }) => locals[name]) };
      if (decl.kind !== 'fn' && decl.kind !== 'asset') return statements(decl.body, locals, emit)?.value;
      // Every host has room for 64 calls inside one another; a loop is the way to go through something longer.
      if (++depth > 64) fault('RG303', `Calls are nested more than 64 deep in ${decl.name}.`, decl.loc);
      try {
        return statements(decl.body, locals, emit)?.value;
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        fault('RG303', `Calls and expressions are nested too deep in ${decl.name}.`, decl.loc);
      } finally {
        depth--;
      }
    }

    function value(id) {
      if (cache.has(id)) return cache.get(id);
      const decl = plans.get(id);
      let result;
      if (decl.kind === 'rule' || decl.kind === 'on') result = id;
      else if (decl.kind === 'input' && decl.prepared !== undefined) result = decl.prepared;
      else if (decl.kind === 'input' && decl.preparedMesh !== undefined) result = host.readMesh(decl.preparedMesh);
      else if (decl.kind === 'sound' && host.readSound) result = host.readSound(id);
      else if (decl.kind === 'video') result = statements(decl.body, empty()).value;
      else if (decl.grid) {
        const { spatial, width, height, tickRate, saveVersion, saveMigrations, initial, step, draw, instructions, hud, music } = decl.grid;
        const guide = instructions ? expr(instructions, empty()) : '';
        const presentation = decl.grid.presentation && expr(decl.grid.presentation, empty());
        if (presentation?.cover && !spatial) fault('RG302', 'A 3D title cover needs a 3D game.', decl.grid.presentation.loc);
        result = {
          kind: spatial ? 'stage' : 'grid', name: decl.name, step, draw, ...(hud && { hud }), ...(music && { music }),
          ...(presentation && { presentation }), ...(decl.grid.result && { result: decl.grid.result }),
          ...(spatial ? {} : { width: expr(width, empty()), height: expr(height, empty()) }),
          tickRate: tickRate ? expr(tickRate, empty()) : spatial ? 60 : 10, initial: expr(initial, empty()),
          saveVersion: saveVersion ? expr(saveVersion, empty()) : undefined,
          ...(saveMigrations?.length ? { saveMigrations } : {}),
          instructions: typeof guide === 'string' ? guide : wording(guide),
          ...(typeof guide !== 'string' && { instructionsMessage: guide }),
        };
      }
      else result = expr(decl.value, empty());
      // A sound carries its declaration so a music layer can name it in a take.
      if (decl.kind === 'sound') result = { ...result, id };
      cache.set(id, result);
      return result;
    }

    // A self-append can keep its own private array until the local is
    // read. A read might store a snapshot in a record, loop or closure,
    // so the next append copies again. Evaluate the item first. It can
    // itself read the old list. Never mark a caller's array as private.
    // Only values of bounded size can shed the list growth charge.
    // Meshes, records, nested lists and unconstrained generic payloads
    // can retain whole geometry graphs. Keep their existing work limit.
    const smallLists = /^List<(?:Int|Float|Bool|Length|Angle|Time|Fps|Pixels|Point2|Point3|Section|PoseKey|ShapeKey|ViewKey|FocusKey|PanelKey|AudioKey)>$/;
    let privateLists;
    function append(items, item, loc, local = false) {
      if (items.length >= 4096) fault('RG302', 'Appending is limited to 4096 list elements.', loc);
      if (!local || !privateLists?.has(items)) {
        charge(items.length, loc);
        if (!local) return [...items, item];
        items = items.slice();
        (privateLists ??= new WeakSet()).add(items);
      }
      items.push(item);
      return items;
    }
    function statements(body, locals, emit) {
      for (const node of body) {
        let returned;
        switch (node.kind) {
          case 'let':
          case 'var': locals[node.name] = expr(node.value, locals); break;
          case 'assign': {
            let owner = locals;
            while (!Object.hasOwn(owner, node.name)) owner = Object.getPrototypeOf(owner);
            const update = node.value;
            if (update.kind === 'method' && update.name === 'append' && update.target.kind === 'name' &&
                !update.target.binding && update.target.name === node.name && smallLists.test(update.target.type)) {
              charge(2, update.loc); // method and receiver
              owner[node.name] = append(owner[node.name], args(update, locals)[0], update.loc, true);
            } else owner[node.name] = expr(update, locals);
            break;
          }
          case 'return':
          case 'sequence': return { value: expr(node.value, locals) };
          case 'emit': emit(node.binding, args(node, locals)); break;
          case 'sound-cue': emit(node.binding, args(node, locals), node.name, node.loc); break;
          case 'if': {
            const branch = expr(node.condition, locals) ? node.then : node.otherwise;
            returned = statements(branch, child(locals), emit);
            break;
          }
          case 'for': {
            const iterable = expr(node.iterable, locals);
            const items = node.iterable.type.startsWith('Events<') ? iterable.entries : iterable;
            for (const item of items) {
              charge(1, node.loc);
              returned = statements(node.body, Object.assign(child(locals), { [node.name]: item }), emit);
              if (returned) break;
            }
            break;
          }
          case 'while':
            while (expr(node.condition, locals)) {
              returned = statements(node.body, child(locals), emit);
              if (returned) break;
            }
            break;
          case 'match': {
            const value = expr(node.value, locals);
            const arm = node.arms.find(({ name }) => name === value.variant);
            const bindings = child(locals);
            arm.bindings.forEach((name, index) => {
              if (name !== '_') bindings[name] = value.values[index];
            });
            returned = statements(arm.body, bindings, emit);
            break;
          }
        }
        if (returned) return returned;
      }
    }

    const faces = mesh => {
      let count = 0;
      for (const part of mesh) count += part?.polygons?.length ?? 6;
      return count;
    };

    function charge(cost, loc) {
      if ((budget -= cost) < 0) {
        // List growth and argument evaluation can cross the limit just
        // after a large mesh build. Preserve the cost of that work.
        const notes = meshUnits ? [
          `Mesh operations used ${meshUnits.toLocaleString('en-US')} units, one per 8 faces created or processed. Reduce mesh detail or split a heavy build across exports.`,
        ] : [];
        fault('RG303', 'Evaluation budget exhausted.', loc, notes);
      }
    }

    function meshCharge(mesh, loc) {
      const count = faces(mesh);
      meshUnits += count >> 3;
      if ((budget -= count >> 3) < 0) {
        fault('RG303', 'Evaluation budget exhausted.', loc, [
          `This mesh has ${count.toLocaleString('en-US')} faces. Mesh work is paid for from the same budget, one unit for every 8 faces made or worked on. Split a heavy build across exports.`,
        ]);
      }
    }

    // A tilemap is a small immutable grid of one-character symbols with a legend.
    function tilemap(rows, kinds, loc) {
      const bad = message => fault('RG302', message, loc);
      if (rows.length < 1 || rows.length > 128) bad('A tilemap has from 1 to 128 rows.');
      const width = [...rows[0]].length;
      if (width < 1 || width > 128) bad('A tilemap row has from 1 to 128 cells.');
      if (kinds.length < 1 || kinds.length > 64) bad('A tilemap legend has from 1 to 64 kinds.');
      const legend = new Set();
      for (const kind of kinds) {
        if (legend.has(kind.symbol)) bad(`The tilemap legend names "${kind.symbol}" twice.`);
        legend.add(kind.symbol);
      }
      rows.forEach((row, y) => {
        const cells = [...row];
        if (cells.length !== width) bad(`Tilemap row ${y + 1} has ${cells.length} cells; the first row has ${width}.`);
        const x = cells.findIndex(cell => !legend.has(cell));
        if (x >= 0) bad(`Tilemap row ${y + 1}, cell ${x + 1} uses "${cells[x]}", which is not in the legend.`);
      });
      return { width, height: rows.length, rows: [...rows], kinds };
    }

    function tileKind(symbol, color, solid, loc) {
      if ([...symbol].length !== 1 || /\s/.test(symbol) && symbol !== ' ') fault('RG302', 'A tile kind is named by one character.', loc);
      if (color !== '' && !/^#[\da-f]{6}$/i.test(color)) fault('RG302', 'Use a six-digit tile color such as "#caff69", or "" for a tile that is not drawn.', loc);
      return { symbol, color: color.toLowerCase(), solid };
    }

    // Seeded layouts. Each draws its numbers from random(seed, n) in a fixed order, so a seed always gives the same rows.
    function generateRows(kind, width, height, seed, option, wall, open, loc) {
      const bad = message => fault('RG302', message, loc);
      if (![width, height].every(size => Number.isInteger(size) && size >= 5 && size <= 127)) bad('A generated layout is from 5 to 127 cells on each side.');
      if ([...wall].length !== 1 || [...open].length !== 1 || wall === open) bad('A generated layout needs two different one-character symbols.');
      if (!Number.isInteger(seed)) bad('A layout seed is a whole number.');
      charge(width * height * 8, loc);
      let draws = 0;
      const next = () => random(seed, draws++);
      const pick = count => Math.min(count - 1, Math.floor(next() * count));
      const grid = Array.from({ length: height }, () => new Array(width).fill(false));
      if (kind === 'maze') {
        // Depth-first carving on the odd cells gives one route between any two open cells.
        if (width % 2 === 0 || height % 2 === 0) bad('A maze has an odd width and height, so every passage has a wall on both sides.');
        const stack = [[1, 1]];
        grid[1][1] = true;
        while (stack.length) {
          const [x, y] = stack.at(-1);
          const ways = [[0, -2], [2, 0], [0, 2], [-2, 0]].filter(([dx, dy]) =>
            x + dx > 0 && y + dy > 0 && x + dx < width - 1 && y + dy < height - 1 && !grid[y + dy][x + dx]);
          if (!ways.length) { stack.pop(); continue; }
          const [dx, dy] = ways[pick(ways.length)];
          grid[y + dy / 2][x + dx / 2] = grid[y + dy][x + dx] = true;
          stack.push([x + dx, y + dy]);
        }
      } else if (kind === 'rooms') {
        if (!Number.isInteger(option) || option < 1 || option > 32) bad('A room layout has from 1 to 32 rooms.');
        const placed = [];
        for (let attempt = 0; attempt < option * 40 && placed.length < option; attempt++) {
          const w = 3 + pick(Math.max(1, Math.min(6, width - 4)));
          const h = 3 + pick(Math.max(1, Math.min(4, height - 4)));
          if (w > width - 2 || h > height - 2) continue;
          const x = 1 + pick(width - 1 - w);
          const y = 1 + pick(height - 1 - h);
          if (placed.some(room => x <= room.x + room.w && room.x <= x + w && y <= room.y + room.h && room.y <= y + h)) continue;
          placed.push({ x, y, w, h });
        }
        if (!placed.length) placed.push({ x: 1, y: 1, w: 3, h: 3 });
        for (const { x, y, w, h } of placed) for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) grid[j][i] = true;
        // Each room joins the one placed before it by a corridor with a single corner.
        for (let index = 1; index < placed.length; index++) {
          const center = room => [room.x + (room.w >> 1), room.y + (room.h >> 1)];
          const [ax, ay] = center(placed[index - 1]);
          const [bx, by] = center(placed[index]);
          const first = next() < 0.5;
          for (let i = Math.min(ax, bx); i <= Math.max(ax, bx); i++) grid[first ? ay : by][i] = true;
          for (let j = Math.min(ay, by); j <= Math.max(ay, by); j++) grid[j][first ? bx : ax] = true;
        }
      } else {
        if (!(option >= 0.2 && option <= 0.6)) bad('A cave fills from 0.2 to 0.6 of its cells with rock before smoothing.');
        for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) grid[y][x] = next() >= option;
        const rock = (x, y) => x < 0 || y < 0 || x >= width || y >= height || !grid[y][x];
        for (let pass = 0; pass < 4; pass++) {
          const before = grid.map(row => [...row]);
          const was = (x, y) => x < 0 || y < 0 || x >= width || y >= height || !before[y][x];
          for (let y = 1; y < height - 1; y++) {
            for (let x = 1; x < width - 1; x++) {
              let around = 0;
              for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && was(x + dx, y + dy)) around++;
              grid[y][x] = around < 5;
            }
          }
        }
        // Only the largest connected cavern stays open, so every open cell can be walked to.
        const region = new Int32Array(width * height).fill(-1);
        const sizes = [];
        for (let start = 0; start < region.length; start++) {
          if (rock(start % width, Math.floor(start / width)) || region[start] >= 0) continue;
          const queue = [start];
          region[start] = sizes.length;
          for (let head = 0; head < queue.length; head++) {
            const x = queue[head] % width;
            const y = (queue[head] - x) / width;
            for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
              const cell = (y + dy) * width + x + dx;
              if (rock(x + dx, y + dy) || region[cell] >= 0) continue;
              region[cell] = sizes.length;
              queue.push(cell);
            }
          }
          sizes.push(queue.length);
        }
        const keep = sizes.indexOf(Math.max(...sizes));
        if (keep < 0) grid[height >> 1][width >> 1] = true;
        else region.forEach((id, cell) => { if (id !== keep) grid[Math.floor(cell / width)][cell % width] = false; });
      }
      return grid.map(row => row.map(cell => cell ? open : wall).join(''));
    }

    // An entity store is an immutable list of rows in ascending id order. Each row holds at most one part per record
    // type, kept in record-id order, so equal stores are equal values in takes, replays and saves. Ids are never reused.
    function entitiesMethod(node, store, values) {
      const { name, kinds = [], loc } = node;
      const [a, b] = values;
      const { rows } = store;
      const locate = id => {
        let [low, high] = [0, rows.length - 1];
        while (low <= high) {
          const middle = (low + high) >> 1;
          if (rows[middle].id === id) return middle;
          if (rows[middle].id < id) low = middle + 1; else high = middle - 1;
        }
        return -1;
      };
      const part = (row, kind) => row.parts.find(item => item.variant === kind);
      const row = id => rows[locate(id)] ?? fault('RG302', `Entity ${id} is not in this store. Check with alive() or find<…>().`, loc);
      const sorted = parts => {
        const list = [...parts].sort((left, right) => left.variant < right.variant ? -1 : left.variant > right.variant ? 1 : 0);
        const twice = list.find((item, index) => index && list[index - 1].variant === item.variant);
        if (twice) fault('RG302', `An entity holds one ${twice.variant.split('#').pop()}; spawn was given two.`, loc);
        if (list.length > 32) fault('RG302', 'An entity holds up to 32 parts.', loc);
        return list;
      };
      const replace = (index, next) => ({ next: store.next, rows: rows.map((old, at) => at === index ? next : old) });
      const label = kind => kind.split('#').pop();
      charge(1 + (['with', 'only', 'first', 'set', 'remove', 'despawn'].includes(name) ? rows.length >> 2 : 0), loc);
      switch (name) {
        case 'spawn':
          if (rows.length >= 4096) fault('RG302', 'A store holds up to 4,096 entities.', loc);
          return { next: store.next + 1, rows: [...rows, { id: store.next, parts: sorted(a) }] };
        case 'newest':
          if (store.next === 1) fault('RG302', 'Nothing has been spawned in this store.', loc);
          return store.next - 1;
        case 'count': return rows.length;
        case 'alive': return locate(a) >= 0;
        case 'with': return rows.filter(item => kinds.every(kind => part(item, kind))).map(item => item.id);
        case 'without':
          charge(a.length, loc);
          return a.filter(id => { const found = rows[locate(id)]; return found && !kinds.some(kind => part(found, kind)); });
        case 'first': {
          const found = rows.find(item => part(item, kinds[0]));
          return found ? { variant: 'Some', values: [found.id] } : { variant: 'None', values: [] };
        }
        case 'only': {
          const found = rows.filter(item => part(item, kinds[0]));
          if (found.length !== 1) fault('RG302', `only<${label(kinds[0])}>() needs exactly one entity with it; the store has ${found.length}.`, loc);
          return found[0].id;
        }
        case 'has': return Boolean(part(row(a), kinds[0]));
        case 'get': {
          const found = part(row(a), kinds[0]);
          if (!found) fault('RG302', `Entity ${a} has no ${label(kinds[0])}. Query with<${label(kinds[0])}>() or use find.`, loc);
          return found.values[0];
        }
        case 'find': {
          const found = rows[locate(a)] && part(rows[locate(a)], kinds[0]);
          return found ? { variant: 'Some', values: [found.values[0]] } : { variant: 'None', values: [] };
        }
        case 'set': {
          const old = row(a);
          return replace(locate(a), { id: a, parts: sorted([...old.parts.filter(item => item.variant !== b.variant), b]) });
        }
        case 'remove': {
          const old = row(a);
          return replace(locate(a), { id: a, parts: old.parts.filter(item => item.variant !== kinds[0]) });
        }
        case 'despawn': {
          const index = locate(a);
          return index < 0 ? store : { next: store.next, rows: rows.filter((_, at) => at !== index) };
        }
      }
    }

    function tilemapMethod(name, map, values, loc) {
      const [a, b, c, d, e] = values;
      const within = (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < map.width && y < map.height;
      const cells = map.rows.map(row => [...row]);
      const kinds = new Map(map.kinds.map(kind => [kind.symbol, kind]));
      const solid = (x, y) => !within(x, y) || kinds.get(cells[y][x]).solid;
      charge(map.width * map.height, loc);
      // Every open cell that can be walked to, nearest first; ties follow the up, right, down, left order.
      const flood = (fromX, fromY) => {
        const steps = new Int32Array(map.width * map.height).fill(-1);
        if (solid(fromX, fromY)) return { steps, order: [] };
        const order = [fromY * map.width + fromX];
        steps[order[0]] = 0;
        for (let head = 0; head < order.length; head++) {
          const x = order[head] % map.width;
          const y = (order[head] - x) / map.width;
          for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
            const cell = (y + dy) * map.width + x + dx;
            if (solid(x + dx, y + dy) || steps[cell] >= 0) continue;
            steps[cell] = steps[order[head]] + 1;
            order.push(cell);
          }
        }
        return { steps, order };
      };
      switch (name) {
        case 'reach': return flood(a, b).order.map(cell => ({ x: cell % map.width, y: Math.floor(cell / map.width) }));
        case 'distance': return within(c, d) ? flood(a, b).steps[d * map.width + c] : -1;
        case 'connects': {
          // A solid target, such as a door, counts when an open cell beside it can be walked to.
          const from = [];
          const to = [];
          cells.forEach((row, y) => row.forEach((cell, x) => { if (cell === a) from.push([x, y]); if (cell === b) to.push([x, y]); }));
          if (!from.length || !to.length) return false;
          const { steps } = flood(...from[0]);
          const walked = (x, y) => within(x, y) && steps[y * map.width + x] >= 0;
          return to.every(([x, y]) => walked(x, y) || (solid(x, y) && [[0, -1], [1, 0], [0, 1], [-1, 0]].some(([dx, dy]) => walked(x + dx, y + dy))));
        }
        case 'stamp': {
          // A space in the module leaves the cell under it as it was.
          const [x, y, rows] = [a, b, c];
          rows.forEach((row, j) => [...row].forEach((symbol, i) => {
            if (symbol === ' ') return;
            if (!within(x + i, y + j)) fault('RG302', `The stamped rows reach cell ${x + i}, ${y + j}, outside the ${map.width} by ${map.height} tilemap.`, loc);
            if (!kinds.has(symbol)) fault('RG302', `"${symbol}" is not in the tilemap legend.`, loc);
            cells[y + j][x + i] = symbol;
          }));
          return { ...map, rows: cells.map(row => row.join('')) };
        }
        case 'scatter': {
          const [symbol, count, seed, on] = [a, b, c, d];
          if (!kinds.has(symbol)) fault('RG302', `"${symbol}" is not in the tilemap legend.`, loc);
          if (!Number.isInteger(count) || count < 0 || count > map.width * map.height) fault('RG302', 'scatter() places from 0 up to one symbol per cell.', loc);
          const free = [];
          cells.forEach((row, y) => row.forEach((cell, x) => { if (cell === on) free.push([x, y]); }));
          // Fewer free cells than asked for places one on each; count() tells the caller how many landed.
          for (let placed = 0; placed < count && free.length; placed++) {
            const [[x, y]] = free.splice(Math.min(free.length - 1, Math.floor(random(seed, placed) * free.length)), 1);
            cells[y][x] = symbol;
          }
          return { ...map, rows: cells.map(row => row.join('')) };
        }
        case 'at': return within(a, b) ? cells[b][a] : '';
        case 'solid': return solid(a, b);
        case 'find': {
          const found = [];
          cells.forEach((row, y) => row.forEach((cell, x) => { if (cell === a) found.push({ x, y }); }));
          return found;
        }
        case 'count': return cells.reduce((sum, row) => sum + row.filter(cell => cell === a).length, 0);
        case 'withTile': {
          if (!within(a, b)) fault('RG302', `Cell ${a}, ${b} is outside the ${map.width} by ${map.height} tilemap.`, loc);
          if (!kinds.has(c)) fault('RG302', `"${c}" is not in the tilemap legend.`, loc);
          cells[b][a] = c;
          return { ...map, rows: cells.map(row => row.join('')) };
        }
        case 'tiles': {
          if (map.width > 64 || map.height > 64) fault('RG302', 'A grid game draws tilemaps of up to 64 by 64 cells.', loc);
          const tiles = [];
          cells.forEach((row, y) => row.forEach((cell, x) => {
            const { color } = kinds.get(cell);
            if (color) tiles.push({ x: x + a, y: y + b, color });
          }));
          return tiles;
        }
        case 'path': {
          // Breadth-first over open cells, trying up, right, down, left, so the answer is always the same.
          const [fromX, fromY, toX, toY] = [a, b, c, d];
          if (solid(fromX, fromY) || solid(toX, toY)) return [];
          const from = new Int32Array(map.width * map.height).fill(-1);
          const start = fromY * map.width + fromX;
          const goal = toY * map.width + toX;
          from[start] = start;
          const queue = [start];
          for (let head = 0; head < queue.length && from[goal] < 0; head++) {
            const x = queue[head] % map.width;
            const y = (queue[head] - x) / map.width;
            for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
              const next = (y + dy) * map.width + x + dx;
              if (solid(x + dx, y + dy) || from[next] >= 0) continue;
              from[next] = queue[head];
              queue.push(next);
            }
          }
          if (from[goal] < 0) return [];
          const route = [];
          for (let cell = goal; cell !== start; cell = from[cell]) route.push({ x: cell % map.width, y: Math.floor(cell / map.width) });
          return route.reverse();
        }
        case 'colliders': {
          // One box per horizontal run of solid cells. Cell 0, 0 has its corner at the origin; rows run along +Z.
          const [id, size, height, layer] = [a, b, c, d];
          if (!(size > 0 && height > 0)) fault('RG302', 'Tilemap colliders need a positive cell size and height.', loc);
          const boxes = [];
          cells.forEach((row, y) => {
            for (let x = 0; x < map.width; x++) {
              if (!kinds.get(row[x]).solid) continue;
              let end = x;
              while (end + 1 < map.width && kinds.get(row[end + 1]).solid) end++;
              const run = end - x + 1;
              boxes.push(collision.box(`${id}_${x}_${y}`, { x: (x + run / 2) * size, y: height / 2, z: (y + 0.5) * size },
                { x: run * size / 2, y: height / 2, z: size / 2 }, layer, false, loc));
              x = end;
            }
          });
          if (boxes.length > 512) fault('RG302', `This tilemap needs ${boxes.length} collider boxes; a collision world holds 512.`, loc);
          return boxes;
        }
      }
    }

    // One moving disturbance follows every segment, including easing and pauses.
    // Consecutive independent wakes would release the water and press it again at every key.
    function pathWake(path, smooth, height, length, loc) {
      if (path.length < 2 || path.some(([time, x, z], i) => ![time, x, z].every(Number.isFinite) || i && time <= path[i - 1][0])) {
        fault('RG302', 'wakeOf() needs at least two positions at distinct, increasing times.', loc);
      }
      const [start, x, z] = path[0], [end, toX, toZ] = path.at(-1);
      const wake = builtin('wake', [{ x, z }, { x: toX, z: toZ }, start, end - start, height, length], loc);
      if (path.length === 2 && !smooth) return wake;
      return { ...wake, path, ...(smooth && { smooth: true }) };
    }

    function heightField(width, depth, height, columns, rows, loc, makeImage) {
      if (![columns, rows].every(size => Number.isInteger(size) && size >= 2 && size <= 512)) {
        fault('RG302', 'A height field needs 2 to 512 vertices on each axis.', loc);
      }
      if (![width, depth, Math.abs(height)].every(size => size >= 0.001 && size <= 1000)) {
        fault('RG302', 'Height field width, depth and vertical range must be 0.001m to 1000m. Only the vertical range may be negative.', loc);
      }
      return { image: makeImage(), width, depth, height, columns, rows };
    }

    function builtin(name, values, loc) {
      const [a, b, c, d, e, f, g, h] = values;
      if (values.some(value => value?.rgbe !== undefined)) fault('RG435', 'A sky file holds light for withSkyImage(); it cannot be painted on a mesh.', loc);
      switch (name) {
        case 'box': return part('box', [a, b, c]);
        case 'roundedBox': {
          const size = [a, b, c];
          const box = part('box', size);
          if (!(d >= 0 && d <= Math.min(...size) / 2)) fault('RG302', 'The corner radius must be from zero to half the smallest side.', loc);
          if (!(e >= 1 && e <= 8)) fault('RG302', 'Use 1–8 steps for each half of a rounded corner.', loc);
          if (!d) return box;
          charge(12 * (e * 2 + 1) ** 2 >> 3, loc);
          const { polygons, normals, uvs } = roundedBoxGeometry(size, d, e);
          return [solid(polygons, { color: defaultColor, uvs, normals, wrapped: true })];
        }
        case 'wheel':
          if (c < 6 || c > 64) fault('RG302', 'Wheel sides must be between 6 and 64.');
          return part('wheel', [b, a * 2, a * 2], c);
        case 'merge': {
          const size = a.reduce((sum, mesh) => sum + mesh.length, 0);
          if (!size || size > 512) fault('RG302', 'A merged mesh must have 1–512 parts.');
          const owners = new Map();
          for (const [index, mesh] of a.entries()) {
            for (const { key } of mesh) {
              if (!key) continue;
              const owner = owners.get(key);
              if (owner !== undefined && owner !== index) fault('RG430', `Repeated mesh part key ${key}.`, loc,
                ['Give repeated instances distinct prefixes with .namespaceParts().']);
              owners.set(key, index);
            }
          }
          const parts = a.flat();
          const skins = new Set(new Set(parts.map(part => part.skin)).size > 1 ? parts.map(part => JSON.stringify(part.skin)) : []);
          if (skins.size > 1) fault('RG302', 'A merged mesh must share one skin: merge the pieces first, then call skinned() once.', loc);
          return mergeShapes(parts, loc);
        }
        case 'range':
          if (a < 0 || a > 4096) fault('RG302', 'range() accepts 0–4096 elements.');
          return Array.from({ length: a }, (_, index) => index);
        case 'seeded': return random(a, b);
        case 'point2':
          if ([a, b].some(value => !Number.isFinite(value) || Math.abs(value) > 10_000)) {
            fault('RG308', 'Point coordinates must be finite and inside ±10,000m.', loc);
          }
          return { x: a, y: b };
        case 'section':
          if (![a, d, e].every(value => Number.isFinite(value) && Math.abs(value) <= 10_000) ||
              ![b, c].every(value => value >= 0.001 && value <= 1000)) {
            fault('RG302', 'A section needs a center within 10000m and width and height from 0.001m to 1000m.', loc);
          }
          if (!(f >= 1 && f <= 8)) fault('RG302', 'A section exponent must be from 1 to 8.', loc);
          return { z: a, width: b, height: c, x: d, y: e, exponent: f };
        case 'curve3d':
          charge(a.length * 8, loc);
          return curveTools.build(a, b, loc);
        case 'loft': {
          if (a.length < 2 || a.length > 128 || a.some((section, i) => i && section.z - a[i - 1].z < 0.001 - 1e-10)) {
            fault('RG302', 'loft() needs 2 to 128 sections in increasing Z order, at least 0.001m apart.', loc);
          }
          if (b < 4 || b > 64 || c < 1 || c > 16) fault('RG302', 'loft() needs 4 to 64 sides and 1 to 16 steps per span.', loc);
          const faces = 2 * b * ((a.length - 1) * c + 1);
          if (faces > 4096) fault('RG302', `This loft has ${faces} triangles. Reduce sides or steps to fit 4,096.`, loc);
          charge(faces >> 3, loc);
          const { polygons, uvs } = loftGeometry(a, b, c);
          return [solid(polygons, { color: defaultColor, uvs, wrapped: true })];
        }
        case 'extrude': {
          if (!Number.isFinite(b) || b < 0.001 || b > 1000) fault('RG302', 'Extrusion depth must be between 0.001m and 1000m.');
          const { points, turn } = outline(a, 'extrude()');
          const at = (index, z) => [...points[index], z];
          const caps = triangulate(points, turn);
          const polygons = [
            ...caps.map(triangle => triangle.map(index => at(index, b / 2))),
            ...caps.map(triangle => triangle.toReversed().map(index => at(index, -b / 2))),
            ...points.map((_, index) => {
              const next = (index + 1) % points.length;
              return [at(index, -b / 2), at(next, -b / 2), at(next, b / 2), at(index, b / 2)];
            }),
          ];
          return [solid(polygons, { color: defaultColor })];
        }
        // Round solids are profiles spun about the Y axis, centered on the origin like box().
        case 'sphere': case 'cylinder': case 'cone': case 'torus': {
          const sides = name === 'sphere' ? b : c;
          if (!(a > 0) || (name !== 'sphere' && !(b > 0))) fault('RG302', `${name}() sizes must be above zero.`);
          if (sides < 6 || sides > 512) fault('RG302', `${name}() sides must be between 6 and 512.`, loc);
          // Spend the face budget separately on the silhouette and the cross-section.
          // Old calls through 64 sides keep their exact profile, winding and UVs.
          const bands = (requested, min, max) => {
            if (requested === 0 || requested === undefined) return Math.min(Math.floor(4096 / sides), Math.max(min, sides >> 1));
            if (requested < min || requested > max) fault('RG302', `${name}() bands must be between ${min} and ${max}, or 0 for automatic.`, loc);
            if (sides * requested > 4096) fault('RG302', `${name}() needs sides × bands to fit 4,096 faces.`, loc);
            return requested;
          };
          const arc = (count, from, sweep, radius, x) => Array.from({ length: count + 1 }, (_, index) => {
            const angle = from + sweep * index / count;
            return { x: Math.max(0, x + radius * Math.cos(angle)), y: radius * Math.sin(angle) };
          });
          let profile;
          if (name === 'sphere') {
            profile = arc(bands(c, 3, 255), -Math.PI / 2, Math.PI, a, 0);
            profile[0].x = 0;
            profile.at(-1).x = 0;
          } else if (name === 'cylinder') profile = [{ x: 0, y: -b / 2 }, { x: a, y: -b / 2 }, { x: a, y: b / 2 }, { x: 0, y: b / 2 }];
          else if (name === 'cone') profile = [{ x: 0, y: -b / 2 }, { x: a, y: -b / 2 }, { x: 0, y: b / 2 }];
          else {
            if (b >= a) fault('RG302', 'torus() tube must be thinner than its radius.');
            profile = arc(bands(d, 6, 256), 0, 2 * Math.PI, b, a).slice(0, -1);
          }
          return builtin('revolve', [profile, sides], loc);
        }
        case 'revolve': {
          if (b < 3 || b > 512) fault('RG302', 'revolve() sides must be between 3 and 512.', loc);
          if (a.some(point => point.x < 0)) fault('RG302', 'revolve() profile must stay at or right of the Y axis (x ≥ 0).');
          const { points } = outline(a, 'revolve()');
          const around = ([radius, height], step) => {
            const angle = step % b * 2 * Math.PI / b;
            return [radius * Math.cos(angle), height, radius * Math.sin(angle)];
          };
          const polygons = [];
          // An image wraps once around the axis, reading left to right from outside, and runs along the profile by
          // distance. The profile is taken counter-clockwise, so one drawn from the bottom up puts the image upright.
          const uvs = [];
          const spans = points.map((from, index) => {
            const to = points[(index + 1) % points.length];
            return from[0] < 1e-9 && to[0] < 1e-9 ? 0 : Math.hypot(to[0] - from[0], to[1] - from[1]);
          });
          const faces = spans.filter(Boolean).length * b;
          if (faces > 4096) fault('RG302', `This revolution has ${faces} faces. Reduce sides or profile edges to fit 4,096.`, loc);
          const total = spans.reduce((sum, span) => sum + span, 0);
          let along = 0;
          for (const [index, from] of points.entries()) {
            const to = points[(index + 1) % points.length];
            const [v0, v1] = [1 - along / total, 1 - (along + spans[index]) / total];
            along += spans[index];
            if (from[0] < 1e-9 && to[0] < 1e-9) continue;
            for (let step = 0; step < b; step++) {
              const ring = [around(from, step), around(to, step), around(to, step + 1), around(from, step + 1)];
              const [u0, u1] = [1 - step / b, 1 - (step + 1) / b];
              const middle = (u0 + u1) / 2;
              if (from[0] < 1e-9) {
                polygons.push(ring.slice(1));
                uvs.push([[u0, v1], [u1, v1], [middle, v0]]);
              } else if (to[0] < 1e-9) {
                polygons.push([ring[0], ring[1], ring[3]]);
                uvs.push([[u0, v0], [middle, v1], [u1, v0]]);
              } else {
                polygons.push(ring);
                uvs.push([[u0, v0], [u0, v1], [u1, v1], [u1, v0]]);
              }
            }
          }
          // `wrapped` marks a layout made here, which an export leaves out until an image uses it.
          return [solid(polygons, { color: defaultColor, uvs, wrapped: true })];
        }
        case 'abs': return Math.abs(a);
        case 'min': return Math.min(a, b);
        case 'max': return Math.max(a, b);
        case 'clamp':
          if (b > c) fault('RG302', 'clamp() needs low at or below high.');
          return Math.min(Math.max(a, b), c);
        case 'sqrt':
          if (a < 0) fault('RG302', 'sqrt() needs a value of zero or more.');
          return Math.sqrt(a);
        // Halves round away from zero, so round(-2.5) mirrors round(2.5).
        case 'round': return Math.sign(a) * Math.round(Math.abs(a)) + 0;
        case 'roundDown': return Math.floor(a);
        case 'roundUp': return Math.ceil(a) + 0;
        case 'sin': return Math.sin(a * Math.PI / 180);
        case 'cos': return Math.cos(a * Math.PI / 180);
        case 'asin':
        case 'acos':
          if (!(a >= -1 && a <= 1)) fault('RG302', name + '() needs a number between -1 and 1.', loc);
          return (name === 'asin' ? Math.asin(a) : Math.acos(a)) / radians;
        case 'atan2': return a || b ? Math.atan2(a, b) / radians + 0 : 0;
        case 'angleDelta': return signedAngle(signedAngle(b) - signedAngle(a));
        case 'lerp': return a + (b - a) * c;
        case 'smoothstep': { const t = Math.min(Math.max(a, 0), 1); return t * t * (3 - 2 * t); }
        case 'easeIn': { const t = Math.min(Math.max(a, 0), 1); return t * t * t; }
        case 'easeOut': { const t = 1 - Math.min(Math.max(a, 0), 1); return 1 - t * t * t; }
        case 'track': return track(a, b, c, d);
        case 'rally':
          if ([a, f, g].some(mesh => mesh && meshFields(mesh))) fault('RG302', 'A live surface needs a lit stage game. Use bakeSurface() for rally textures.', loc);
          if (!['top', 'chase'].includes(d)) fault('RG302', 'Rally view must be "top" or "chase".');
          if (e < 15 || e > 240) fault('RG302', 'Rally tick rate must be between 15 and 240 Hz.');
          return { mesh: a, course: b, trigger: c, view: d, tickRate: e, gameMesh: f, arch: g };
        case 'takeFile':
          if (!host.readTake) fault('RG304', 'Take I/O is only available from the project host.');
          return host.readTake(a, loc);
        case 'mediaFile':
          if (!host.readMedia) fault('RG304', 'Media I/O is only available from the project host.');
          return host.readMedia(a, loc);
        case 'lightsFile':
          if (!host.readLights) fault('RG304', 'This lighting rig was not materialized for the target.', loc);
          return host.readLights(a, b, loc);
        case 'viewFile': {
          if (!host.readView) fault('RG304', 'This camera was not materialized for the target.', loc);
          const { mode, eye, target, size, roll } = host.readView(a, b, loc);
          const point = ([x, y, z]) => ({ x, y, z });
          return rolledView(view3d(mode, point(eye), point(target), size, loc), roll ?? 0, loc);
        }
        case 'textMesh': {
          if (!a.trim() || [...a].length > 96 || /[\u0000-\u001f\u007f]/.test(a)) fault('RG438', 'textMesh() needs one visible line of 1–96 characters.', loc);
          if (!(b >= 0.001 && b <= 1000 && c >= 0.001 && c <= 1000)) fault('RG302', 'Letter height and depth must be between 0.001m and 1000m.', loc);
          if (!(d >= 0 && d <= 2 * b)) fault('RG302', 'Tracking must be from zero to twice the letter height.', loc);
          if (!(e >= 1 && e <= 16)) fault('RG302', 'Use 1–16 steps per lettering curve.', loc);
          const key = '@text/' + JSON.stringify([a, b, c, d, e, f.map(font => font.key)]);
          const parts = host.lettering ? host.lettering(key, a, b, c, d, e, f, loc) : host.readMesh?.(key, loc);
          if (!parts) fault('RG304', 'This lettering was not materialized for the target.', loc);
          return parts.map(({ polygons }) => solid(polygons, { color: defaultColor }));
        }
        case 'meshFile':
          if (!host.readMesh) fault('RG304', 'This mesh was not materialized for the target.', loc);
          return host.readMesh(a, loc).map(({ polygons, ...part }) => solid(polygons, part));
        case 'occlusion': {
          if (!host.bakeTexture) fault('RG304', 'This texture was not materialized for the target.', loc);
          if (![64, 128, 256, 512].includes(b)) fault('RG302', 'An occlusion image is 64, 128, 256 or 512 pixels square.', loc);
          const parts = a.map(part => {
            const atlas = part.placements?.shadeMap;
            const secondary = atlas?.set === 1;
            const uvs = secondary ? part.uvs1 : part.uvs;
            if (!uvs || (!secondary && part.wrapped) || atlas && (atlas.wrap || atlas.shift.join() !== '0,0,0,1,1')) {
              fault('RG308', 'occlusion() needs a mesh laid out by unwrapShade() or unwrap().', loc,
                ['Call .unwrapShade() to keep the paint layout. Pass the mesh here and to .withShadeMap().']);
            }
            return { polygons: partPolygons(part), uvs };
          });
          const faces = parts.reduce((sum, { polygons }) => sum + polygons.reduce((count, polygon) => count + polygon.length - 2, 0), 0);
          if (faces > bakeFaceLimit) fault('RG302', `occlusion() takes meshes of up to ${bakeFaceLimit.toLocaleString('en-US')} triangles.`, loc);
          // The key names the geometry to a micrometre, so a page finds the image its build made without tracing it again.
          let [first, second] = [0x811c9dc5, 0x01000193];
          const text = JSON.stringify([b, parts], (_, value) => typeof value === 'number' ? Math.round(value * 1e6) : value);
          for (let at = 0; at < text.length; at++) {
            first = Math.imul(first ^ text.charCodeAt(at), 0x01000193);
            second = Math.imul(second + text.charCodeAt(at), 0x9e3779b1) ^ (second >>> 15);
          }
          const key = `baked/occlusion-${b}-${(first >>> 0).toString(16).padStart(8, '0')}${(second >>> 0).toString(16).padStart(8, '0')}`;
          const texture = host.bakeTexture(key, b, () => {
            const low = [Infinity, Infinity, Infinity];
            const high = [-Infinity, -Infinity, -Infinity];
            for (const { polygons } of parts) for (const polygon of polygons) for (const point of polygon) for (let axis = 0; axis < 3; axis++) {
              low[axis] = Math.min(low[axis], point[axis]);
              high[axis] = Math.max(high[axis], point[axis]);
            }
            return bakeOcclusion(parts, b, Math.hypot(...high.map((value, axis) => value - low[axis])));
          }, loc);
          if (!texture) fault('RG304', 'This texture was not materialized for the target.', loc);
          return texture;
        }
        case 'fieldValue': return fieldTools.constant(a, loc);
        case 'fieldInput': return fieldTools.input(a, loc);
        case 'colorField': return fieldTools.color(meshColor(a, loc));
        case 'rgbField': return [a, b, c];
        case 'noiseField': return fieldTools.noise(a, b, c, loc);
        case 'surface': return { color: a };
        case 'bakeSurface': {
          if (!host.bakeTexture) fault('RG304', 'This texture was not materialized for the target.', loc);
          const program = fieldTools.compile(a, loc, true);
          const time = typeof d === 'number' ? d : asNumber(d);
          const key = fieldTools.bakeKey(program, b, c, time, loc);
          const texture = host.bakeTexture(key, b, () => fieldTools.bake(program, b, c, time), loc);
          if (!texture) fault('RG304', 'This texture was not materialized for the target.', loc);
          return texture;
        }
        case 'checker': case 'stripes': case 'bricks': case 'noise': {
          if (!host.bakeTexture) fault('RG304', 'This texture was not materialized for the target.', loc);
          const [count, seed, first, second, layers, ridged] = name === 'noise' ? [b, c, d, e, f, g] : [b, 0, c, d, 1, false];
          if (![16, 32, 64, 128, 256, 512].includes(a)) fault('RG302', `A ${name} image is 16, 32, 64, 128, 256 or 512 pixels square.`, loc);
          if (!Number.isInteger(count) || count < 1 || count > a / 2 || a % count) {
            fault('RG302', `${name}() needs a count that divides its ${a} pixels evenly and leaves 2 pixels or more each.`, loc);
          }
          if (name === 'bricks' && count & 1) fault('RG302', 'bricks() needs an even number of rows, so the image repeats.', loc);
          if (!Number.isInteger(seed) || seed < 0 || seed > 0x7fffffff) fault('RG302', 'A noise seed is a whole number from 0 up.', loc);
          const colors = [first, second].map(hex => meshColor(hex, loc)).map(hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)));
          if (!Number.isInteger(layers) || layers < 1 || layers > 6 || count * 2 ** (layers - 1) > a / 2) {
            fault('RG302', `noise() takes 1 to 6 layers, and its finest layer (${count * 2 ** (layers - 1)} cells here) needs 2 pixels or more per cell.`, loc);
          }
          const key = `baked/${name}-${a}-${count}-${seed}-${meshColor(first, loc).slice(1)}-${meshColor(second, loc).slice(1)}${layers > 1 ? `-${layers}` : ''}${ridged ? '-ridged' : ''}`;
          const texture = host.bakeTexture(key, a, () => bakePattern(name, a, count, ...colors, seed, layers, ridged), loc);
          if (!texture) fault('RG304', 'This texture was not materialized for the target.', loc);
          return texture;
        }
        case 'relief': {
          if (!host.bakeTexture) fault('RG304', 'This texture was not materialized for the target.', loc);
          if (a.width !== a.height) fault('RG302', 'relief() needs a square image.', loc);
          if (!(Math.abs(b) > 0 && Math.abs(b) <= 64)) fault('RG302', 'A relief depth is from -64 to 64 texels and not 0.', loc);
          const texture = host.bakeTexture(`baked/relief-${Math.round(b * 1000)}-${a.id}`, a.width, () => {
            const text = atob(a.rgba);
            const source = new Uint8Array(text.length);
            for (let at = 0; at < text.length; at++) source[at] = text.charCodeAt(at);
            return bakeRelief(source, a.width, a.height, b);
          }, loc);
          if (!texture) fault('RG304', 'This texture was not materialized for the target.', loc);
          return texture;
        }
        case 'sunlit': {
          if (!host.bakeTexture) fault('RG304', 'This texture was not materialized for the target.', loc);
          if (a.width !== a.height) fault('RG302', 'sunlit() needs a square image.', loc);
          const length = Math.hypot(b.x, b.y, b.z);
          if (!(length > 1e-6) || !Number.isFinite(length) || b.y <= 0) fault('RG302', 'The sun of sunlit() stands above the land: a point with y above 0.', loc);
          if (![c, d].every(color => colorPattern.test(color))) fault('RG302', 'sunlit() needs six-digit hex colors for shade and light.', loc);
          if (!(e > 0 && e <= 4096)) fault('RG302', 'The height of sunlit() land is above 0 and at most 4096 texels.', loc);
          if (!(f >= 0 && f <= 1)) fault('RG302', 'sunlit() darkens low land by 0 to 1.', loc);
          const sun = [b.x, b.y, b.z].map(value => Math.round(value / length * 1e4) / 1e4);
          const texture = host.bakeTexture(`baked/sunlit-${sun.join('_')}-${c.slice(1)}-${d.slice(1)}-${Math.round(e * 1000)}-${Math.round(f * 1000)}-${a.id}`, a.width, () => {
            const text = atob(a.rgba);
            const source = new Uint8Array(text.length);
            for (let at = 0; at < text.length; at++) source[at] = text.charCodeAt(at);
            return bakeSunlit(source, a.width, a.height, e, sun, c, d, f);
          }, loc);
          if (!texture) fault('RG304', 'This texture was not materialized for the target.', loc);
          return texture;
        }
        case 'ripples': {
          if (!host.bakeTexture) fault('RG304', 'This texture was not materialized for the target.', loc);
          if (![128, 256, 512].includes(a)) fault('RG302', 'A ripples image is 128, 256 or 512 pixels square.', loc);
          if (!Number.isInteger(b) || b < 0 || b > 0x7fffffff) fault('RG302', 'A ripples seed is a whole number from 0 up.', loc);
          if (!(c > 0 && c <= 4)) fault('RG302', 'Ripples are from above 0 to 4 times as steep as usual.', loc);
          const texture = host.bakeTexture(`baked/ripples-${a}-${b}-${Math.round(c * 1000)}`, a, () => bakeRipples(a, b, c), loc);
          if (!texture) fault('RG304', 'This texture was not materialized for the target.', loc);
          return texture;
        }
        case 'textureFile':
          if (!host.readTexture) fault('RG304', 'This texture was not materialized for the target.', loc);
          return host.readTexture(a, loc);
        case 'daylight': {
          const length = Math.hypot(a.x, a.y, a.z);
          if (!(length > 1e-6) || !Number.isFinite(length)) fault('RG308', 'The sun needs a direction: a point away from the origin.', loc);
          if (!(b >= 1 && b <= 20)) fault('RG308', 'Sky turbidity must be from 1 to 20.', loc);
          if (!(c >= 0 && c <= 4)) fault('RG308', 'Sky rayleigh must be from 0 to 4.', loc);
          if (!(d >= 0 && d <= 0.1)) fault('RG308', 'Sky haze must be from 0 to 0.1.', loc);
          if (!(e >= 0 && e <= 1)) fault('RG308', 'Sky clouds must be from 0 to 1.', loc);
          if (!host.bakeTexture) fault('RG304', 'This texture was not materialized for the target.', loc);
          const sun = [a.x / length, a.y / length, a.z / length];
          const texture = host.bakeTexture(`baked/daylight-${[b, c, d, e, ...sun].map(value => Math.round(value * 1e4)).join('-')}`, 1024, () => bakeSky(1024, 512, sun, b, c, d, e), loc, 512);
          if (!texture) fault('RG304', 'This texture was not materialized for the target.', loc);
          return texture;
        }
        case 'skyFile':
          if (!host.readSky) fault('RG304', 'This sky file was not materialized for the target.', loc);
          return host.readSky(a, loc);
        case 'fontFile':
          if (!host.readFont) fault('RG304', 'Font I/O is only available from the film project host.', loc);
          return host.readFont(a, loc);
        case 'subtitleFile':
          if (!host.readSubtitles) fault('RG304', 'Subtitle I/O is only available from the film project host.', loc);
          return host.readSubtitles(a, loc);
        case 'soundFile': {
          if (!host.readMedia) fault('RG304', 'Sound I/O is only available from the project host.', loc);
          const media = host.readMedia(a, loc);
          if (media.kind !== 'audio' || media.samples > media.sampleRate * 5) {
            fault('RG425', 'Game sounds need an imported PCM WAV of at most 5 seconds.', loc);
          }
          return { kind: 'pcm', samples: media.samples, pcm: media.pcm16() };
        }
        case 'note': {
          const hz = pitchHz(a);
          if (!hz || !(b >= 0.0625 && b <= 64) || !(c >= 0 && c <= 1)) {
            fault('RG425', 'A note needs a pitch such as "C4" or "F#3", 1/16 to 64 beats, and a gain from 0 to 1.', loc);
          }
          return { hz, beats: b, gain: c };
        }
        case 'rest':
          if (!(a >= 0.0625 && a <= 64)) fault('RG425', 'A rest lasts 1/16 to 64 beats.', loc);
          return { hz: 0, beats: a, gain: 0 };
        case 'tune': {
          const beats = b.reduce((sum, item) => sum + item.beats, 0);
          const samples = Math.round(beats * 60 / a * 48_000);
          if (!(a >= 20 && a <= 400) || !b.length || b.length > 512 || samples < 12_000 || samples > 16 * 48_000 ||
              !['sine', 'triangle', 'square', 'saw'].includes(c)) {
            fault('RG425', 'A tune needs a tempo of 20–400 beats a minute, 1–512 notes lasting 0.25 to 16 seconds in all, and a sine, triangle, square or saw wave.', loc);
          }
          return { kind: 'tune', tempo: a, notes: b, wave: c, samples };
        }
        case 'musicLayer':
          if (!a.id) fault('RG425', 'A music layer plays a named sound declaration.', loc);
          if (!(b >= 0 && b <= 4) || c < 0) fault('RG425', 'A music layer needs a gain from 0 to 4 and a start tick of 0 or later.', loc);
          return { id: a.id, gain: b, start: c, samples: a.samples ?? Number(ceil(mul(a.duration, fraction(48_000n)))) };
        case 'overtone': {
          const halfLife = asNumber(c);
          if (!(a > 0 && a <= 128 && b > 0 && b <= 4 && halfLife >= 0.001 && halfLife <= 30)) {
            fault('RG425', 'An overtone needs a positive ratio up to 128, gain above 0 through 4, and half-life of 1 ms to 30 seconds.', loc);
          }
          return { ratio: a, gain: b, halfLife };
        }
        case 'resonate': {
          const hz = pitchHz(a);
          const [attack, release] = [d, e].map(value => typeof value === 'number' ? value : asNumber(value));
          if (!hz || !c.length || c.length > 16 || !c.every(mode => hz * mode.ratio >= 20 && hz * mode.ratio <= 20000)) {
            fault('RG425', 'Use a pitch such as "D4" and 1–16 overtones that each fall between 20 and 20000 Hz.', loc);
          }
          if (compare(b, fraction(1n, 200n)) < 0 || compare(b, fraction(5n)) > 0 ||
              !(attack >= 0 && release >= 0 && attack + release <= asNumber(b) + 1e-12)) {
            fault('RG425', 'A resonance lasts 5 ms to 5 seconds. Fit the nonnegative attack and release inside its duration.', loc);
          }
          return { kind: 'resonance', duration: b, hz, modes: c, attack, release };
        }
        case 'noiseBand': {
          const [attack, release] = [f, g].map(value => typeof value === 'number' ? value : asNumber(value));
          if (!(a >= 20 && a <= 16000) || !(c === 0 || (c >= 20 && c <= 16000)) ||
              compare(b, fraction(1n, 200n)) < 0 || compare(b, fraction(5n)) > 0) {
            fault('RG425', 'A noise band needs 20–16000 Hz and a duration of 5 ms to 5 seconds.', loc);
          }
          if (!(d >= 0.25 && d <= 20) || !(e >= 0 && e <= 4294967295) ||
              !(attack >= 0 && attack <= 5 && release >= 0 && release <= 5)) {
            fault('RG425', 'A noise band needs Q from 0.25 to 20, a seed from 0 to 4294967295 and attack and release times of 0 to 5 seconds.', loc);
          }
          return { kind: 'noiseBand', hz: a, endHz: c || a, duration: b, q: d, seed: e, attack, release };
        }
        case 'tone':
          if (a < 20 || a > 8000 || (c !== 0 && (c < 20 || c > 8000)) ||
              compare(b, fraction(1n, 200n)) < 0 || compare(b, fraction(5n)) > 0) {
            fault('RG425', 'A tone needs 20–8000 Hz and a duration of 5 ms to 5 seconds.', loc);
          }
          return { kind: 'tone', hz: a, endHz: c || a, duration: b };
        case 'follow':
          if (b < 1 || b > 40) fault('RG302', 'Camera distance must be between 1m and 40m.');
          return { binding: a.id, distance: b, angle: c % 360, ...(d && { socket: d }) };
        case 'socket3d': {
          const socket = { id: a, position: [b.x, b.y, b.z] };
          if (!validSocket(socket)) fault('RG308', 'A socket needs a stable ID and local coordinates within 10,000m.', loc);
          return socket;
        }
        case 'joint': return { name: a, at: [b.x, b.y, b.z], ...(c !== '' && { parent: c }) };
        case 'skeleton': {
          const problem = skeletonProblem(a);
          if (problem) fault('RG308', problem, loc);
          return { joints: a };
        }
        case 'influence': {
          const program = fieldTools.compile({ color: [b, b, b] }, loc);
          if (program.code.some(([op]) => ['time', 'nx', 'ny', 'nz', 'facing'].includes(op))) {
            fault('RG302', 'A joint weight can read only rest position (x, y, z) and primary texture coordinates (u, v).', loc);
          }
          return { name: a, program };
        }
        case 'jointKey':
          if (compare(a, zero) < 0) fault('RG308', 'A keyframe time must be nonnegative.', loc);
          if ([c, d, e].some(angle => !Number.isFinite(angle) || Math.abs(angle) > 36000)) fault('RG308', 'Joint angles must stay within ±36,000°.', loc);
          return { time: a, joint: b, angles: [c, d, e] };
        case 'jointMotion': {
          if (compare(a, zero) <= 0) fault('RG308', 'A joint motion needs a positive duration.', loc);
          if (b.length > jointKeyLimit) fault('RG308', `A joint motion has up to ${jointKeyLimit} keys.`, loc);
          const seconds = time => Number(time.n) / Number(time.d);
          const last = new Map();
          for (const key of b) {
            if (compare(key.time, a) > 0) fault('RG308', `A key for joint "${key.joint}" lies after the motion ends.`, loc);
            if (last.has(key.joint) && compare(last.get(key.joint), key.time) >= 0) fault('RG308', `Keys for joint "${key.joint}" must be in increasing time order.`, loc);
            last.set(key.joint, key.time);
          }
          return { duration: seconds(a), loop: c, keys: b.map(key => ({ ...key, time: seconds(key.time) })) };
        }
        case 'rigidRig': {
          const rig = { id: a, sockets: b.toSorted((left, right) => left.id < right.id ? -1 : Number(left.id > right.id)) };
          if (!validRigidRig(rig)) fault('RG308', 'A rigid rig needs a stable ID and up to 64 uniquely named sockets.', loc);
          return rig;
        }
        case 'card':
          if (compare(c, zero) <= 0) fault('RG302', 'Card duration must be positive.');
          return { kind: 'card', title: a, subtitle: b, duration: c };
        case 'typography': {
          if (a.length > 4 || !['start', 'center', 'end'].includes(b) || !['auto', 'ltr', 'rtl'].includes(c) ||
              !Number.isFinite(d) || d < 0 || d > 0.25 || ![e, f].every(value => colorPattern.test(value)) ||
              !/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,5}$/.test(g)) {
            fault('RG438', 'Typography needs up to four fonts, a supported alignment and direction, a safe area from 0 to 0.25, six-digit caption colors, and a language tag.', loc);
          }
          return { fonts: a, align: b, direction: c, safeArea: d, captionColor: e, captionBackground: f, locale: g };
        }
        case 'subtitleCue': return subtitleCue(a, b, c, loc);
        case 'subtitles': return subtitleTrack(a, loc);
        case 'audioLevels':
          return tools.audioLevels({ asNumber, compare, add, sub, div, tickTime, one, zero, fault, timeline },
            values, loc, units => charge(units, loc));
        case 'audioBus':
          if (!/^[a-z][a-z0-9-]{0,23}$/.test(a) || a === 'master' || a === 'direct' || !validAudioLevels(b, c)) {
            fault('RG440', 'A bus needs a lowercase name of up to 24 letters, digits or hyphens, gain 0–4 and pan −1 to 1. Master and direct are reserved.', loc);
          }
          return { name: a, gain: b, pan: c };
        case 'audioKey':
          if (compare(a, zero) < 0 || !validAudioLevels(b, c)) {
            fault('RG440', 'An audio key needs a nonnegative time, gain 0–4 and pan −1 to 1.', loc);
          }
          return { time: a, gain: b, pan: c };
        case 'showcase':
          if (meshFields(a)) fault('RG302', 'A live surface needs a lit sceneShot(). Use bakeSurface() for a showcase texture.', loc);
          if (compare(b, zero) <= 0) fault('RG302', 'Showcase duration must be positive.');
          return { kind: 'showcase', mesh: a, duration: b };
        case 'compose':
          if (!a.length) fault('RG307', 'A composition needs at least one clip.');
          return { kind: 'composition', clips: a, duration: a.reduce((duration, clip) => add(duration, clip.duration), zero) };
        case 'footage':
          if (a.kind !== 'video') fault('RG307', 'footage() needs an imported MP4 source.');
          return { kind: 'footage', media: a, sound: b, duration: tickTime(a.frames, a.frameRate) };
        case 'imageSequence': {
          if (a.kind !== 'sequence') fault('RG307', 'imageSequence() needs an imported numbered PNG or JPEG sequence.', loc);
          const rate = fraction(BigInt(a.frameRate), BigInt(a.rateDenominator));
          return { kind: 'imageSequence', media: a, rate, duration: frameTime(a.frames, rate) };
        }
        case 'still':
          if (a.kind !== 'image') fault('RG307', 'still() needs an imported PNG or JPEG source.');
          if (compare(b, zero) <= 0) fault('RG307', 'A still needs a positive duration.');
          return { kind: 'still', media: a, duration: b };
        case 'label':
          if (compare(b, zero) <= 0 || !colorPattern.test(c) || !Number.isFinite(d) || d < 5 || d > 240 || a.length > 512) {
            fault('RG307', 'A label needs a positive duration, a six-digit color, 5–240px text and at most 512 characters.', loc);
          }
          return { kind: 'label', text: a, duration: b, color: c, size: d };
        case 'maskPoint':
          if (!normalized(a) || !normalized(b)) fault('RG441', 'Mask points use coordinates from 0 to 1.', loc);
          return [a, b];
        case 'ellipseMask': return rectangularMask('ellipse', a, b, c, d, undefined, e, f, loc);
        case 'roundedMask': return rectangularMask('rounded', a, b, c, d, e, f, g, loc);
        case 'polygonMask':
          if (!validFeather(b) || !validMaskPolygon(a)) {
            fault('RG441', 'A polygon mask needs 3–32 points on a simple, nonzero outline and feather 0–0.25.', loc);
          }
          return { kind: 'polygon', points: a, feather: b, invert: c };
        case 'imageMask':
          if (a.kind !== 'image' || !['alpha', 'luma'].includes(b)) {
            fault('RG441', 'An image mask needs an imported still and channel "alpha" or "luma".', loc);
          }
          return { kind: 'image', media: a, channel: b, invert: c };
        case 'shape':
          if (a.kind === 'image' || compare(b, zero) <= 0 || !/^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(c)) {
            fault('RG441', 'A vector shape needs a procedural outline, a positive duration, and a six- or eight-digit hex fill.', loc);
          }
          return { kind: 'shape', mask: a, duration: b, fill: c };
        case 'dissolve': {
          if (compare(c, zero) <= 0 || compare(c, a.duration) >= 0 || compare(c, b.duration) >= 0) {
            fault('RG307', 'A dissolve overlap must be positive and shorter than either clip.', loc);
          }
          const first = gainClip(a, 1, zero, c);
          const second = gainClip(b, 1, c, zero);
          const rest = { kind: 'trim', clip: second, start: c, duration: sub(second.duration, c) };
          const opening = {
            kind: 'layered', clip: first, overlay: second, at: sub(first.duration, c), duration: first.duration,
            rectangle: fullFrame, opacity: 1, fade: c, sound: true,
          };
          return { kind: 'composition', clips: [opening, rest], duration: add(opening.duration, rest.duration) };
        }
        case 'point3':
          if ([a, b, c].some(value => !Number.isFinite(value) || Math.abs(value) > 10_000)) {
            fault('RG308', 'Point coordinates must be finite and inside ±10,000m.', loc);
          }
          return { x: a, y: b, z: c };
        case 'boxCollider': return collision.box(a, b, c, d, e, loc);
        case 'body': return collision.body(a, b, c, { x: 0, y: 0, z: 0 }, d, e, f, loc);
        case 'walker': return collision.walker(a, b, c, d, e, loc);
        case 'rampColliders': return collision.ramp(a, b, c, d, e, f, loc);
        case 'meshColliders':
          charge(b.length, loc);
          return collision.fromMesh(a, b, c, d, e, loc);
        case 'collisionWorld':
          charge(a.length, loc);
          return collision.world(a, loc);
        case 'objectGrid':
          charge(a.length, loc);
          return tools.makeObjectGrid(a, b, message => fault('RG308', message, loc));
        case 'object3d': return transformNode(a, b, c, d, e, f, g, h, loc);
        case 'group3d': return transformNode(a, undefined, b, c, d, e, f, g, loc);
        case 'poseKey':
          if (compare(a, zero) < 0) fault('RG308', 'A keyframe time must be nonnegative.', loc);
          // The normalized pose alone loses the number and direction of turns.
          return { time: a, pose: spatialPose(b, c, d, e, f, loc), angles: [c, e, f] };
        case 'heightField': {
          if (!a.rgba) fault('RG302', 'heightField() needs an ordinary texture 2 to 512 pixels each way.', loc);
          return heightField(b, c, d, a.width, a.height, loc, () => a);
        }
        case 'disk': {
          if (!(a >= 0.0005 && a <= 500 && c >= 0 && c < a)) {
            fault('RG302', 'Use a disk radius from 0.0005m to 500m and an inner radius from zero to below the outer radius.', loc);
          }
          if (b < 3 || b > 512) fault('RG302', 'disk() sides must be between 3 and 512.', loc);
          const ring = radius => Array.from({ length: b }, (_, i) => {
            const angle = 2 * Math.PI * i / b;
            return [radius * Math.cos(angle), 0, radius * Math.sin(angle)];
          });
          const outer = ring(a), inner = c > 0 && ring(c);
          const polygons = outer.map((point, i) => {
            const next = (i + 1) % b;
            return inner ? [inner[i], inner[next], outer[next], point] : [[0, 0, 0], outer[next], point];
          });
          // Use the same XZ projection as sheet(). Keep the hole in
          // the texture so an inset and a rim can share their artwork.
          const uvs = polygons.map(face => face.map(([x, , z]) => [0.5 + x / (2 * a), 0.5 + z / (2 * a)]));
          return [solid(polygons, { color: defaultColor, uvs })];
        }
        case 'sheet': {
          if (![c, d].every(count => Number.isSafeInteger(count) && count >= 1 && count <= 512)) fault('RG302', 'A sheet has 1 to 512 faces each way.', loc);
          if (![a, b].every(size => size >= 0.001 && size <= 1000)) fault('RG302', 'Mesh dimensions must be between 0.001m and 1000m.', loc);
          // Rows are split over parts so that none passes the face limit of a solid.
          const rows = Math.max(1, Math.floor(4096 / c));
          const parts = [];
          for (let first = 0; first < d; first += rows) {
            const polygons = [];
            const uvs = [];
            for (let row = first; row < Math.min(d, first + rows); row++) for (let column = 0; column < c; column++) {
              const [u0, u1, v0, v1] = [column / c, (column + 1) / c, row / d, (row + 1) / d];
              const [x0, x1, z0, z1] = [(u0 - 0.5) * a, (u1 - 0.5) * a, (v0 - 0.5) * b, (v1 - 0.5) * b];
              polygons.push([[x0, 0, z0], [x0, 0, z1], [x1, 0, z1], [x1, 0, z0]]);
              uvs.push([[u0, v0], [u0, v1], [u1, v1], [u1, v0]]);
            }
            parts.push(solid(polygons, { color: defaultColor, uvs }));
          }
          return parts;
        }
        case 'ripple': {
          const [start, fade] = [b, f].map(value => typeof value === 'number' ? value : asNumber(value));
          if (!(c !== 0 && Math.abs(c) <= 100)) fault('RG302', 'A ripple is up to 100m high, or as deep where it presses the water down, and not 0m.', loc);
          if (!(d >= 0.01 && d <= 10_000)) fault('RG302', 'A ripple is 0.01m to 10000m long.', loc);
          if (!(e > 0 && e <= 1000)) fault('RG302', 'Ripple speed must be above 0 and at most 1000 meters a second.', loc);
          if (!(start >= 0)) fault('RG302', 'A ripple starts at 0s or later.', loc);
          if (!(fade > 0 && fade <= 3600)) fault('RG302', 'A ripple fades over more than 0s and at most an hour.', loc);
          return { k: 2 * Math.PI / d, amplitude: c / 2, x: a.x, z: a.z, start, speed: e, width: d * 1.5, fade };
        }
        case 'splash': {
          const [start, press] = [b, e].map(value => typeof value === 'number' ? value : asNumber(value));
          if (!(start >= 0)) fault('RG302', 'A splash starts at 0s or later.', loc);
          if (!(c !== 0 && Math.abs(c) <= 100)) fault('RG302', 'A splash pushes the water down at up to 100 meters a second, or up as fast, and not at 0.', loc);
          if (!(d >= 0.01 && d <= 10_000)) fault('RG302', 'A splash is 0.01m to 10000m wide.', loc);
          if (!(press > 0 && press <= 60)) fault('RG302', 'A splash lasts more than 0s and at most a minute.', loc);
          return { x: a.x, z: a.z, start, push: c, press, reach: d / 2 };
        }
        case 'wakeOf': {
          if (a.parent || a.float?.drift || !a.keys) fault('RG302', 'wakeOf() needs a motion track on an unparented object or group. Use a take for world positions.', loc);
          charge(a.keys.length, loc);
          const path = a.keys.map(({ time, pose }) => [asNumber(time), pose.position[0] - d, pose.position[2] - e]);
          return pathWake(path, a.easing === 'smooth', b, c, loc);
        }
        case 'wake': {
          const [start, lasts] = [c, d].map(value => typeof value === 'number' ? value : asNumber(value));
          if (!(start >= 0)) fault('RG302', 'A wake starts at 0s or later.', loc);
          if (!(lasts > 0 && lasts <= 3600)) fault('RG302', 'A wake lasts more than 0s and at most an hour.', loc);
          if (!(e > 0 && e <= 100)) fault('RG302', 'A wake is above 0m and at most 100m high.', loc);
          if (!(f >= 0.01 && f <= 10_000)) fault('RG302', 'A wake is 0.01m to 10000m long.', loc);
          return { x: a.x, z: a.z, toX: b.x, toZ: b.z, start, lasts, amplitude: e / 2, reach: f / 2 };
        }
        case 'wave': {
          if (!(a >= 0.01 && a <= 10_000)) fault('RG302', 'A wave is 0.01m to 10000m long.', loc);
          if (!(b >= 0 && b <= a / 4)) fault('RG302', 'A wave is at most a quarter as high as it is long.', loc);
          if (!(d >= 0 && d <= 1)) fault('RG302', 'Wave steepness must be from 0 to 1.', loc);
          if (!(e >= 0 && e <= 1000)) fault('RG302', 'Wave speed must be from 0 to 1000 meters a second; 0 takes the speed of deep water.', loc);
          const k = 2 * Math.PI / a;
          // Deep water carries a wave at the square root of gravity over its wavenumber.
          return { k, amplitude: b / 2, steep: d, rate: (e || Math.sqrt(9.81 / k)) * k, x: Math.cos(c * radians), z: Math.sin(c * radians) };
        }
        case 'shapeKey':
          if (compare(a, zero) < 0) fault('RG308', 'A keyframe time must be nonnegative.', loc);
          if (!Number.isFinite(b) || b < -1 || b > 2) fault('RG302', 'A shape amount must be from -1 to 2.', loc);
          if (![c, d].every(value => Number.isFinite(Math.fround(value ?? 0)))) fault('RG302', 'Shape slopes must be finite single-precision values.', loc);
          return { time: a, amount: b, ...(c && { incoming: c }), ...(d && { outgoing: d }) };
        case 'panelKey': {
          const easing = values[8];
          if (compare(a, zero) < 0) fault('RG308', 'A panel key time must be nonnegative.', loc);
          if (!Object.hasOwn(easings, easing)) fault('RG308', 'Panel easing must be "linear", "in", "out" or "inOut".', loc);
          return { time: a, panel: makePanel(b, c, d, e, f, g, h, loc, true), easing };
        }
        case 'focusKey':
        case 'viewKey':
        case 'cameraKey':
          if (compare(a, zero) < 0) fault('RG308', 'A keyframe time must be nonnegative.', loc);
          if (!Object.hasOwn(easings, c)) fault('RG308', 'Camera easing must be "linear", "in", "out" or "inOut".', loc);
          if (name === 'focusKey') return { time: a, distance: focusDistance(b, loc), easing: c };
          return { time: a, [name === 'viewKey' ? 'view' : 'camera']: b, easing: c };
        case 'perspective':
        case 'orthographic': return view3d(name, a, b, c, loc);
        case 'scene3d': return sceneGraph(a, b, c, loc);
        case 'sceneShot':
          if (compare(b, zero) <= 0) fault('RG308', 'A scene shot needs a positive duration.', loc);
          return { kind: 'scene3d', scene: a, duration: b };
        case 'text':
          if (!Number.isFinite(a) || !Number.isInteger(b) || b < 0 || b > 6) fault('RG302', 'text() shows a finite number with 0–6 decimal places.', loc);
          return a.toFixed(b).replace(/^-(0(\.0*)?)$/, '$1');
        case 'tapButton': {
          const [label, x, y, accent] = values;
          const word = typeof label === 'string' ? label : wording(label);
          if (!word.trim() || word.length > 32 || !/^#[\da-f]{6}$/i.test(accent)) {
            fault('RG302', 'Use a tap label of 1–32 characters and a six-digit accent color.', loc);
          }
          if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) {
            fault('RG302', 'A tap button needs picture coordinates from 0 to 1.', loc);
          }
          const unit = value => Math.round(value * 100000) / 100000;
          return { label, x: unit(x), y: unit(y), accent };
        }
        case 'titleScreen':
        case 'gameResult': {
          const [title, line] = values;
          const words = value => typeof value === 'string' ? value : wording(value);
          if (!words(title).trim() || words(title).length > 80 || words(line).length > 160) {
            fault('RG302', 'Use a nonempty title up to 80 characters and a line up to 160 characters.', loc);
          }
          if (name === 'titleScreen') {
            const [, , accent, cover, play, action] = values;
            if (!/^#[\da-f]{6}$/i.test(accent)) fault('RG302', 'Use a six-digit title accent such as "#ff7148".', loc);
            if ([play, action].some(label => words(label).length > 40)) {
              fault('RG302', 'Play and action labels hold up to 40 characters.', loc);
            }
            return { title, subtitle: line, accent, cover, play, action };
          }
          const [, , score, unit, digits, lower] = values;
          if ((score !== null && (!Number.isFinite(score) || Math.abs(score) > Number.MAX_SAFE_INTEGER)) ||
              digits < 0 || digits > 6 || words(unit).length > 24) {
            fault('RG302', 'Use a finite score within the safe integer range, 0–6 digits and a unit up to 24 characters.', loc);
          }
          return { title, detail: line, score, unit, digits, lower };
        }
        case 'hudText': {
          const [shown, x, y, size, color, align] = values;
          // A message is drawn in its source wording here; a player with another language chosen words it again.
          const words = typeof shown === 'string' ? shown : wording(shown);
          if (words.length > 120) fault('RG302', 'A HUD text holds up to 120 characters.', loc);
          if (![x, y].every(value => value >= 0 && value <= 1) || !(size >= 8 && size <= 200)) fault('RG302', 'A HUD text sits at x and y from 0 to 1 with a size of 8px–200px.', loc);
          if (!/^#[\da-f]{6}$/i.test(color)) fault('RG302', 'Use a six-digit HUD color such as "#ffffff".', loc);
          if (!['left', 'center', 'right'].includes(align)) fault('RG308', 'HUD text aligns "left", "center" or "right".', loc);
          return { kind: 'text', text: words, x, y, size, color: color.toLowerCase(), align, ...(shown !== words && { message: shown }) };
        }
        case 'hudBar': {
          const [fill, x, y, width, height, color, back] = values;
          if (![fill, x, y, width, height].every(value => value >= 0 && value <= 1) || x + width > 1 + 1e-9 || y + height > 1 + 1e-9 || !(width > 0 && height > 0)) {
            fault('RG302', 'A HUD bar needs a fill from 0 to 1 and a rectangle inside the view, as fractions of its width and height.', loc);
          }
          if (![color, back].every(value => /^#[\da-f]{6}$/i.test(value))) fault('RG302', 'Use six-digit HUD colors such as "#ffffff".', loc);
          return { kind: 'bar', fill, x, y, width, height, color: color.toLowerCase(), back: back.toLowerCase() };
        }
        case 'tilemap':
          charge(a.length * 128, loc);
          return tilemap(a, b, loc);
        case 'tileKind': return tileKind(a, b, c, loc);
        case 'cell': return { x: a, y: b };
        case 'entities': return { next: 1, rows: [] };
        case 'mazeRows': return generateRows('maze', a, b, c, 0, d, e, loc);
        case 'caveRows': return generateRows('cave', a, b, c, d, e, f, loc);
        case 'roomRows': return generateRows('rooms', a, b, c, d, e, f, loc);
        case 'tile':
          if (!/^#[\da-f]{6}$/i.test(c)) fault('RG302', 'Use a six-digit tile color such as "#caff69".');
          return { x: a, y: b, color: c.toLowerCase() };
        case 'rate':
          if (a <= 0 || b <= 0 || a / b > 240 || a > 1_000_000 || b > 1_000_000) {
            fault('RG302', 'Frame rate must be positive and at most 240 fps.');
          }
          return fraction(BigInt(a), BigInt(b));
        case 'seconds':
          if (compare(b, zero) <= 0) fault('RG302', 'Frame rate must be positive.');
          return frameTime(a, b);
      }
      fault('RG304', `Host operation ${name} is unavailable.`);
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
          if (!validSceneMeshes(meshes)) fault('RG305', 'The replacement appearance exceeds the mesh budget in a recorded frame.', loc);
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
      // View and focus keys are relative to the original source start.
      // Apply the affine map once, preserving exact rational times.
      if (node.name === 'withViews' || node.name === 'withCameras' || node.name === 'withFocus') {
        const [keys, ...rest] = values;
        if (keys.length <= 64 && (offset.n || compare(speed, one))) {
          values = [keys.map(key => ({ ...key, time: add(offset, mul(key.time, speed)) })), ...rest];
        }
      }
      const leaf = method(node, source, values, clock);
      return layers.reduceRight((clip, layer) => ({ ...layer, clip }), leaf);
    }

    function method(node, target, values, clock) {
      if (node.target.type === 'AudioLevels') {
        const time = values[0];
        const edge = compare(time, target.duration);
        if (compare(time, zero) < 0 || edge > 0) {
          fault('RG440', `Read audio levels from 0s through ${show(target.duration)}s.`, node.loc);
        }
        const amplitude = edge === 0 ? target.levels.at(-1) : target.levels[Number(time.n * 1000n / time.d)];
        return node.name === 'db' ? 20 * Math.log10(Math.max(amplitude, 1e-6)) : amplitude;
      }
      if (node.target.type === 'Clip' && !clock && shotMethods.has(node.name)) return editShot(node, target, values);
      const [a, b, c, d, e, f, g, h, i] = values;
      if (node.name !== 'withSkyImage' && values.some(value => value?.rgbe !== undefined)) fault('RG435', 'A sky file holds light for withSkyImage(); it cannot be painted on a mesh.', node.loc);
      if ((node.target.type === 'View3D' && (node.name === 'project' || node.name === 'unproject')) ||
          (node.target.type === 'Scene3D' && (node.name === 'pick' || node.name === 'raycast'))) {
        screenTools ??= tools.createScreenTools({
          graphics: coordinateTools ??= tools.createGraphics(), sampleScene, triangleCount,
          poseIndex: tools.poseIndex, areaVector: tools.areaVector, skinPoint, zero, compare, charge, fault,
        });
        return screenTools[node.name](target, ...values, node.loc);
      }
      if (node.target.type === 'TitleScreen' && node.name === 'withTapButtons') {
        if (a.length < 1 || a.length > 8) fault('RG302', 'Use 1–8 tap buttons.', node.loc);
        return { ...target, taps: a };
      }
      if (node.target.type === 'Field' && node.name === 'heightField') {
        const time = asNumber(f || zero);
        const program = fieldTools.compile({ color: [target, target, target] }, node.loc);
        return heightField(a, b, c, d, e, node.loc, () => {
          charge(Math.ceil(d * e * program.code.length / 64), node.loc);
          return tools.fieldGrid(fieldTools.sampler(program), d, e, a, b, time);
        });
      }
      if (['Field', 'ColorField', 'Surface'].includes(node.target.type)) {
        return fieldTools.operate(node.target.type, target, node.name, values, node.loc);
      }
      if (node.target.type === 'CollisionWorld') {
        charge(target.colliders.length * (node.name === 'moveBox' ? 8 : 1), node.loc);
        if (node.name === 'simulate') {
          charge(a.length * (target.colliders.length + a.length) * 8, node.loc);
          return collision.simulate(target, a, asNumber(b), c, d, node.loc);
        }
        if (node.name === 'walkOn') {
          charge(i.length, node.loc); // Each sweep charges the selected boxes below.
          return collision.walk(target, b, c, d, e, asNumber(f), h, i, values[9], node.loc, {
            field: a, maxSlope: g, id: values[10], walk: tools.walkGround, heightAt, terrainSurface, terrainSpans,
            charge: cost => charge(cost, node.loc),
          });
        }
        if (node.name === 'walk') {
          charge((target.colliders.length + g.length) * 48, node.loc);
          return collision.walk(target, a, b, c, d, asNumber(e), f, g, h, node.loc);
        }
        if (node.name === 'moveBox') return collision.sweep(target, a, b, c, d, node.loc);
        if (node.name === 'overlapBox') return collision.overlap(target, a, b, c, d, node.loc);
        return collision.ray(target, a, b, c, d, node.loc);
      }
      if (node.target.type === 'Point3') {
        const { x, y, z } = target;
        const point = values => builtin('point3', values, node.loc);
        if (node.name === 'scale') return point([x * a, y * a, z * a]);
        if (node.name === 'rotated') return point(rotated(rotation(signedAngle(a), localTurn(signedAngle(b), signedAngle(c))), [x, y, z]));
        if (node.name === 'add') return point([x + a.x, y + a.y, z + a.z]);
        if (node.name === 'subtract') return point([x - a.x, y - a.y, z - a.z]);
        const dx = a.x - x, dy = a.y - y, dz = a.z - z;
        if (node.name === 'mix') return point([x + dx * b, y + dy * b, z + dz * b]);
        if (node.name === 'distanceTo') return Math.hypot(dx, dy, dz);
        // Negative Z is forward. The result can go straight into an object pose.
        if (node.name === 'yawTo') return dx || dz ? signedAngle(Math.atan2(-dx, -dz) / radians) : 0;
        return Math.atan2(dy, Math.hypot(dx, dz)) / radians + 0;
      }
      if (node.target.type === 'Curve3D') {
        if (node.name !== 'tube') return curveTools.sample(target, a, b, node.name === 'tangentAt', node.loc);
        const { polygons, uvs } = curveTools.tube(target, values, charge, node.loc);
        return [solid(polygons, { color: defaultColor, uvs, wrapped: true })];
      }
      if (node.target.type === 'ObjectGrid') {
        const near = node.name === 'near';
        return tools.gridObjects(target, a, near ? a : b, near ? b : c,
          cost => charge(cost, node.loc), message => fault('RG308', message, node.loc));
      }
      if (node.target.type === 'HeightField') {
        if (node.name === 'trail') {
          return tools.terrainTrail(target, a, b, c, solid, defaultColor,
            cost => charge(cost, node.loc), message => fault('RG302', message, node.loc));
        }
        if (node.name === 'patch') {
          if (![a, b, c, d, e].every(Number.isSafeInteger) || a < 0 || b < 0 || c < 1 || d < 1 ||
              a + c >= target.columns || b + d >= target.rows || e < 1 || e > 511) {
            fault('RG302', 'A terrain patch must fit inside the field, cover at least one cell each way and have a stride of 1 to 511.', node.loc);
          }
          const nx = Math.ceil(c / e), nz = Math.ceil(d / e);
          // Two triangles per coarse cell plus one per extra perimeter vertex.
          charge(Math.ceil((nx * nz + c - nx + d - nz) / 4), node.loc);
          return terrainMesh(target, solid, defaultColor, [a, b, c, d, e]);
        }
        if (node.name === 'heightAt') return heightAt(target, a, b);
        if (node.name === 'surfaceAt') return terrainSurface(target, a, b);
        if (node.name === 'at') {
          const origin = [a, b, c].map((value, i) => value + (target.origin?.[i] ?? 0));
          if (Math.abs(origin[0]) + target.width / 2 > 10000 || Math.abs(origin[2]) + target.depth / 2 > 10000 ||
              Math.max(Math.abs(origin[1]), Math.abs(origin[1] + target.height)) > 10000) {
            fault('RG302', 'A translated height field must fit inside ±10,000m.', node.loc);
          }
          return { ...target, origin };
        }
        if (node.name === 'raycast') {
          const hit = terrainRay(target, a, b, cost => charge(cost, node.loc));
          return hit ? { variant: 'Some', values: [hit] } : { variant: 'None', values: [] };
        }
        charge((target.image.width - 1) * (target.image.height - 1) * 2 >> 3, node.loc);
        return terrainMesh(target, solid, defaultColor);
      }
      if (node.target.type === 'Tilemap') return tilemapMethod(node.name, target, values, node.loc);
      if (node.target.type === 'Entities') return entitiesMethod(node, target, values);
      if (node.target.type === 'Walker') return collision.walker(a, target.half, target.speed, target.jump, target.step, node.loc);
      if (node.target.type === 'Body') {
        const { x, y, z } = a;
        const { id, at, half, velocity, mass, bounce, friction } = target;
        const speed = node.name === 'push' ? { x: velocity.x + x / mass, y: velocity.y + y / mass, z: velocity.z + z / mass } :
          node.name === 'withVelocity' ? a : velocity;
        const moved = collision.body(id, node.name === 'movedTo' ? a : at, half, speed, mass, bounce, friction, node.loc);
        return node.name === 'movedTo' ? moved : { ...moved, grounded: target.grounded, contacts: target.contacts, triggers: target.triggers, carry: target.carry };
      }
      if (node.target.type.startsWith('List<')) {
        switch (node.name) {
          case 'length': return target.length;
          case 'at': return a >= 0 && a < target.length ? { variant: 'Some', values: [target[a]] } : { variant: 'None', values: [] };
          case 'map':
          case 'filter':
            charge(target.length, node.loc);
            return node.name === 'map' ? target.map(item => a(item)) : target.filter(item => a(item));
          case 'append': return append(target, a, node.loc);
          case 'concat':
            if (target.length + a.length > 4096) fault('RG302', 'Concatenating is limited to 4096 list elements.');
            charge(target.length + a.length, node.loc);
            return [...target, ...a];
          case 'updated':
            if (a < 0 || a >= target.length) return { variant: 'Err', values: [`List index ${a} is out of bounds.`] };
            if (target.length > 4096) return { variant: 'Err', values: ['Updating is limited to 4096 list elements.'] };
            charge(target.length, node.loc);
            return { variant: 'Ok', values: [target.with(a, b)] };
        }
      }
      if (['at', 'rotate', 'scale', 'subtract', 'intersect', 'union', 'posed', 'skinned', 'simplify'].includes(node.name) &&
        Array.isArray(target) && target.some(part => part.skin)) {
        fault('RG302', `${node.name}() would move a skinned mesh away from its joints; apply it before skinned().`, node.loc);
      }
      if (['subtract', 'intersect', 'union', 'posed', 'simplify'].includes(node.name) &&
        Array.isArray(target) && target.some(part => part.shapes)) {
        fault('RG302', `${node.name}() would leave the shapes of this mesh behind; apply it before withShape().`, node.loc);
      }
      if (['subtract', 'intersect', 'union', 'simplify'].includes(node.name) && Array.isArray(target) &&
        (target.some(part => part.colors) || node.name !== 'simplify' && a.some(part => part.colors))) {
        fault('RG302', `${node.name}() changes the faces. Apply vertexColors() afterwards or clear the colors with withoutVertexColors().`, node.loc);
      }
      if (['withShape', 'skinned', 'posed', 'waving', 'stepped', 'drifting', 'clear'].includes(node.name) &&
          Array.isArray(target) && target.some(part => part.mirror?.planar)) {
        fault('RG302', `${node.name}() cannot deform a flat mirror. Move or rotate its object instead.`, node.loc);
      }
      // A mesh operation is paid for by the faces it works on, so a short program cannot build without end.
      if (Array.isArray(target)) meshCharge(target, node.loc);
      switch (node.name) {
        case 'loopClip':
          return loopClip(target, a, b, node.loc);
        case 'morphNormals':
          return morphNormals(target, node.loc, meshCharge);
        case 'withShape': {
          if (!/^[a-z][a-z0-9_-]{0,63}$/.test(a)) fault('RG308', 'A shape name must be lowercase letters, digits, - or _, starting with a letter.', node.loc);
          if (target.some(part => part.shapes?.some(shape => shape.name === a))) fault('RG308', `This mesh already has a shape named ${a}.`, node.loc);
          checkShapeCount(target, node.loc, a);
          const [rest, moved] = [target, b].map(mesh => mesh.map(partPolygons));
          const alike = rest.length === moved.length && rest.every((polygons, part) => polygons.length === moved[part].length &&
            polygons.every((polygon, face) => polygon.length === moved[part][face].length));
          if (!alike) fault('RG302', 'A shape must be the same mesh with its points moved: the same parts, faces and corners in the same order.', node.loc);
          return transformed(target, point => point, true, normal => normal).map((part, index) => ({
            ...part,
            shapes: [...part.shapes ?? [], shapeOffsets(a, rest[index], moved[index], part, b[index])],
          }));
        }
        case 'displaced':
        case 'warped': {
          coordinateTools ??= tools.createGraphics();
          const along = node.name === 'displaced';
          const clock = (along ? d : f) || zero;
          return tools.fieldGeometry(target, a, along ? [b] : [b, c, d], along ? c : e, asNumber(clock), {
            fields: fieldTools, graphics: coordinateTools, triangleCount, solid, charge, fault, loc: node.loc,
          });
        }
        case 'raised': {
          if (!(Math.abs(a) >= 0.001 && Math.abs(a) <= 1000)) fault('RG302', 'A mesh is raised by 0.001m to 1000m, up or down.', node.loc);
          if (!Number.isInteger(b) || b < 1 || b > 64) fault('RG302', 'raised() takes 1 to 64 cells.', node.loc);
          if (!Number.isInteger(c) || c < 0 || c > 0x7fffffff) fault('RG302', 'A noise seed is a whole number from 0 up.', node.loc);
          if (!Number.isInteger(d) || d < 1 || d > 6) fault('RG302', 'raised() takes 1 to 6 layers.', node.loc);
          if (target.some(part => part.skin || part.shapes)) fault('RG302', 'A skinned mesh or one with shapes cannot be raised.', node.loc);
          if (target.some(part => !part.uvs)) fault('RG302', 'raised() needs a mesh with a texture layout, such as a sheet().', node.loc);
          const lift = (u, v) => a * noiseShare(u, v, b, c, d, e);
          return target.flatMap(({ sides, polygons, normals: _, tangents: _t, ...part }) => {
            const rest = partPolygons({ ...part, sides, polygons });
            // Where a face lies level with its texture running along x and z, as a sheet's does, the slope of the
            // noise there gives each corner its normal; elsewhere faces stay flat.
            let smooth = true;
            const leans = [];
            const moved = rest.map((polygon, face) => {
              const uvs = part.uvs[face];
              const [x0, , z0] = polygon[0];
              const far = polygon.findIndex(([x, , z], index) => x !== x0 && z !== z0 && uvs[index][0] !== uvs[0][0] && uvs[index][1] !== uvs[0][1]);
              const level = far > 0 && polygon.every(([x, y, z], index) => y === polygon[0][1]
                && Math.abs((x - x0) * (uvs[far][0] - uvs[0][0]) - (uvs[index][0] - uvs[0][0]) * (polygon[far][0] - x0)) < 1e-9
                && Math.abs((z - z0) * (uvs[far][1] - uvs[0][1]) - (uvs[index][1] - uvs[0][1]) * (polygon[far][2] - z0)) < 1e-9);
              smooth &&= level;
              if (level) {
                const [perU, perV] = [(polygon[far][0] - x0) / (uvs[far][0] - uvs[0][0]), (polygon[far][2] - z0) / (uvs[far][1] - uvs[0][1])];
                const step = 1 / 4096;
                leans.push(uvs.map(([u, v]) => {
                  const normal = [-(lift(u + step, v) - lift(u - step, v)) / (2 * step * perU), 1, -(lift(u, v + step) - lift(u, v - step)) / (2 * step * perV)];
                  const length = Math.hypot(...normal);
                  return normal.map(value => Math.round(value / length * 1e5) / 1e5);
                }));
              }
              return polygon.map(([x, y, z], index) => [x, y + lift(...uvs[index]), z]);
            });
            // A raised face is no longer flat, so each is cut into triangles: a bent face seen edge-on would be judged by one corner.
            const [faces, uvs, uvs1, normals, colors] = [[], [], [], [], []];
            for (const [face, polygon] of moved.entries()) for (let index = 1; index < polygon.length - 1; index++) {
              const corners = [0, index, index + 1];
              faces.push(corners.map(corner => polygon[corner]));
              uvs.push(corners.map(corner => part.uvs[face][corner]));
              if (part.colors) colors.push(corners.map(corner => part.colors[face][corner]));
              if (part.uvs1) uvs1.push(corners.map(corner => part.uvs1[face][corner]));
              if (smooth) normals.push(corners.map(corner => leans[face][corner]));
            }
            const parts = [];
            for (let from = 0; from < faces.length; from += 4096) {
              parts.push(solid(faces.slice(from, from + 4096), { ...part, uvs: uvs.slice(from, from + 4096),
                ...(part.colors && { colors: colors.slice(from, from + 4096) }),
                ...(part.uvs1 && { uvs1: uvs1.slice(from, from + 4096) }), ...(smooth && { normals: normals.slice(from, from + 4096) }) }));
            }
            return parts;
          });
        }
        case 'reflecting': {
          const blur = typeof a === 'number' ? a : asNumber(a);
          if (!(blur >= 0 && blur <= 16)) fault('RG302', 'Use a reflection blur from 0px to 16px.', node.loc);
          const mesh = target.map(part => ({ ...part, mirror: { ripple: 0, planar: true, blur },
            color: !part.material && !part.texture && part.color === defaultColor ? '#ffffff' : part.color,
            material: part.material ?? { metallic: 1, roughness: 0.045, emissive: '#000000' } }));
          if (!(coordinateTools ??= tools.createGraphics()).mirrorPlane(mesh)) {
            fault('RG302', 'reflecting() needs flat, rigid faces in one plane. Try sheet(width, height, 1, 1).', node.loc);
          }
          return mesh;
        }
        case 'mirroring': {
          if (target.some(part => part.material?.glass)) fault('RG302', 'Choose glass or a mirroring sheet on each part.', node.loc);
          if (!(a >= 0 && a <= 100)) fault('RG302', 'A mirror\'s ripple must be from 0 to 100.', node.loc);
          return target.map(part => ({ ...part, mirror: { ripple: a }, material: part.material ?? { metallic: 0, roughness: 0.05, emissive: '#000000' } }));
        }
        case 'drifting': {
          if (!target.every(part => part.mirror)) fault('RG302', 'drifting() follows mirroring(): only a mirroring mesh has drifting ripples.', node.loc);
          if (!(b >= 0 && b <= 100)) fault('RG302', 'Drifting ripples move at 0 to 100 times their usual speed.', node.loc);
          if (!colorPattern.test(c)) fault('RG302', 'Glitter needs a six-digit hex color.', node.loc);
          return target.map(part => ({ ...part, normalMap: a, normalScale: 0, mirror: { ...part.mirror, drift: { speed: b, glitter: c } } }));
        }
        case 'clear': {
          if (!target.every(part => part.mirror)) fault('RG302', 'clear() follows mirroring(): only a mirroring mesh is water to see into.', node.loc);
          const sight = typeof a === 'number' ? a : asNumber(a);
          if (!(sight >= 0.01 && sight <= 10_000)) fault('RG302', 'Clear water is seen into for 0.01m to 10000m.', node.loc);
          return target.map(part => ({ ...part, mirror: { ...part.mirror, clear: sight } }));
        }
        case 'waving': {
          if (a.length < 1 || a.length > 16) fault('RG302', 'A mesh takes 1 to 16 waves.', node.loc);
          if (target.some(part => part.skin)) fault('RG302', 'A skinned mesh cannot have waves.', node.loc);
          if (a.some(wave => wave.lasts !== undefined || wave.push !== undefined)) fault('RG302', 'A wake() or splash() belongs to stepped water only: give it to stepped().', node.loc);
          // Each wave pinches toward its crest by its steepness; shared out so that all together never fold the surface.
          const waves = a.map(({ steep, ...wave }) => wave.start !== undefined ? wave : { ...wave, pinch: steep / (wave.k * a.length) });
          return target.map(({ walls, ...part }) => ({ ...part, waves }));
        }
        case 'stepped': {
          const [width, depth, fade] = [b, c, e].map(value => typeof value === 'number' ? value : asNumber(value));
          if (a.length < 1 || a.length > 16) fault('RG302', 'Stepped water takes 1 to 16 drops and wakes.', node.loc);
          if (a.some(wave => wave.start === undefined)) fault('RG302', 'Stepped water takes ripple() drops, wake() and splash() only; a wave() belongs to waving().', node.loc);
          if (target.some(part => part.skin)) fault('RG302', 'A skinned mesh cannot have waves.', node.loc);
          if (target.some(part => part.waves)) fault('RG302', 'This mesh already has waves.', node.loc);
          if (![width, depth].every(side => side >= 0.01 && side <= 10_000) || Math.max(width, depth) > Math.min(width, depth) * 64) fault('RG302', 'Stepped water is 0.01m to 10000m each way, and at most 64 times as long as it is wide.', node.loc);
          if (!(d > 0 && d <= 1000)) fault('RG302', 'Stepped water carries its waves at above 0 and at most 1000 meters a second.', node.loc);
          if (!(fade > 0 && fade <= 3600)) fault('RG302', 'Stepped water calms over more than 0s and at most an hour.', node.loc);
          const outside = (x, z) => Math.abs(x) > width / 2 || Math.abs(z) > depth / 2;
          if (a.some(({ x, z, toX = x, toZ = z, path }) => outside(x, z) || outside(toX, toZ) || path?.some(([, x, z]) => outside(x, z)))) {
            fault('RG302', 'A drop falls, and a wake runs, between the walls.', node.loc);
          }
          // A drop is a bump as wide as its ripple is long; its own speed and fade give way to the water's.
          if (!Number.isInteger(f) || f < 16 || f > 512) fault('RG302', 'Stepped water is 16 to 512 cells along its longer side.', node.loc);
          if (!['even', 'plain'].includes(g)) fault('RG302', 'Stepped water is stepped by the rule "even" or "plain".', node.loc);
          const drops = a.map(wave => wave.push !== undefined || wave.lasts !== undefined ? wave :
            { x: wave.x, z: wave.z, start: wave.start, amplitude: wave.amplitude * 2, reach: Math.PI / wave.k });
          return target.map(part => ({ ...part, waves: [{ pool: { width, depth, speed: d, fade, ...(f !== 256 && { cells: f }), ...(g === 'plain' && { plain: true }) } }, ...drops] }));
        }
        case 'walled': {
          const [width, depth] = [a, b].map(value => typeof value === 'number' ? value : asNumber(value));
          if (target.some(part => part.waves?.[0]?.pool)) fault('RG302', 'Stepped water has its walls already.', node.loc);
          if (!target.every(part => part.waves?.some(wave => wave.start !== undefined))) fault('RG302', 'walled() follows waving() with a ripple(): only a ripple bounces off walls.', node.loc);
          if (target.some(part => part.walls)) fault('RG302', 'This water already has walls.', node.loc);
          if (![width, depth].every(side => side >= 0.01 && side <= 10_000)) fault('RG302', 'Walls stand 0.01m to 10000m apart.', node.loc);
          if (!Number.isInteger(c) || c < 1 || c > 3) fault('RG302', 'A ripple bounces 1 to 3 times.', node.loc);
          // A ring that bounces off a straight wall is the ring of a second drop as far behind the wall, so each
          // ripple gains the drops seen in the walls as in facing mirrors, up to `bounces` walls deep.
          const seen = (place, side, index) => index * side + (index & 1 ? -place : place);
          return target.map(part => ({ ...part, walls: [width, depth, c], waves: part.waves.flatMap(wave => {
            if (wave.start === undefined) return [wave];
            if (Math.abs(wave.x) > width / 2 || Math.abs(wave.z) > depth / 2) fault('RG302', 'A ripple starts between the walls.', node.loc);
            const drops = [];
            for (let across = -c; across <= c; across++) for (let along = -c; along <= c; along++) {
              if (Math.abs(across) + Math.abs(along) <= c) drops.push({ ...wave, x: seen(wave.x, width, across), z: seen(wave.z, depth, along) });
            }
            return drops;
          }) }));
        }
        case 'shaped': {
          if (!target.some(part => part.shapes?.some(shape => shape.name === a))) {
            const names = [...new Set(target.flatMap(part => part.shapes?.map(shape => shape.name) ?? []))];
            fault('RG430', `This mesh has no shape named ${a}.`, node.loc, [`Available shapes: ${names.join(', ') || 'none'}.`]);
          }
          if (!Number.isFinite(b) || b < -1 || b > 2) fault('RG302', 'A shape amount must be from -1 to 2.', node.loc);
          return shapeBase(target).map(part => morphPart(part, [[a, b]], true));
        }
        case 'skinned': {
          if (!Number.isFinite(b) || b < 0 || b > 1000) fault('RG302', 'The blend distance must be between 0m and 1000m.', node.loc);
          const skin = { joints: a.joints, blend: b, clips: [] };
          return transformed(target, point => point, true, normal => normal).map(part => ({ ...part, skin }));
        }
        case 'withShapeClip': {
          if (!/^[a-z][a-z0-9_-]{0,63}$/.test(a)) fault('RG308', 'A clip name must be lowercase letters, digits, - or _, starting with a letter.', node.loc);
          const clips = target.find(part => part.shapeClips)?.shapeClips ?? [];
          const clip = clips.find(entry => entry.name === a);
          if (clip?.tracks.some(track => track.shape === b)) fault('RG308', `The clip ${a} already keys the shape ${b}.`, node.loc);
          if (!clip && clips.length >= clipLimit) fault('RG302', `A mesh has up to ${clipLimit} shape clips.`, node.loc);
          const track = shapeTrack(target, b, c, d, node.loc);
          const next = clip ? clips.map(entry => entry === clip ? { ...clip, tracks: [...clip.tracks, track] } : entry) : [...clips, { name: a, tracks: [track] }];
          return target.map(part => ({ ...part, shapeClips: next }));
        }
        case 'withWeights':
          coordinateTools ??= tools.createGraphics();
          return tools.bindInfluences(target, a, fieldTools, coordinateTools, charge, fault, node.loc, b, weights);
        case 'withClip': {
          const skin = target[0].skin;
          if (!skin || target.some(part => part.skin !== skin)) fault('RG302', 'withClip() needs a mesh made by skinned().', node.loc);
          if (skin.rig) fault('RG302', 'withClip() cannot add a motion to an imported rig; it plays the clips of its file.', node.loc);
          if (!/^[a-z][a-z0-9_-]{0,63}$/.test(a)) fault('RG308', 'A clip name must be lowercase letters, digits, - or _, starting with a letter.', node.loc);
          if (skin.clips.some(clip => clip.name === a)) fault('RG308', `This mesh already has a clip named ${a}.`, node.loc);
          if (skin.clips.length >= clipLimit) fault('RG302', `A skinned mesh has up to ${clipLimit} clips.`, node.loc);
          const stray = b.keys.find(key => !skin.joints.some(joint => joint.name === key.joint));
          if (stray) fault('RG430', `The skeleton has no joint named ${stray.joint}.`, node.loc);
          if (c !== undefined && c !== 'portable' && c !== 'compact') {
            fault('RG308', 'GLB joint interpolation is "portable" or "compact".', node.loc);
          }
          const next = { ...skin, clips: [...skin.clips, { name: a, ...b, ...(c === 'compact' && { gltf: c }) }] };
          return target.map(part => ({ ...part, skin: next }));
        }
        case 'at':
          if ([a, b, c].some(coordinate => Math.abs(coordinate) > 10000)) fault('RG302', 'Mesh translation exceeds 10,000m.');
          return target.map(part => ({ ...part, center: part.center.map((coordinate, index) => coordinate + [a, b, c][index]) }));
        case 'rotate': {
          const [sx, sy, sz] = [a, b, c].map(angle => Math.sin(angle * Math.PI / 180));
          const [cx, cy, cz] = [a, b, c].map(angle => Math.cos(angle * Math.PI / 180));
          // Applied about the mesh origin in X, then Y, then Z order.
          const turn = ([x, y, z]) => {
            [y, z] = [y * cx - z * sx, y * sx + z * cx];
            [x, z] = [x * cy + z * sy, -x * sy + z * cy];
            return [x * cz - y * sz, x * sz + y * cz, z];
          };
          return transformed(target, turn, true, turn);
        }
        case 'subtract':
        case 'intersect':
        case 'union': {
          // A Boolean of a surface with holes has no defined inside, so open inputs are refused rather than guessed at.
          const closed = (polygons, what) => {
            const edges = new Map();
            const id = point => point.map(value => Math.round(value * 1e6)).join(',');
            for (const polygon of polygons) {
              const ids = polygon.map(id);
              ids.forEach((from, index) => {
                const to = ids[(index + 1) % ids.length];
                if (from === to) return;
                edges.set(`${from}>${to}`, (edges.get(`${from}>${to}`) ?? 0) + 1);
                edges.set(`${to}>${from}`, (edges.get(`${to}>${from}`) ?? 0) - 1);
              });
            }
            let open = 0;
            for (const count of edges.values()) if (count > 0) open += count;
            if (open) fault('RG302', `${what} is not a closed solid: ${open} of its edges ${open === 1 ? 'has' : 'have'} no matching face on the other side.`, node.loc);
            return polygons;
          };
          const other = closed(a.flatMap(part => partPolygons(part)), `The mesh given to ${node.name}`);
          target.forEach((part, index) => closed(partPolygons(part), part.key ? `Part "${part.key}"` : `Part ${index + 1} of this mesh`));
          const cut = part => {
            const { triangles, tooMany } = boolean(node.name, partPolygons(part), other);
            if (tooMany || triangles.length > 4096) fault('RG302', `This ${node.name} needs more than 4,096 faces in one part. Use simpler shapes.`, node.loc);
            return triangles;
          };
          if (node.name === 'union') {
            // The other mesh is fused into the first part; later parts lose what the fusion already covers.
            if (!target.length) return a;
            const [{ sides: _, polygons: __, uvs: ___, uvs1: _u1, placements: _maps, normals: ____, tangents: _t, ...first }, ...rest] = target;
            let fused = cut(target[0]);
            const parts = [];
            for (const part of rest) {
              const { sides: _s, polygons: _p, uvs: _u, uvs1: _u1, placements: _maps, normals: _n, tangents: _t, ...base } = part;
              const { triangles } = boolean('subtract', partPolygons(part), fused);
              if (triangles.length > 4096) fault('RG302', 'This union needs more than 4,096 faces in one part. Use simpler shapes.', node.loc);
              if (triangles.length) parts.push(solid(triangles, base));
            }
            return [solid(fused, first), ...parts];
          }
          const parts = target.flatMap(part => {
            const { sides: _, polygons: __, uvs: ___, uvs1: _u1, placements: _maps, normals: ____, tangents: _t, ...base } = part;
            const triangles = cut(part);
            return triangles.length ? [solid(triangles, base)] : [];
          });
          if (!parts.length) fault('RG302', `This ${node.name} leaves nothing of the mesh.`, node.loc);
          return parts;
        }
        case 'posed': {
          const stray = b.keys.find(key => !a.joints.some(joint => joint.name === key.joint));
          if (stray) fault('RG430', `The skeleton has no joint named ${stray.joint}.`, node.loc);
          if (!Number.isFinite(d) || d < 0 || d > 1000) fault('RG302', 'The blend distance must be between 0m and 1000m.', node.loc);
          return bent(target, a.joints, b, Number(c.n) / Number(c.d), d, node.loc);
        }
        case 'uvRegion': {
          if (!(a >= 0 && b >= 0 && c > 0 && d > 0 && a + c <= 1 && b + d <= 1)) {
            fault('RG302', 'A UV region needs positive width and height inside the unit square.', node.loc);
          }
          // Move the actual primary coordinates. Pieces sharing an atlas
          // can keep one material and one draw, including in a GLB.
          return target.map(({ wrapped, ...part }) => {
            let uv = part.uvs;
            if (!uv) {
              coordinateTools ??= tools.createGraphics();
              uv = coordinateTools.faces(part, true).map(face => face.primary ?? face.uvs);
            }
            const { sides, ...base } = part;
            const layout = { ...base, uvs: uv.map(face => face.map(([u, v]) => [a + c * u, b + d * v])) };
            return part.kind === 'solid' ? layout : solid(partPolygons(part), layout);
          });
        }
        case 'unwrapShade': {
          if (target.some(part => Object.entries(part.placements ?? {}).some(([key, value]) =>
            key !== 'shadeMap' && value.set === 1))) {
            fault('RG308', 'unwrapShade() would replace the second layout of another texture. Move it to set 0 first.', node.loc);
          }
          const layout = unwrap(target.map(partPolygons));
          if (!layout) fault('RG302', 'This mesh has too many flat regions for a single shade atlas.', node.loc);
          return target.map((part, index) => ({ ...part, uvs1: layout.uvs[index], placements: {
            ...part.placements, shadeMap: { set: 1, shift: [0, 0, 0, 1, 1], wrap: false },
          } }));
        }
        case 'placeTexture': {
          const channels = { color: 'texture', surface: 'surfaceMap', normal: 'normalMap', glow: 'glowMap', shade: 'shadeMap' };
          if (!Object.hasOwn(channels, a)) fault('RG308', 'A texture channel is color, normal, surface, glow or shade.', node.loc);
          const key = channels[a];
          if (!target.some(part => part[key])) fault('RG430', `The mesh has no ${a} texture to place.`, node.loc);
          if (![b, c, d, e].every(n => Number.isFinite(n) && Math.abs(n) <= 64) || !Number.isFinite(f)) {
            fault('RG302', 'Texture scales and offsets must be between -64 and 64, with a finite rotation.', node.loc);
          }
          if (![-1, 0, 1].includes(h)) fault('RG302', 'Texture set must be 0, 1 or -1 to keep the current layout.', node.loc);
          return target.map(part => {
            if (!part[key]) return part;
            const set = h < 0 ? part.placements?.[key]?.set ?? 0 : h;
            if (set && !part.uvs1) fault('RG308', 'Texture set 1 is absent. Create it with unwrapShade() or import a second layout.', node.loc);
            const placement = { set, shift: [d, e, (f % 360) * Math.PI / 180, b, c], wrap: g };
            const placed = { ...part, placements: { ...part.placements, [key]: placement } };
            // A new placement replaces any uniform normal-map scale.
            if (key === 'normalMap') delete placed.normalRepeat;
            return placed;
          });
        }
        case 'unwrap': {
          const solids = transformed(target, point => point, false, normal => normal);
          const layout = unwrap(solids.map(part => partPolygons(part)));
          if (!layout) fault('RG302', 'This mesh has too many flat regions to unwrap into one image.', node.loc);
          return solids.map(({ wrapped: _, uvs1: _u1, placements: _maps, ...part }, index) => ({ ...part, uvs: layout.uvs[index] }));
        }
        case 'simplify': {
          if (!Number.isFinite(a) || a <= 0 || a > 1) fault('RG302', 'The share of faces to keep must be above 0 and at most 1.', node.loc);
          if (!Number.isFinite(b) || b <= 0 || b > 1000) fault('RG302', 'The tolerance must be above 0m and at most 1000m.', node.loc);
          return target.map(part => {
            const { sides: _, polygons: __, uvs: ___, uvs1: _u1, placements: _maps, normals: ____, tangents: _t, ...base } = part;
            const polygons = partPolygons(part);
            const count = polygons.reduce((sum, polygon) => sum + polygon.length - 2, 0);
            if (count > 4096) fault('RG302', 'simplify() takes parts of up to 4,096 triangles.', node.loc);
            return solid(simplify(polygons, Math.max(4, Math.ceil(count * a)), b), base);
          });
        }
        case 'smooth':
          if (!Number.isFinite(a) || a <= 0 || a > 180) fault('RG302', 'The crease angle must be above 0° and at most 180°.', node.loc);
          return transformed(target, point => point).map(part => ({ ...part, smooth: a }));
        case 'scale':
          if ([a, b, c].some(factor => !Number.isFinite(factor) || factor < 0.001 || factor > 1000)) {
            fault('RG302', 'Scale factors must be between 0.001 and 1000.', node.loc);
          }
          return transformed(target, point => point.map((value, axis) => value * [a, b, c][axis]), true, normal => normal.map((value, axis) => value / [a, b, c][axis]));
        case 'quantized': {
          if (!(a > 0 && a <= 1)) fault('RG302', 'The GLB position tolerance must be above 0m and at most 1m.', node.loc);
          if (b !== 8 && b !== 16) fault('RG302', 'Quantized normals need either 8 or 16 bits.', node.loc);
          const quantization = { tolerance: a, normalBits: b };
          return target.map(part => ({ ...part, quantization }));
        }
        case 'vertexColors': {
          // Snapshot the color at each face corner, before any later transforms or skinning.
          // The material's new white tint lets identically finished parts share a draw.
          const seconds = asNumber(b || zero);
          if (!(seconds >= 0 && seconds <= 3600)) fault('RG302', 'Sample vertex colors between 0s and 3600s.', node.loc);
          if (!a && seconds) fault('RG302', 'Supply a color field before setting its sample time.', node.loc);
          const program = a && fieldTools.compile({ color: a }, node.loc);
          if (program?.code.some(([op]) => op === 'facing')) {
            fault('RG302', 'Vertex colors have no camera. Use a position, normal, time or UV instead of facing.', node.loc);
          }
          if (program) charge(Math.ceil(3 * triangleCount(target) * program.code.length / 32), node.loc);
          const read = program && fieldTools.sampler(program);
          coordinateTools ??= tools.createGraphics();
          return target.map(part => {
            const paint = [1, 3, 5].map(i => coordinateTools.linear[parseInt(part.color.slice(i, i + 2), 16)]);
            const colors = coordinateTools.faces(part, Boolean(read)).map((face, i) => face.points.map((p, j) => {
              const stored = part.colors?.[i][j];
              if (!read) return stored ? paint.map((v, c) => v * stored[c]) : paint;
              const [u, v] = (face.primary ?? face.uvs)[j];
              return read(u, v, seconds, p, face.normals?.[j] ?? face.normal).color;
            }));
            return { ...part, color: '#ffffff', colors };
          });
        }
        case 'withoutVertexColors':
          return target.map(({ colors, ...part }) => part);
        case 'withSurface': {
          const fields = fieldTools.compile(a, node.loc);
          return target.map(part => ({ ...part, fields, color: '#ffffff',
            material: part.material ?? { metallic: 0, roughness: 0.8, emissive: '#000000' } }));
        }
        case 'doubleSided':
          return target.map(({ doubleSided, ...part }) => a ? { ...part, doubleSided: true } : part);
        case 'castsShadow':
          return target.map(({ noShadow, ...part }) => a ? part : { ...part, noShadow: true });
        case 'paint': {
          const color = meshColor(a, node.loc);
          return target.map(part => ({ ...part, color }));
        }
        case 'material': {
          if (![a, b].every(value => Number.isFinite(value) && value >= 0 && value <= 1)) {
            fault('RG302', 'Metallic and roughness must be from 0 to 1.', node.loc);
          }
          if (!(d >= 0 && d <= 65504)) fault('RG302', 'Emissive strength must be from 0 to 65504.', node.loc);
          const emissive = meshColor(c, node.loc);
          return target.map(part => {
            const { emissiveStrength, ...layers } = part.material ?? {};
            return { ...part, material: { ...layers, metallic: a, roughness: b, emissive, ...(d !== 1 && { emissiveStrength: d }) } };
          });
        }
        case 'glass': {
          if (!(a >= 0 && a <= 1000)) fault('RG302', 'Use 0–1000m for glass thickness. A thickness of 0m gives a thin sheet.', node.loc);
          if (!(b >= 1 && b <= 4)) fault('RG302', 'Use an index of refraction from 1 to 4.', node.loc);
          const tint = meshColor(c, node.loc);
          if (!(d >= 0 && d <= 50000)) fault('RG302', 'Use 0–50000m for attenuation distance. At 0m, light travels without absorption.', node.loc);
          if (!(e >= 0 && e <= 1)) fault('RG302', 'Glass transmission must be from 0 to 1.', node.loc);
          if (!(f >= 0 && f <= 1)) fault('RG302', 'Glass dispersion must be from 0 to 1.', node.loc);
          if (a === 0 && (tint.toLowerCase() !== '#ffffff' || f)) fault('RG302', 'Absorption and dispersion need positive glass thickness.', node.loc);
          const settings = { thickness: a, ior: b, tint, distance: a ? d : 0, amount: e, dispersion: f };
          return target.map(part => {
            if (!e && !part.material?.glass) return part;
            if (part.material?.anisotropy && e) fault('RG302', 'Separate brushed reflections and refracting glass into different parts.', node.loc);
            if (part.material?.iridescence && e) fault('RG302', 'Separate thin-film interference and refracting glass into different parts.', node.loc);
            if (part.mirror && e) fault('RG302', 'Choose glass or a mirroring sheet on each part.', node.loc);
            const { glass, ...base } = part.material ?? { metallic: 0, roughness: 0, emissive: '#000000' };
            const color = !part.material && !part.texture && part.color === defaultColor ? '#ffffff' : part.color;
            return { ...part, color, material: e ? { ...base, glass: settings } : base };
          });
        }
        case 'brushed': {
          if (!(a >= 0 && a <= 1)) fault('RG302', 'Use a brush strength from 0 to 1.', node.loc);
          if (!Number.isFinite(b)) fault('RG302', 'Use a finite brush rotation.', node.loc);
          const layer = a ? { strength: a, rotation: (b % 360) * radians } : undefined;
          return target.map(part => {
            if (!layer && !part.material?.anisotropy) return part;
            if (layer && part.material?.glass) fault('RG302', 'Separate brushed reflections and refracting glass into different parts.', node.loc);
            const { anisotropy, ...base } = part.material ?? { metallic: 0, roughness: 0.8, emissive: '#000000' };
            return { ...part, material: layer ? { ...base, anisotropy: layer } : base };
          });
        }
        case 'iridescence': {
          if (!(a >= 0 && a <= 10000)) fault('RG302', 'Choose an iridescent film thickness from 0 to 10000 nanometers.', node.loc);
          if (!(b >= 1 && b <= 4)) fault('RG302', 'Choose a film index of refraction from 1 to 4.', node.loc);
          if (!(c >= 0 && c <= 1)) fault('RG302', 'Use an iridescence amount from 0 to 1.', node.loc);
          const layer = a && c ? { thicknessNm: a, ior: b, amount: c } : undefined;
          return target.map(part => {
            if (!layer && !part.material?.iridescence) return part;
            if (layer && part.material?.glass) fault('RG302', 'Separate thin-film interference and refracting glass into different parts.', node.loc);
            const { iridescence, ...base } = part.material ?? { metallic: 0, roughness: 0.8, emissive: '#000000' };
            return { ...part, material: layer ? { ...base, iridescence: layer } : base };
          });
        }
        case 'clearcoat': {
          if (![a, b].every(value => Number.isFinite(value) && value >= 0 && value <= 1)) {
            fault('RG302', 'Clear coat amount and roughness must be from 0 to 1.', node.loc);
          }
          return target.map(part => {
            if (!a && !part.material?.clearcoat) return part;
            const { clearcoat, clearcoatRoughness, ...base } = part.material ?? { metallic: 0, roughness: 0.8, emissive: '#000000' };
            return { ...part, material: a ? { ...base, clearcoat: a, clearcoatRoughness: b } : base };
          });
        }
        case 'opacity':
        case 'opacityPart': {
          // A see-through part lets what is behind it show; 1 makes it solid again.
          const amount = node.name === 'opacity' ? a : b;
          if (!Number.isFinite(amount) || amount <= 0 || amount > 1) fault('RG302', 'Opacity must be above 0 and at most 1.', node.loc);
          const set = ({ opacity, ...part }) => amount < 1 ? { ...part, opacity: amount } : part;
          if (node.name === 'opacity') return target.map(set);
          if (!validPartKey(a)) fault('RG430', 'Use a stable slash-separated key for a material override.', node.loc);
          if (!target.some(part => part.key === a)) {
            const keys = [...new Set(target.map(part => part.key).filter(Boolean))];
            fault('RG430', `Material override refers to missing mesh part ${a}.`, node.loc,
              [`Available keys: ${keys.slice(0, 16).join(', ') || 'none'}${keys.length > 16 ? ', …' : ''}.`]);
          }
          return target.map(part => part.key === a ? set(part) : part);
        }
        case 'namedPart':
          if (!validPartKey(a)) fault('RG430', 'Use a stable part key of up to 128 characters with slash-separated identifiers.', node.loc);
          if (target.some(part => part.key)) fault('RG430', 'Use .namespaceParts() to keep the keys on a named mesh.', node.loc);
          return target.map(part => ({ ...part, key: a }));
        case 'namespaceParts':
          if (!validPartKey(a)) fault('RG430', 'Use a stable prefix with slash-separated identifiers.', node.loc);
          return target.map(part => {
            if (!part.key) return part;
            const key = `${a}/${part.key}`;
            if (!validPartKey(key)) fault('RG430', 'The prefixed part key exceeds 128 characters.', node.loc);
            return { ...part, key };
          });
        case 'withTexture': return target.map(part => ({ ...part, color: '#ffffff', texture: a }));
        case 'smoothTextures': {
          const taps = a ?? 8, space = b ?? 'srgb';
          if (!Number.isInteger(taps) || taps < 1 || taps > 8 || (space !== 'srgb' && space !== 'linear')) {
            fault('RG302', 'smoothTextures() takes 1–8 taps and a blend space of "srgb" or "linear".', node.loc);
          }
          const setting = taps !== 8 || space === 'linear' ? { filter: { taps, linear: space === 'linear' } } : {};
          return target.map(({ filter, ...part }) => ({ ...part, soft: true, ...setting }));
        }
        case 'repeatTextures': {
          const up = b === 0 ? a : b;
          if (![a, up].every(count => Number.isFinite(count) && count > 0 && count <= 64)) fault('RG302', 'repeatTextures() takes counts above 0 and up to 64.', node.loc);
          return target.map(({ repeat, ...part }) => a === 1 && up === 1 ? part : { ...part, repeat: [a, up] });
        }
        case 'withSurfaceMap':
        case 'surfacePart':
        case 'withGlowMap':
        case 'glowPart':
        case 'withShadeMap':
        case 'shadePart': {
          const whole = node.name.startsWith('with');
          const map = whole ? a : b;
          if (!whole) {
            if (!validPartKey(a)) fault('RG430', 'Use a stable slash-separated key for a material override.', node.loc);
            if (!target.some(part => part.key === a)) {
              const keys = [...new Set(target.map(part => part.key).filter(Boolean))];
              fault('RG430', `Material override refers to missing mesh part ${a}.`, node.loc,
                [`Available keys: ${keys.slice(0, 16).join(', ') || 'none'}${keys.length > 16 ? ', …' : ''}.`]);
            }
          }
          // A map scales what material() set. Without material() the map decides alone: a surface map starts from
          // fully metallic and fully rough, a glow map from white.
          const mapped = /hade/.test(node.name) ? part => ({ ...part, shadeMap: map }) : /urface/.test(node.name)
            ? part => ({ ...part, surfaceMap: map, material: part.material ?? { metallic: 1, roughness: 1, emissive: '#000000' } })
            : part => ({ ...part, glowMap: map, material: !part.material ? { metallic: 0, roughness: 0.8, emissive: '#ffffff' }
              : part.material.emissive === '#000000' ? { ...part.material, emissive: '#ffffff' } : part.material });
          return target.map(part => whole || part.key === a ? mapped(part) : part);
        }
        case 'withNormalMap':
        case 'normalPart': {
          const [map, strength] = node.name === 'withNormalMap' ? [a, b] : [b, c];
          if (!Number.isFinite(strength) || strength < 0 || strength > 4) fault('RG302', 'A normal map strength must be from 0 to 4.', node.loc);
          if (node.name === 'withNormalMap') {
            if (!(c >= 1 && c <= 256)) fault('RG302', 'A normal map repeats from 1 to 256 times across the mesh.', node.loc);
            return target.map(({ normalRepeat, ...part }) => {
              const shift = part.placements?.normalMap?.shift;
              if (shift && shift.some((value, i) => i !== 2 && Math.abs(value * c) > 4096)) {
                fault('RG302', 'The repeated normal placement exceeds the GLB transform limit of 4096.', node.loc);
              }
              return { ...part, normalMap: map, normalScale: strength, ...(c !== 1 && { normalRepeat: c }) };
            });
          }
          if (!validPartKey(a)) fault('RG430', 'Use a stable slash-separated key for a material override.', node.loc);
          if (!target.some(part => part.key === a)) {
            const keys = [...new Set(target.map(part => part.key).filter(Boolean))];
            fault('RG430', `Material override refers to missing mesh part ${a}.`, node.loc,
              [`Available keys: ${keys.slice(0, 16).join(', ') || 'none'}${keys.length > 16 ? ', …' : ''}.`]);
          }
          return target.map(part => part.key === a ? { ...part, normalMap: map, normalScale: strength } : part);
        }
        case 'paintPart':
        case 'texturePart': {
          if (!validPartKey(a)) fault('RG430', 'Use a stable slash-separated key for a material override.', node.loc);
          const material = node.name === 'paintPart' ? { color: meshColor(b, node.loc) } : { color: '#ffffff', texture: b };
          if (!target.some(part => part.key === a)) {
            const keys = [...new Set(target.map(part => part.key).filter(Boolean))];
            const names = keys.slice(0, 16).join(', ');
            fault('RG430', `Material override refers to missing mesh part ${a}.`, node.loc,
              [`Available keys: ${names || 'none'}${keys.length > 16 ? ', …' : ''}.`]);
          }
          return target.map(part => part.key === a ? { ...part, ...material } : part);
        }
        case 'moveSocket': {
          if (!target.sockets.some(socket => socket.id === a)) fault('RG430', `Rig ${target.id} has no socket named ${a}.`, node.loc);
          const sockets = target.sockets.map(socket => socket.id === a ? { ...socket, position: [b.x, b.y, b.z] } : socket);
          return { ...target, sockets };
        }
        case 'motion':
          if (!a.length || a.length > 512 || a.some((key, index) => index > 0 && compare(a[index - 1].time, key.time) >= 0)) {
            fault('RG308', 'A motion track needs 1–512 keys with increasing times.', node.loc);
          }
          if (!['linear', 'smooth'].includes(b)) fault('RG308', 'Motion easing must be "linear" or "smooth".', node.loc);
          if (c !== 'shortest' && c !== 'unwrapped') {
            fault('RG308', 'Motion rotation must be "shortest" or "unwrapped".', node.loc);
          }
          return { ...target, keys: a, easing: b, rotation: c };
        case 'lit':
        case 'withLights':
        case 'withShadowMaps':
        case 'withShadows':
        case 'withGround':
        case 'withSkyImage':
        case 'underwater':
        case 'withFog':
        case 'withHaze':
        case 'withMist':
        case 'withLamp':
        case 'withSpot':
        case 'withPanel':
        case 'withPanelTrack':
        case 'withBloom':
        case 'graded':
          return lighting(node, target, values, clock);
        case 'rolled': return rolledView(target, a, node.loc);
        case 'tumbling': {
          if (!target.mesh) fault('RG308', 'tumbling() needs an object with a mesh, made by object3d().', node.loc);
          if (target.mesh[0]?.skin) fault('RG308', 'A skinned mesh cannot tumble.', node.loc);
          if (![a, b].every(rate => Math.abs(rate) <= 3600)) fault('RG308', 'An object tumbles by at most 3600 degrees a second.', node.loc);
          return { ...target, tumble: { pitch: a, roll: b } };
        }
        case 'floating': {
          if (!target.mesh) fault('RG308', 'floating() needs an object with a mesh, made by object3d().', node.loc);
          if (target.mesh[0]?.skin) fault('RG308', 'A skinned mesh cannot float.', node.loc);
          if (target.parent || a.parent) fault('RG308', 'A floating object and its water stand in the scene itself, not under a parent.', node.loc);
          const waves = a.mesh?.find(part => part.waves)?.waves;
          if (!waves) fault('RG308', 'floating() needs the object of a waving() mesh as its water.', node.loc);
          if (a.keys || a.pose.yaw || a.pose.tilt || a.pose.scale !== 1) fault('RG308', 'Water that carries a floating object stands still, unturned and at scale 1.', node.loc);
          if (!(b >= 0 && b <= 1)) fault('RG308', 'A floating object leans with the water by 0 to 1.', node.loc);
          if (!(c >= 0 && c <= 100)) fault('RG308', 'A floating object drifts down the water\'s slope by 0 to 100.', node.loc);
          if (c && target.keys) fault('RG308', 'A drifting object has no keyed motion of its own.', node.loc);
          if (!(d >= 0 && d <= 100)) fault('RG308', 'A drifting object turns toward the way it moves by 0 to 100.', node.loc);
          if (d && !c) fault('RG308', 'Only a drifting object turns: give floating() a drift above 0.', node.loc);
          return { ...target, float: { waves, at: a.pose.position, lean: b, ...(c && { drift: c }), ...(d && { turn: d }) } };
        }
        case 'shaping': {
          if (target.detail) fault('RG308', 'An object with keyed shapes cannot have levels of detail.', node.loc);
          if (target.shapingFrom) fault('RG308', 'This object already plays a shape clip.', node.loc);
          if (target.shaping?.some(track => track.shape === a)) fault('RG308', `This object already keys the shape ${a}.`, node.loc);
          return { ...target, shaping: [...target.shaping ?? [], shapeTrack(target.mesh ?? [], a, b, c, node.loc)] };
        }
        case 'playing': {
          const clips = target.mesh?.[0]?.skin?.clips;
          const moving = shapeClip(target.mesh, a);
          if (moving && target.detail) fault('RG308', 'An object with keyed shapes cannot have levels of detail.', node.loc);
          if (moving && !clips?.some(clip => clip.name === a)) {
            if (target.shaping) fault('RG308', 'This object already keys its shapes.', node.loc);
            return { ...target, shaping: moving.tracks, shapingFrom: b || zero,
              ...(moving.loop && { shapePeriod: moving.duration }) };
          }
          if (!clips) fault('RG308', 'playing() needs an object whose mesh was made by skinned() or has a clip from withShapeClip().', node.loc);
          if (!clips.some(clip => clip.name === a)) fault('RG430', `This mesh has no clip named ${a}. ${clips.length ? `It has ${clips.map(clip => clip.name).join(', ')}.` : 'It has no clips.'}`, node.loc);
          if (target.mesh.some(part => triangleCount([part]) > 4096) ||
              target.detail?.some(level => level.mesh.some(part => triangleCount([part]) > 4096))) {
            fault('RG302', 'A posed part can have up to 4,096 triangles.', node.loc);
          }
          return { ...target, play: { clip: a, from: b || zero } };
        }
        case 'blendClip':
        case 'crossfade': {
          const fade = node.name === 'crossfade';
          if (!target.play) fault('RG308', 'Start a skeletal clip with playing() before blending.', node.loc);
          if (target.detail && shapeClip(target.mesh, a)) fault('RG308', 'An object with keyed shapes cannot have levels of detail.', node.loc);
          if (target.play.blend) fault('RG308', 'An object can mix two skeletal clips at once.', node.loc);
          if (!target.mesh[0].skin.clips.some(clip => clip.name === a)) fault('RG430', `This mesh has no clip named ${a}.`, node.loc);
          if (fade && (c.n <= 0n || !(asNumber(c) > 0) || !Number.isFinite(asNumber(c)))) {
            fault('RG308', 'A crossfade needs a positive duration.', node.loc);
          }
          if (!fade && !(b >= 0 && b <= 1)) fault('RG308', 'The clip blend amount must be between 0 and 1.', node.loc);
          const blend = fade ? { clip: a, from: b, duration: c } : { clip: a, amount: b, from: c || zero };
          return { ...target, play: { ...target.play, blend } };
        }
        case 'withDetail': {
          if (!target.mesh) fault('RG308', 'withDetail() needs an object with a mesh, made by object3d().', node.loc);
          if (!matchesSkin(target.mesh[0]?.skin, b[0]?.skin)) {
            fault('RG308', 'Skinned detail levels need the same ordered joints, parents and rest transforms as the main mesh.', node.loc);
          }
          if (target.play && b.some(part => triangleCount([part]) > 4096)) {
            fault('RG302', 'A posed part can have up to 4,096 triangles.', node.loc);
          }
          if (target.shaping || target.play && (shapeClip(target.mesh, target.play.clip) ||
              target.play.blend && shapeClip(target.mesh, target.play.blend.clip))) {
            fault('RG308', 'An object with keyed shapes cannot have levels of detail.', node.loc);
          }
          if (!Number.isFinite(a) || a <= 0 || a > 50_000) fault('RG308', 'A level of detail starts at a distance above 0m and at most 50,000m.', node.loc);
          const detail = [...target.detail ?? [], { beyond: a, mesh: b }];
          if (detail.length > 4) fault('RG308', 'An object has up to 4 levels of detail.', node.loc);
          if (detail.length > 1 && a <= detail.at(-2).beyond) fault('RG308', 'Each level of detail must start further away than the one before.', node.loc);
          return { ...target, detail };
        }
        case 'withRig':
          if (node.target.type === 'Node3D' && !target.mesh) {
            fault('RG308', 'Attach a rigid rig to a mesh object with object3d().', node.loc);
          }
          if (node.target.type === 'Game' && target.kind) {
            fault('RG308', 'For an authored 3D game, attach rigid rigs to its mesh objects.', node.loc);
          }
          return { ...target, rig: a };
        case 'entity':
          if (target.binding.name !== a) fault('RG305', `Take has no entity binding named ${a}.`, node.loc, [`Available binding: ${target.binding.name}.`]);
          return target.binding;
        case 'hasObject':
          return target.format === 'riffglass.stage-take/1' && namesIn({ take: target }).has(a);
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
          for (const [i, [, , objects]] of target.samples.entries()) {
            charge(objects.length, node.loc);
            const row = objects.find(([name]) => name === a);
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
          const entries = target.events.filter(event => event.id === id).map(event => Object.fromEntries([
            ...recorded.fields.map(({ name, type }) => [name, payload(event.fields[name], type, false)]),
            ['time', tickTime(event.tick, target.tickRate)],
          ]));
          return { name, entries, candidates: entries };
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
        case 'retime': {
          if (a < 1 || b < 1 || a > 100_000 || b > 100_000) {
            fault('RG307', 'Retiming needs positive integer terms no larger than 100,000.');
          }
          const ratio = fraction(BigInt(a), BigInt(b));
          const speed = mul(target.speed ?? one, ratio);
          if (compare(speed, fraction(1n, 20n)) < 0 || compare(speed, fraction(20n)) > 0) {
            fault('RG307', 'Combined clip speed must be between 1/20× and 20×.');
          }
          return { ...target, speed, duration: div(target.duration, ratio) };
        }
      }
    }

    function expr(node, locals) {
      charge(1, node.loc);
      let result;
      try {
        switch (node.kind) {
          case 'string':
          case 'bool':
          case 'literal': result = node.value; break;
          case 'number':
            result = decimalTypes.includes(node.type) ? decimal(node.value) : Number(node.value);
            if (node.unit === 'ms') result = div(result, fraction(1000n));
            break;
          case 'name':
            result = node.binding ? value(node.binding) : locals[node.name];
            if (privateLists && Array.isArray(result)) privateLists.delete(result);
            break;
          case 'list': result = node.items.map(item => expr(item, locals)); break;
          case 'lambda': result = item => expr(node.body, Object.assign(child(locals), { [node.name]: item })); break;
          case 'field': result = expr(node.target, locals)[node.name]; break;
          case 'unary': {
            const operand = expr(node.value, locals);
            result = node.op === '!' ? !operand : node.type === 'Time' ? neg(operand) : -operand;
            break;
          }
          case 'binary': {
            const left = expr(node.left, locals);
            if ((node.op === '&&' && !left) || (node.op === '||' && left)) return left;
            result = calculate(node, left, expr(node.right, locals), cost => charge(cost, node.loc));
            break;
          }
          case 'call': {
            const values = args(node, locals);
            result = node.builtin ? builtin(node.builtin, values, node.loc) : invoke(node.binding, values);
            // A mesh that a built-in makes is paid for like one an operation works on.
            if (node.builtin && node.type === 'Mesh' && Array.isArray(result)) meshCharge(result, node.loc);
            break;
          }
          case 'method':
            result = node.variant ? { variant: node.variant, values: args(node, locals) } : method(node, expr(node.target, locals), args(node, locals));
            break;
        }
        if (node.component) result = { variant: node.component, values: [result] };
        if (typeof result === 'number' && (!Number.isFinite(result) || (node.type === 'Int' && !Number.isSafeInteger(result)))) {
          fault('RG301', 'Arithmetic result is out of range or divides by zero.');
        }
        return result;
      } catch (error) {
        if (error.code?.startsWith('RG') && !error.location) error.location = node.loc;
        throw error;
      }
    }

    return {
      evaluate(id) { begin(500_000); return value(id); },
      stepRule(id, values, emit) { begin(20_000); invoke(id, values, emit); },
      stepSystem(id, state, input, emit) { begin(20_000); return invoke(id, [state, input], emit); },
      migrateState(id, state) { begin(20_000); return invoke(id, [state]); },
      layout(id, state) { begin(120_000); return invoke(id, [state]); },
      wording,
      schemas: [...plans]
        .filter(([, decl]) => decl.kind === 'event')
        .map(([id]) => ({ id, fields: schema(id) })),
    };
  }

  // The same logical inputs feed keyboard play, controller recordings,
  // imported command scripts, the debugger and the JavaScript interface.
  // Positive X is right, positive Y is forward/up.
  function gameControls(input) {
    const controls = {};
    for (const key of ['up', 'down', 'left', 'right', 'action']) controls[key] = Boolean(input?.[key]);
    function read(positive, negative, axis) {
      if (controls[positive] || controls[negative]) return Number(controls[positive]) - Number(controls[negative]);
      const value = Math.round((input?.axes?.[axis] ?? 0) * 1000) / 1000 || 0;
      if (value) controls[value > 0 ? positive : negative] = true;
      return value;
    }
    controls.axisX = read('right', 'left', 0);
    controls.axisY = read('up', 'down', 1);
    return controls;
  }

  // Live cues and continuous film tracks share the same listener.
  function soundAt({ eye, target, roll }, [x, y, z], radius, volume = 1) {
    const [dx, dy, dz] = [x - eye[0], y - eye[1], z - eye[2]];
    const distance = Math.hypot(dx, dy, dz);
    const ahead = target.map((value, axis) => value - eye[axis]);
    const right = Math.abs(ahead[1] / Math.hypot(...ahead)) > 0.999999 ?
      [-ahead[1], ahead[0], 0] : [-ahead[2], 0, ahead[0]];
    if (roll) {
      // The listener turns with cameraBasis(). Preserve the length of the unnormalized right axis.
      const [a, b, c] = right;
      const [x, y, z] = ahead;
      const cosine = Math.cos(roll * radians), sine = Math.sin(roll * radians) / Math.hypot(...ahead);
      right[0] = a * cosine + (b * z - c * y) * sine;
      right[1] = b * cosine + (c * x - a * z) * sine;
      right[2] = c * cosine + (a * y - b * x) * sine;
    }
    const pan = distance > 0 ? (dx * right[0] + dy * right[1] + dz * right[2]) / (Math.hypot(...right) * distance) : 0;
    const gain = volume * Math.max(0, 1 - distance / radius);
    return { gain, pan: Math.max(-1, Math.min(1, pan)) };
  }

  function makeAuthoredGame(game, evaluator, saved, legacy = false) {
    const stage = game.kind === 'stage';
    if (!Number.isSafeInteger(game.tickRate) || game.tickRate < 1 || game.tickRate > 120) fault('RG302', 'A game needs a tick rate of 1–120 Hz.');
    if (!stage && (game.width < 2 || game.width > 64 || game.height < 2 || game.height > 64)) {
      fault('RG302', 'A grid game needs 2–64 cells per axis.');
    }
    let state = saved?.state ?? game.initial;
    let tick = saved?.tick ?? 0;
    let events = [];
    let cues = [];
    function overlay(state) {
      const hud = game.hud && evaluator.layout(game.hud, state);
      if (hud?.length > 64) fault('RG302', 'A HUD holds up to 64 items.');
      const result = game.result && evaluator.layout(game.result, state).values[0];
      return { ...(hud && { hud }), ...(result && { result }) };
    }
    function draw(state, time) {
      const layout = evaluator.layout(game.draw, state);
      if (stage) return { scene: sampleScene(layout, time, undefined, undefined, false, false, legacy), ...overlay(state) };
      const tiles = layout;
      if (tiles.length > 8_192 || tiles.some(({ x, y }) => x < 0 || x >= game.width || y < 0 || y >= game.height)) {
        fault('RG302', 'A grid frame must contain at most 8192 tiles inside the board.');
      }
      return { tiles, ...overlay(state) };
    }
    // Music is a function of the state alone, and each layer loops on a clock counted from its start tick, so a
    // restored save or a replay resumes every layer in the phase it had.
    function score(state, at) {
      if (!game.music) return {};
      const music = evaluator.layout(game.music, state);
      if (music.length > 4 || new Set(music.map(layer => layer.id)).size !== music.length) {
        fault('RG425', 'Game music holds up to 4 layers, each a different sound.');
      }
      for (const layer of music) {
        if (layer.samples < 12_000) fault('RG425', 'A music layer loops a sound of at least 0.25 seconds.');
        if (layer.start > at) fault('RG425', 'A music layer cannot start after the current tick.');
      }
      return { music: music.map(({ id, gain, start }) => ({ id, gain, start })) };
    }
    let layout = { ...draw(state, tickTime(tick, game.tickRate)), ...score(state, tick) };
    const snapshot = () => ({ state, tick, ...layout, events, ...(cues.length && { cues }) });
    function step(input) {
      if (tick === Number.MAX_SAFE_INTEGER) fault('RG302', 'The game has reached its last supported tick.');
      const nextEvents = [];
      const requestedCues = [];
      const pointer = input?.pointer;
      const controls = {
        tick: tick + 1, ...gameControls(input),
        pointing: !!pointer,
        pointerX: pointer?.x ?? 0, pointerY: pointer?.y ?? 0,
        pointerDown: pointer?.phase === 'press' || pointer?.phase === 'hold',
        pointerPressed: pointer?.phase === 'press',
      };
      const nextTime = tickTime(controls.tick, game.tickRate);
      if (stage) Object.assign(controls, { time: nextTime, dt: tickTime(1, game.tickRate) });
      const next = evaluator.stepSystem(game.step, state, controls, (id, values, sound, loc) => {
        if (sound) {
          if (requestedCues.length >= 32) fault('RG425', 'A game tick can play at most 32 sounds.', loc);
          requestedCues.push({ id, values, sound, loc });
          return;
        }
        if (nextEvents.length >= 256) fault('RG303', 'A game tick can emit at most 256 events.');
        const schema = evaluator.schemas.find(entry => entry.id === id);
        const fields = Object.fromEntries(schema.fields.map(({ name, type }, index) => [name, payload(values[index], type, true)]));
        nextEvents.push({ id, tick: controls.tick, sequence: nextEvents.length, fields });
      });
      // Commit the tick only after the authored layout also succeeds.
      const nextLayout = { ...draw(next, nextTime), ...score(next, controls.tick) };
      const nextCues = requestedCues.map(({ id, values, sound, loc }) => {
        let [, gain, pan] = values;
        const channel = values[sound === 'playSoundAt' ? 4 : 3];
        if (!['effects', 'music', 'voice'].includes(channel)) fault('RG425', 'A sound plays on the effects, music or voice channel.', loc);
        if (sound === 'playSoundAt') {
          const [, { x, y, z }, radius, volume] = values;
          if (radius < 0.01 || radius > 20_000) fault('RG425', 'An audible radius must be between 0.01m and 20000m.', loc);
          if (volume < 0 || volume > 4) fault('RG425', 'Sound gain must be between 0 and 4.', loc);
          ({ gain, pan } = soundAt(nextLayout.scene.view, [x, y, z], radius, volume));
        }
        if (!Number.isFinite(gain) || gain < 0 || gain > 4 || !Number.isFinite(pan) || pan < -1 || pan > 1) {
          fault('RG425', 'Sound gain must be between 0 and 4 and pan between -1 and 1.', loc);
        }
        return { id, tick: controls.tick, gain, pan, ...(channel !== 'effects' && { channel }) };
      });
      state = next;
      layout = nextLayout;
      tick = controls.tick;
      events = nextEvents;
      cues = nextCues;
      return snapshot();
    }
    return { snapshot, step };
  }

  const idle = [0, 0, 0];
  function makeRace(game, evaluator) {
    let tick = 0;
    let x = 0;
    let z = 0;
    let next = 1;
    let finishTick = null;
    // Forward and sideways speed in millimetres per second. The rover gathers and sheds speed instead of jumping to it.
    let speed = 0;
    let drift = 0;
    const { course, tickRate } = game;
    const toward = (value, target, rate) => value < target ? Math.min(target, value + rate) : Math.max(target, value - rate);
    const binding = { name: 'Scout', id: `${game.id}/scout` };
    const events = [];
    const samples = [[0, 0, 0]];
    const inputs = [];
    const checkpoints = [];
    const extent = Math.max(...game.gameMesh.map(({ center, size }) => Math.abs(center[0]) + size[0] / 2));
    const halfWidth = Math.max(0, Math.floor(course.width / 2 - extent * 1000 - 90));
    const snapshot = () => ({ tick, x, z, next, finishTick, speed });
    const hashState = () => {
      let hash = 2166136261;
      for (const value of [tick, x, z, next, finishTick ?? 0, events.length, speed, drift]) {
        hash = Math.imul(hash ^ value, 16777619) >>> 0;
      }
      return hash.toString(16).padStart(8, '0');
    };

    function step(input = idle) {
      if (tick >= 72_000) return snapshot();
      const [throttle, steer, boost] = input;
      tick++;
      inputs.push([...input]);
      if (finishTick === null) {
        // Full throttle reaches 3 m/s in half a second (1 s to 6 m/s boosted); letting go or reversing sheds speed faster than that.
        const wanted = throttle * (boost ? 6 : 3);
        const slowing = Math.abs(wanted) < Math.abs(speed) || wanted * speed < 0;
        speed = toward(speed, wanted, Math.round((slowing ? 9000 : 6000) / tickRate));
        drift = toward(drift, Math.round(steer * 2.4), Math.round(16_000 / tickRate));
        const dx = Math.round(drift / tickRate);
        const dz = Math.round(speed / tickRate);
        const side = x + dx;
        x = Math.max(-halfWidth, Math.min(halfWidth, side));
        if (x !== side) drift = 0;
        const proposed = Math.max(0, Math.min(course.finish, z + dz));
        const blocked = course.obstacles.some(([ox, oz]) =>
          Math.abs(ox - x) < 340 + extent * 1000 && Math.abs(oz - proposed) < 510);
        const previous = z;
        if (!blocked) z = proposed;
        // A crate or either end of the course stops the rover dead.
        if (blocked || proposed !== previous + dz) speed = 0;
        for (const [index, gate] of course.gates.entries()) {
          if (previous >= gate || z < gate) continue;
          evaluator.stepRule(game.trigger, [binding.id, index + 1, next], (id, fields) => {
            const schema = evaluator.schemas.find(entry => entry.id === id);
            events.push({
              id, tick, sequence: events.length,
              fields: Object.fromEntries(schema.fields.map(({ name, type }, field) => [
                name, payload(fields[field], type, true),
              ])),
            });
          });
          if (next === index + 1) next++;
        }
        if (z === course.finish && next === course.gates.length + 1) finishTick = tick;
      }
      samples.push([x, z, steer]);
      if (tick % tickRate === 0) checkpoints.push([tick, hashState()]);
      return snapshot();
    }

    function take() {
      const { meshes: [mesh, gameMesh, arch], textures } = packTextureMeshes([game.mesh, game.gameMesh, game.arch]);
      return {
        format: 'riffglass.take/1', game: game.id, version: game.version, tickRate, startTick: 0, endTick: tick,
        binding, schemas: evaluator.schemas, samples: samples.map(row => [...row]), events: events.map(event => ({ ...event })),
        ...(game.rig && { rigs: [{ name: binding.name, channels: rigChannels('riffglass.take/1'), rig: game.rig }] }),
        scene: { mesh, gameMesh, arch, course: game.course }, ...(textures && { textures }),
      };
    }

    function replay() {
      return {
        format: 'riffglass.replay/1', game: game.id, version: game.version, tickRate,
        inputs: inputs.map(row => [...row]), checkpoints: [...checkpoints], final: [tick, hashState()],
      };
    }

    return { step, snapshot, take, replay, hashState, events };
  }

  function firstAfter(items, within) {
    let low = 0;
    let high = items.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (within(items[middle])) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  function soundRecipe(sound) {
    if (sound.kind === 'resonance') return {
      samples: Number(ceil(mul(sound.duration, fraction(48_000n)))),
      made: { kind: 'resonance', hz: sound.hz, modes: sound.modes, attack: sound.attack, release: sound.release },
    };
    if (sound.kind === 'noiseBand') return {
      samples: Number(ceil(mul(sound.duration, fraction(48_000n)))),
      made: { kind: 'noiseBand', hz: sound.hz, endHz: sound.endHz, q: sound.q,
        seed: sound.seed, attack: sound.attack, release: sound.release },
    };
    if (sound.kind === 'tone') return {
      samples: Number(ceil(mul(sound.duration, fraction(48_000n)))),
      made: { kind: 'tone', hz: sound.hz, endHz: sound.endHz, duration: asNumber(sound.duration) },
    };
    if (sound.kind === 'tune') return {
      samples: sound.samples, made: { kind: 'tune', tempo: sound.tempo, notes: sound.notes, wave: sound.wave },
    };
    return { samples: sound.samples };
  }

  // A game plays its own simulation. Only film hosts need the timeline.
  const timeline = tools.createTimeline?.({
    fraction, zero, one, add, sub, mul, div, ceil, compare, asNumber, show, tickTime, firstAfter, fault,
    actorAt, blendCamera, blendView, fieldClock, meshFields, mixTilt, normalizedYaw, playbackPose, posedObject, rotated, rotation, rolledView, visualSpin,
    allShapes, recordedAction, sampleKeys, samplePanel, sampleScene, sampleViews, visibleObject, shapeFrame, wavedMesh, maxSubtitleCues, subtitleTrack, soundRecipe,
    cameraBasis: view => (coordinateTools ??= tools.createGraphics()).cameraBasis(view),
    curveTools, easings, soundAt, synthesizeSound: tools.synthesizeSound,
  });
  return { createEvaluator, soundRecipe, fieldTools, rotation, rotated, basisTurn, makeRace, makeAuthoredGame, gameControls, timeline, sampleScene, samplePose, validRigidRig, sameRigidRig, rigChannels, validPartKey,
    packTextureMeshes, hydrateTextureMeshes, validSceneMeshes, reflectionProblem, triangleCount, prepareSkin: actorAt?.prepare, mapNames, shapeAmount, shapeSlope, maxSubtitleCues, subtitleCue, subtitleTrack,
    fraction, decimal, zero, one, add, sub, mul, div, asNumber, show, compare, ceil, frameTime, tickTime, random };
}

function createTimeline({
  fraction, zero, one, add, sub, mul, div, ceil, compare, asNumber, show, tickTime, firstAfter, fault,
  actorAt, blendCamera, blendView, fieldClock, meshFields, mixTilt, normalizedYaw, playbackPose, posedObject, rotated, rotation, rolledView, visualSpin,
  allShapes, recordedAction, sampleKeys, samplePanel, sampleScene, sampleViews, visibleObject, shapeFrame, wavedMesh, maxSubtitleCues, subtitleTrack, soundRecipe,
  curveTools, easings, cameraBasis, soundAt, synthesizeSound,
}) {
  return function timeline(clips, { spend } = {}) {
    const raceScenes = new WeakMap();
    // A film can have thousands of cues. Keep at most 16 synthesized sounds (24 MiB)
    // and make the samples only when a requested audio range actually touches them.
    const scoreMedia = new WeakMap();
    const voices = new Map();
    function filmSound(sound) {
      if (scoreMedia.has(sound)) return scoreMedia.get(sound);
      const { samples, made } = soundRecipe(sound);
      const pcm = sound.pcm && new DataView(sound.pcm.buffer, sound.pcm.byteOffset, sound.pcm.byteLength);
      const media = {
        id: sound.id, sampleRate: 48_000, samples,
        audio(index, channel) {
          if (index < 0 || index >= samples) return 0;
          if (pcm) return pcm.getInt16(4 * index + 2 * channel, true) / 32768;
          let mono = voices.get(sound);
          if (!mono) {
            if (voices.size === 16) voices.delete(voices.keys().next().value);
            spend?.(Math.ceil(samples / 96));
            mono = synthesizeSound(made, samples);
            voices.set(sound, mono);
          }
          return mono[index] / 32768;
        },
      };
      scoreMedia.set(sound, media);
      return media;
    }
    const audio = [];
    const emitters = [];
    const cueSegments = [];
    const subtitleSegments = [];
    const shots = [];
    const buses = new Map();
    let nodes = 0;
    let layers = 0;
    const minimum = (a, b) => compare(a, b) <= 0 ? a : b;
    const maximum = (a, b) => compare(a, b) >= 0 ? a : b;
    const track = (origin = zero, audible = true, layerDepth = 0, visible = true) => ({
      origin, audible, visible, layerDepth, duration: zero, segments: [], overlays: [],
    });
    const playhead = output => add(output.origin, output.duration);

    function registerBus(bus, location) {
      const entry = bus ?? { name: 'direct', gain: 1, pan: 0 };
      const previous = buses.get(entry.name);
      if (previous) {
        if (previous.gain !== entry.gain || previous.pan !== entry.pan) {
          fault('RG440', `Audio bus ${entry.name} has conflicting fader settings.`, location);
        }
      } else {
        // Budget sixteen authored faders plus the implicit direct route.
        if (entry.name !== 'direct' && buses.size - Number(buses.has('direct')) >= 16) {
          fault('RG440', 'A film supports at most sixteen named audio buses.', location);
        }
        buses.set(entry.name, entry);
      }
    }

    function addAudio(output, media, at, from, until, speed, mix, gain = 1, pan = 0, origin = from) {
      if (!output.audible || !media.samples || !gain) return;
      const first = maximum(from, at);
      const last = minimum(until, add(at, tickTime(media.samples, media.sampleRate)));
      if (compare(first, last) >= 0) return;
      const start = add(playhead(output), div(sub(first, origin), speed));
      if (audio.length >= 16_384) fault('RG307', 'The composition exceeds its audio segment budget.');
      registerBus(mix.bus, mix.location);
      audio.push({
        media, start, end: add(start, div(sub(last, first), speed)), sourceStart: sub(first, at), speed, gain, pan, envelopes: mix.envelopes, bus: mix.bus,
      });
      if (mix.emitter) emitters.push({ event: audio.at(-1), output, ...mix.emitter });
    }

    function flatten(output, clip, from, until, outerSpeed, caption, typography, depth, mix) {
      spend?.(1);
      // A loop can score thousands of beats on one shot. Consume consecutive
      // sound wrappers iteratively, keeping individual retimes, routes and trims.
      while (clip.kind === 'narration' || clip.kind === 'score') {
        if (++nodes > 100_000 || depth > 64) fault('RG307', 'The composition exceeds its nesting or segment budget.');
        const ratio = clip.speed ?? one;
        outerSpeed = mul(outerSpeed, ratio);
        from = mul(from, ratio);
        until = mul(until, ratio);
        caption ??= clip.caption;
        typography ??= clip.typography;
        const media = clip.kind === 'score' ? filmSound(clip.media) : clip.media;
        const route = clip.bus ? { ...mix, bus: clip.bus, location: clip.loc } : mix;
        addAudio(output, media, clip.at, from, until, outerSpeed,
          clip.emitter ? { ...route, emitter: clip.emitter } : route, clip.gain, clip.pan);
        clip = clip.clip;
      }
      if (++nodes > 100_000 || depth > 64) fault('RG307', 'The composition exceeds its nesting or segment budget.');
      const speed = clip.speed ?? one;
      const effectiveSpeed = mul(outerSpeed, speed);
      const sourceStart = mul(from, speed);
      const sourceEnd = mul(until, speed);
      const inheritedCaption = caption ?? clip.caption;
      const style = clip.typography ?? typography;
      if (clip.kind === 'subtitled') {
        if (output.visible) {
          const startIndex = firstAfter(clip.cues, cue => compare(add(cue.end, clip.at), sourceStart) <= 0);
          for (let index = startIndex; index < clip.cues.length; index++) {
            const cue = clip.cues[index];
            const at = add(cue.start, clip.at);
            if (compare(at, sourceEnd) >= 0) break;
            if (subtitleSegments.length === maxSubtitleCues) fault('RG439', 'The film exceeds its 4096 cue subtitle budget.', clip.loc);
            const time = edge => add(playhead(output), div(sub(edge, sourceStart), effectiveSpeed));
            subtitleSegments.push({ start: time(maximum(sourceStart, at)), end: time(minimum(sourceEnd, add(cue.end, clip.at))),
              text: cue.text, burn: clip.burn, typography: style });
          }
        }
        flatten(output, clip.clip, sourceStart, sourceEnd, effectiveSpeed, inheritedCaption, style, depth + 1, mix);
        return;
      }
      if (clip.kind === 'shot') {
        const start = playhead(output);
        flatten(output, clip.clip, sourceStart, sourceEnd, effectiveSpeed, inheritedCaption, style, depth + 1, mix);
        // Only the part that survives outer trims is the shot. A name on a layer above the picture marks the time it covers.
        if (output.visible && compare(start, playhead(output)) < 0) {
          if (shots.some(({ name }) => name === clip.name)) fault('RG308', `The film has more than one shot named ${clip.name}.`, clip.loc);
          if (shots.length === 256) fault('RG308', 'A film names at most 256 shots.', clip.loc);
          shots.push({ name: clip.name, start, end: playhead(output) });
        }
        return;
      }
      if (clip.kind === 'trim') {
        flatten(output, clip.clip, add(clip.start, sourceStart), add(clip.start, sourceEnd), effectiveSpeed, inheritedCaption, style, depth + 1, mix);
        return;
      }
      if (clip.kind === 'audio-route') {
        flatten(output, clip.clip, sourceStart, sourceEnd, effectiveSpeed, inheritedCaption, style, depth + 1,
          { ...mix, bus: clip.bus, location: clip.loc });
        return;
      }
      if (clip.kind === 'audio-gain' || clip.kind === 'audio-automation') {
        const start = sub(playhead(output), div(sourceStart, effectiveSpeed));
        const volume = clip.keys ? { keys: clip.keys.map(key => ({ ...key, time: add(start, div(key.time, effectiveSpeed)) })) } : {
          start, end: add(start, div(clip.clip.duration, effectiveSpeed)), gain: clip.gain,
          fadeIn: div(clip.fadeIn, effectiveSpeed), fadeOut: div(clip.fadeOut, effectiveSpeed),
        };
        flatten(output, clip.clip, sourceStart, sourceEnd, effectiveSpeed, inheritedCaption, style, depth + 1,
          { ...mix, envelopes: [...mix.envelopes, volume] });
        return;
      }
      if (clip.kind === 'layered') {
        const outset = output.duration;
        flatten(output, clip.clip, sourceStart, sourceEnd, effectiveSpeed, inheritedCaption, style, depth + 1, mix);
        const first = maximum(sourceStart, clip.at);
        const last = minimum(sourceEnd, add(clip.at, clip.overlay.duration));
        if (compare(first, last) >= 0 || !clip.opacity && !clip.sound) return;
        if (++layers > 1024 || output.layerDepth >= 8) fault('RG307', 'The composition exceeds its overlay budget.');
        const start = add(outset, div(sub(first, sourceStart), effectiveSpeed));
        const branch = track(add(output.origin, start), output.audible && clip.sound, output.layerDepth + 1, output.visible && Boolean(clip.opacity));
        flatten(branch, clip.overlay, sub(first, clip.at), sub(last, clip.at), effectiveSpeed, undefined, style, depth + 1, mix);
        output.overlays.push({
          start, end: add(start, branch.duration), track: branch, opacity: clip.opacity, rectangle: clip.rectangle,
          fadeStart: sub(start, div(sub(first, clip.at), effectiveSpeed)), fade: div(clip.fade, effectiveSpeed),
          ...(clip.mask && { mask: clip.mask }),
        });
        return;
      }
      if (clip.kind === 'composition') {
        let childStart = zero;
        for (const child of clip.clips) {
          const childEnd = add(childStart, child.duration);
          const first = maximum(sourceStart, childStart);
          const last = minimum(sourceEnd, childEnd);
          if (compare(first, last) < 0) {
            flatten(output, child, sub(first, childStart), sub(last, childStart), effectiveSpeed, inheritedCaption, style, depth + 1, mix);
          }
          if (compare(childEnd, sourceEnd) >= 0) break;
          childStart = childEnd;
        }
        return;
      }

      const outputDuration = div(sub(until, from), outerSpeed);
      const leaf = { ...clip, duration: outputDuration, caption: inheritedCaption, ...(style && { typography: style }) };
      if (clip.kind === 'take') {
        leaf.start = add(clip.start, sourceStart);
        leaf.end = add(clip.start, sourceEnd);
        leaf.speed = effectiveSpeed;
        if (clip.take.format === 'riffglass.take/1') {
          if (!raceScenes.has(clip.take)) {
            const mesh = clip.bindings?.get(clip.take.binding.name)?.mesh ?? clip.take.scene.mesh;
            raceScenes.set(clip.take, { ...clip.take.scene, mesh, view: 'chase' });
          }
          leaf.raceScene = raceScenes.get(clip.take);
        }
        if (output.audible && clip.take.audio) {
          const { cues, sounds, longest, music } = clip.take.audio;
          music.forEach(({ tick, layers }, index) => {
            const from = maximum(leaf.start, tickTime(tick, clip.take.tickRate));
            const until = index + 1 < music.length ? minimum(leaf.end, tickTime(music[index + 1].tick, clip.take.tickRate)) : leaf.end;
            if (compare(from, until) >= 0) return;
            for (const layer of layers) {
              const sound = sounds.get(layer.id);
              const length = tickTime(sound.samples, 48_000);
              const origin = tickTime(layer.start, clip.take.tickRate);
              // Whole loops since the layer started; the first one heard begins at or before this stretch.
              const { n, d } = div(sub(from, origin), length);
              for (let at = add(origin, mul(fraction(n / d), length)); compare(at, until) < 0; at = add(at, length)) {
                addAudio(output, sound, at, from, until, effectiveSpeed, mix, layer.gain, 0, leaf.start);
              }
            }
          });
          const tickRate = clip.take.tickRate;
          const cutoff = sub(leaf.start, tickTime(longest, 48_000));
          const first = firstAfter(cues, cue => compare(tickTime(cue.tick, tickRate), cutoff) <= 0);
          for (let index = first; index < cues.length; index++) {
            const cue = cues[index];
            const at = tickTime(cue.tick, tickRate);
            if (compare(at, leaf.end) >= 0) break;
            addAudio(output, sounds.get(cue.id), at,
              leaf.start, leaf.end, effectiveSpeed, mix, cue.gain, cue.pan);
          }
        } else if (output.audible) {
          registerBus(mix.bus, mix.location);
          cueSegments.push({ clip: leaf, start: playhead(output), envelopes: mix.envelopes, bus: mix.bus });
        }
      } else if (['footage', 'imageSequence', 'still', 'scene3d'].includes(clip.kind)) {
        leaf.start = sourceStart;
        leaf.speed = effectiveSpeed;
        if (clip.kind === 'footage' && clip.sound) addAudio(output, clip.media, zero, sourceStart, sourceEnd, effectiveSpeed, mix);
      } else {
        const sourceDuration = mul(clip.duration, speed);
        leaf.progressOffset = div(sourceStart, sourceDuration);
        leaf.progressRate = div(effectiveSpeed, sourceDuration);
      }
      if (clip.lens) {
        // Validate the final view, including a replacement camera and the part of a take left by a trim.
        const view = clip.viewKeys?.[0].view ?? clip.view ?? clip.scene?.view;
        let perspective = view?.mode === 'perspective';
        if (!view) {
          const { tickRate, startTick, samples } = clip.take;
          const ticks = time => mul(time, fraction(BigInt(tickRate)));
          const { n, d } = ticks(leaf.start);
          const end = Number(ceil(ticks(leaf.end))) - startTick;
          perspective = true;
          for (let i = Number(n / d) - startTick; i < end; i++) {
            if (samples[i][0].mode !== 'perspective') { perspective = false; break; }
          }
        }
        if (!perspective) fault('RG308', 'A lens needs a perspective view. Set one with withView() or withViews().', clip.lens.loc);
      }
      const start = output.duration;
      output.duration = add(output.duration, outputDuration);
      output.segments.push({ clip: leaf, start, end: output.duration });
    }

    // Sample in the source window before the travelling offset, focus and
    // level of detail. Retiming or cropping the shot preserves its choreography.
    function onRails(view, clip, time) {
      if (!clip.rail && !clip.aimRail) return view;
      function at({ path, from, to, easing, origin, duration, loc }) {
        const phase = easings[easing](Math.min(1, Math.max(0, asNumber(div(sub(time, origin), duration)))));
        const { x, y, z } = curveTools.sample(path, from + (to - from) * phase, true, false, loc);
        return [x, y, z];
      }
      return { ...view, eye: clip.rail ? at(clip.rail) : view.eye, target: clip.aimRail ? at(clip.aimRail) : view.target };
    }

    // The view a clip's camera takes among objects at these positions: carried along with one, turned to look at another.
    // The eye is never turned onto its own target.
    // `place(name, back)` is where an object was `back` seconds of the clip's own time ago.
    function aimed(view, clip, place, time, turn) {
      const carry = clip.travel && place(clip.travel, zero);
      if (clip.mount && !carry) {
        fault('RG305', `The camera mount ${clip.travel} is missing at this time. Trim the shot to its visible ticks.`, clip.mount.loc);
      }
      const offset = point => (turn ? rotated(turn, point) : point).map((v, i) => v + carry[i]);
      const eye = carry ? offset(view.eye) : view.eye;
      let target = carry ? offset(view.target) : view.target;
      let at = clip.aim && place(clip.aim.object, zero);
      if (at && clip.aim.lag.n) {
        // A lagging aim looks at the object's average place over the last two lags, which trails steady motion by one lag.
        const sum = [0, 0, 0];
        let weight = 0;
        for (let step = 0; step <= 16; step++) {
          const past = place(clip.aim.object, mul(clip.aim.lag, fraction(BigInt(step), 8n)));
          if (!past) continue;
          const share = step === 0 || step === 16 ? 0.5 : 1;
          past.forEach((value, axis) => { sum[axis] += value * share; });
          weight += share;
        }
        at = sum.map(value => value / weight);
      }
      if (at) {
        const lifted = [at[0], at[1] + clip.aim.lift, at[2]];
        if (Math.hypot(...lifted.map((value, axis) => value - eye[axis])) >= 0.001) target = lifted;
      }
      if ((clip.rail || clip.aimRail) && Math.hypot(...target.map((value, axis) => value - eye[axis])) < 0.001) {
        fault('RG308', 'The camera rail meets its target. Keep the eye and aim at least 0.001m apart.', (clip.aimRail ?? clip.rail).loc);
      }
      if (turn) {
        // Rebuild the horizon from the mounted right vector even when
        // the camera goes vertical. An explicit aim is a world point, so
        // solve its direction in the rig's local frame before rolling.
        const [x, y, z, w] = turn;
        const local = at ? { ...view, eye: [0, 0, 0],
          target: rotated([-x, -y, -z, w], target.map((v, i) => v - eye[i])) } : view;
        const axis = rotated(turn, cameraBasis(local).right);
        const basis = cameraBasis({ eye, target });
        const dot = v => v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
        view = rolledView(view, Math.atan2(dot(basis.up), dot(basis.right)) * 180 / Math.PI);
      }
      if (!clip.lens) return carry || at ? { ...view, eye, target } : view;
      const { aperture, samples, blades, subject, keys, origin } = clip.lens;
      const direction = target.map((value, axis) => value - eye[axis]);
      const distance = Math.hypot(...direction);
      let focus = clip.lens.focus || Math.max(distance, 0.05);
      if (keys) focus = sampleKeys(keys, sub(time, origin), 'distance', (from, to, mix) => mix(from, to));
      const point = subject && place(subject.object, zero);
      if (point) {
        // A plane perpendicular to the optical axis. Off-centre subjects at equal depth share a focus.
        const depth = point.reduce((sum, value, axis) => sum + (value + (axis === 1 ? subject.lift : 0) - eye[axis]) * direction[axis], 0) / distance;
        if (depth >= 0.05) focus = depth;
      }
      return { ...view, eye, target, lens: { aperture, samples, blades, focus, ...(clip.lens.raw && { raw: true }),
        ...(clip.lens.joint && { joint: true }) } };
    }

    // Interpolate only presentation data. Event, sound, spawn, mesh and game state
    // changes still happen at the captured tick. Lagged tracking uses the same poses.
    function stageAt({ take, interpolation }, ticks, only) {
      const index = Number(ticks.n / ticks.d) - take.startTick;
      const before = take.samples[Math.max(0, index)];
      const after = take.samples[index + 1];
      if (!interpolation || !after || ticks.n < 0n || ticks.n % ticks.d === 0n) return before;
      const { distance, camera } = interpolation;
      const phase = Number(ticks.n % ticks.d) / Number(ticks.d);
      const mix = (a, b) => a + (b - a) * phase;
      const close = (a, b, at = 0) => Math.hypot(b[at] - a[at], b[at + 1] - a[at + 1], b[at + 2] - a[at + 2]) <= distance;
      let [view, background, rows, light] = before;
      const [next, , later] = after;
      if (!only && camera && view.mode === next.mode && close(view.eye, next.eye) && close(view.target, next.target)) {
        // A reversal through the eye would leave a singular camera. Hold the whole interval.
        const from = view.target.map((x, i) => x - view.eye[i]);
        const delta = next.target.map((x, i) => x - next.eye[i] - from[i]);
        const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        const near = Math.max(0, Math.min(1, -dot(from, delta) / (dot(delta, delta) || 1)));
        if (Math.hypot(...from.map((x, i) => x + delta[i] * near)) >= 0.001) view = blendView(view, next, mix);
      }
      const byId = only ? undefined : new Map(later.map(row => [row[0], row]));
      if (only) rows = rows.filter(([name]) => name === only);
      const poses = rows.map(row => {
        const [id, mesh, x, y, z, yaw, scale, amounts, turns] = row;
        const other = only ? later.find(([name]) => name === id) : byId.get(id);
        if (!other || other[1] !== mesh || !close(row, other, 2)) return row;
        const turn = (other[5] - yaw + 540) % 360 - 180;
        const pose = [id, mesh, mix(x, other[2]), mix(y, other[3]), mix(z, other[4]), normalizedYaw(yaw + turn * phase), mix(scale, other[6])];
        const mixWeights = (weights, next) => {
          const values = new Map(next ?? []);
          return weights.map(([name, value]) => [name, mix(value, values.get(name) ?? value)]);
        };
        if (amounts?.clip) {
          // Sample the held action on the continuous clock. Do not tween a
          // loop's last second backwards to zero or anticipate a new action.
          const a = amounts.blend, b = other[7]?.blend;
          const same = amounts.clip === other[7]?.clip && amounts.from === other[7].from;
          let motion = amounts;
          if (same && a?.amount !== undefined && b?.amount !== undefined && a.clip === b.clip && a.from === b.from) {
            motion = { ...motion, blend: { ...a, amount: mix(a.amount, b.amount) } };
          }
          if (same && amounts.shapes && other[7].shapes) {
            motion = { ...motion, shapes: mixWeights(amounts.shapes, other[7].shapes) };
          }
          pose.push(motion);
        } else if (amounts) pose.push(mixWeights(amounts, Array.isArray(other[7]) ? other[7] : []));
        const laterTurns = other[8];
        if (turns || laterTurns) {
          const tilt = mixTilt(yaw, turns?.tilt, other[5], laterTurns?.tilt, pose[5], phase);
          const lean = (turns?.lean || laterTurns?.lean) && [0, 1].map(i => mix(turns?.lean?.[i] ?? 0, laterTurns?.lean?.[i] ?? 0));
          if (tilt || turns?.tumble || lean) {
            if (!amounts) pose.push(null);
            pose.push({ ...(tilt && { tilt }), ...(turns?.tumble && { tumble: turns.tumble }), ...(lean && { lean }) });
          }
        }
        return pose;
      });
      return [view, background, poses, light];
    }

    // Apply overrides after sampling the final tracked and rolled view.
    // A lens exposure shares one physical light rig across its sub-apertures.
    function shotLighting(clip, original, camera, time) {
      if (!clip.lighting && !clip.shadowMaps) return original;
      if (!original) {
        if (clip.lighting) fault('RG305', 'Shot lighting requires a lit scene at each selected tick.', clip.lightingLoc);
        return;
      }
      const light = { ...original, ...clip.lighting };
      if (clip.shadowMaps) light.shadowMaps = clip.shadowMaps;
      let axes;
      function placement({ space, ...source }) {
        if (source.keys) source = samplePanel(source.keys, div(sub(time, source.origin), source.speed));
        if (!space) return source;
        axes ??= cameraBasis(camera);
        const origin = space === 'camera' ? camera.eye : camera.target;
        const rotate = ([x, y, z]) => axes.right.map((right, i) => x * right + y * axes.up[i] - z * axes.forward[i]);
        source.at = rotate(source.at).map((value, i) => value + origin[i]);
        for (const field of ['toward', 'right', 'up']) if (source[field]) source[field] = rotate(source[field]);
        return source;
      }
      if (clip.lighting?.panels) {
        light.panels = [...(original.panels ?? []), ...clip.lighting.panels.map(placement)];
        if (light.panels.length > 4) fault('RG308', 'A shot and its scene together can use four rectangular lights.', clip.lightingLoc);
      }
      if (!clip.lighting?.lamps) return light;
      const lamps = [...(original.lamps ?? []), ...clip.lighting.lamps.map(placement)];
      if (lamps.length > 8 || lamps.filter(lamp => lamp.shadows && lamp.toward).length > 4 ||
          lamps.filter(lamp => lamp.shadows && !lamp.toward).length > 2) {
        fault('RG308', 'A shot and its scene together can use eight lamps, with shadows from up to four spots and two point lights.', clip.lightingLoc);
      }
      return { ...light, lamps };
    }

    function sceneSegment(clip) {
      return clip.kind === 'scene3d' || clip.kind === 'take' && clip.take.format === 'riffglass.stage-take/1';
    }

    function sampleLeaf({ clip, start }, time, cameraOnly = false, animated = false, emitter) {
      const local = sub(time, start);
      if (clip.kind === 'scene3d') {
        const sceneTime = add(clip.start, mul(local, clip.speed));
        const base = clip.viewKeys ? sampleViews(clip.viewKeys, sceneTime, clip.viewCurved) : clip.view ?? clip.scene.view;
        const view = onRails(base, clip, sceneTime);
        const tracked = emitter || clip.aim || clip.travel || clip.lens?.subject;
        const world = tracked ? new Map() : undefined;
        // A travelling camera uses an eye offset. Resolve the world-space
        // eye before picking the detail level, even for a stationary model.
        const travelDetail = !cameraOnly && clip.travel && clip.scene.nodes.some(node => node.detail);
        let sampled = (!cameraOnly || tracked) && sampleScene(clip.scene, sceneTime, world, view, cameraOnly || travelDetail, animated, false, clip.selection, clip.mount && clip.travel);
        const place = (name, back) => {
          if (!back.n) return world.get(name)?.position;
          const earlier = new Map();
          const past = sub(sceneTime, back);
          sampleScene(clip.scene, compare(past, zero) < 0 ? zero : past, earlier, view, true);
          return earlier.get(name)?.position;
        };
        const mount = clip.mount && world.get(clip.travel);
        const camera = aimed(view, clip, place, sceneTime, mount && rotation(mount.yaw, mount.mountTilt ?? mount.tilt));
        if (emitter) return { camera, position: place(emitter, zero) };
        if (cameraOnly) return camera;
        if (travelDetail) sampled = sampleScene(clip.scene, sceneTime, undefined, camera, false, animated, false, clip.selection);
        if (sampled.light && (clip.shadowMaps || clip.lighting)) {
          sampled.light = shotLighting(clip, sampled.light, camera, sceneTime);
          if (clip.lighting?.water) Object.assign(sampled, fieldClock(clip.scene.fields, asNumber(sceneTime), sampled.light));
        }
        return { ...sampled, view: camera, caption: clip.caption, ...(clip.tracing && { tracing: clip.tracing }) };
      }
      if (['footage', 'imageSequence', 'still'].includes(clip.kind)) {
        const exact = mul(add(clip.start, mul(local, clip.speed)), clip.rate ?? fraction(BigInt(clip.media.frameRate)));
        const index = clip.kind === 'still' ? 0 : Number(exact.n / exact.d);
        return { kind: 'media', picture: clip.media.picture(index), caption: clip.caption,
          ...(clip.kind === 'imageSequence' ? { sourceImage: clip.media.first + index } : {}),
        };
      }
      if (clip.kind !== 'take') {
        return { ...clip, progress: asNumber(add(clip.progressOffset, mul(local, clip.progressRate))) };
      }
      const speed = clip.speed ?? one;
      const takeTime = add(clip.start, mul(local, speed));
      const { take } = clip;
      const exact = mul(takeTime, fraction(BigInt(take.tickRate)));
      const index = Number(exact.n / exact.d) - take.startTick;
      if (take.format === 'riffglass.grid-take/1') {
        return { kind: 'grid', width: take.scene.width, height: take.scene.height, tiles: take.samples[index], caption: clip.caption };
      }
      if (take.format === 'riffglass.stage-take/1') {
        const [view, background, objects, recorded] = stageAt(clip, exact);
        if (clip.tracing && !recorded) fault('RG305', 'The recorded 3D scene needs lit() at every frame used for path tracing.');
        const moved = clip.viewKeys && sampleViews(clip.viewKeys, sub(takeTime, clip.viewOrigin), clip.viewCurved);
        const place = (name, back) => {
          const past = back.n ? stageAt(clip, mul(sub(takeTime, back), fraction(BigInt(take.tickRate))), name)[2] : objects;
          return past.find(([id]) => id === name)?.slice(2, 5);
        };
        const seconds = asNumber(takeTime);
        const poseTime = clip.interpolation ? seconds : (take.startTick + index) / take.tickRate;
        const mount = clip.mount && objects.find(([id]) => id === clip.travel);
        const turn = mount && rotation(mount[5], mount[8] && visualSpin(mount[8], poseTime));
        const camera = aimed(onRails(moved || (clip.view ?? view), clip, takeTime), clip, place, takeTime, turn);
        if (emitter) return { camera, position: place(emitter, zero) };
        if (cameraOnly) return camera;
        const light = shotLighting(clip, recorded, camera, takeTime);
        const selected = clip.selection ? objects.filter(([id]) => visibleObject(clip.selection, id)) : objects;
        const usage = selected.reduce((level, [id, asset]) =>
          Math.max(level, meshFields(clip.bindings?.get(id)?.mesh ?? take.scene.assets[asset])), 0);
        return { kind: 'scene3d', view: camera, background, ...fieldClock(usage, poseTime, light), ...(light && { light }), ...(clip.tracing && { tracing: clip.tracing }), caption: clip.caption,
          objects: selected.map(([id, asset, x, y, z, yaw, scale, amounts, turns]) => {
            const replacement = clip.bindings?.get(id)?.mesh;
            const rest = replacement ?? take.scene.assets[asset];
            const keyed = replacement ? undefined : Array.isArray(amounts) ? amounts : amounts?.shapes;
            let playback, actor, action;
            if (amounts?.clip && rest[0]?.skin) {
              action = recordedAction(amounts);
              const clock = clip.interpolation ? takeTime : tickTime(take.startTick + index, take.tickRate);
              playback = playbackPose(rest, action, clock);
            }
            const shapes = allShapes(playback, keyed);
            const waved = !shapes && rest.some(part => part.waves);
            const shaped = shapes && shapeFrame(rest, shapes, undefined, animated);
            const mesh = !animated && waved && turns ? wavedMesh(rest, seconds) : rest;
            if (playback && !animated) actor = actorAt(rest, playback, action.from, undefined, shaped);
            return posedObject({ id, mesh, position: [x, y, z], yaw, scale,
              ...(shaped && { shaped }),
              ...(animated && playback && { playback }),
              ...(waved && !turns && { waved: rest, wave: seconds }),
              ...(rest.some(part => part.mirror?.drift) && { drift: seconds }) }, turns, poseTime, actor);
          }) };
      }
      const mix = Number(exact.n % exact.d) / Number(exact.d);
      const before = take.samples[index];
      const after = take.samples[index + 1] ?? before;
      const [x, z, steer] = before.map((coordinate, axis) => coordinate + (after[axis] - coordinate) * mix);
      const tick = index + take.startTick;
      const latest = take.events[firstAfter(take.events, event => event.tick <= tick) - 1];
      const next = take.scene.course.gates.filter(gate => z >= gate).length + 1;
      return {
        kind: 'race', game: clip.raceScene, state: { x, z, steer, next, tick },
        camera: clip.cameraKeys ? sampleKeys(clip.cameraKeys, sub(takeTime, clip.cameraOrigin), 'camera', blendCamera) : clip.camera, caption: clip.caption,
        eventAge: latest ? (asNumber(exact) - latest.tick) / (take.tickRate * asNumber(speed)) : Infinity,
      };
    }

    function sampleTrack(output, time, budget) {
      const segment = output.segments[firstAfter(output.segments, ({ end }) => compare(end, time) <= 0)];
      if (!segment || compare(time, segment.start) < 0) {
        fault('RG307', `Sample time ${show(time)}s falls outside [0s, ${show(output.duration)}s).`);
      }
      const base = sampleLeaf(segment, time, false, budget.animated);
      if (segment.clip.typography) base.typography = segment.clip.typography;
      const layers = [];
      for (const layer of output.overlays) {
        if (!layer.opacity || compare(time, layer.start) < 0 || compare(time, layer.end) >= 0) continue;
        const fade = layer.fade.n ? Math.min(1, asNumber(div(sub(time, layer.fadeStart), layer.fade))) : 1;
        if (fade <= 0) continue;
        if (++budget.active > 24) fault('RG307', 'A frame can contain at most 24 active layers.');
        layers.push({
          scene: sampleTrack(layer.track, sub(time, layer.start), budget), rectangle: layer.rectangle, opacity: layer.opacity * fade,
          ...(layer.mask && { mask: layer.mask }),
        });
      }
      return layers.length ? { kind: 'layered', base, layers } : base;
    }

    // Resolve motion after flattening. Each cue belongs to the track where
    // it was scored, including overlays. Segments use that track's clock
    // while the PCM mixer needs absolute presentation times.
    let remainingLevels = 131_072;
    function followSound({ event, output, object, radius, loc }) {
      const { segments, origin } = output;
      const from = sub(event.start, origin), until = sub(event.end, origin);
      const keys = [];
      let found = false;
      const index = firstAfter(segments, ({ end }) => compare(end, from) <= 0);
      for (let i = index; i < segments.length && compare(segments[i].start, until) < 0; i++) {
        const segment = segments[i];
        const first = maximum(from, segment.start), last = minimum(until, segment.end);
        const spatial = sceneSegment(segment.clip);
        const ticks = Number(ceil(mul(sub(last, first), fraction(120n))));
        const steps = spatial ? ticks : Math.min(2, ticks);
        // Retain the outgoing level exactly up to each cut. Glide into the
        // new listener over the next 1/120 second instead of clicking.
        const start = keys.length ? 1 : 0;
        const count = steps + 1 - start;
        if (count > remainingLevels) fault('RG440', 'The film exceeds 131072 tracked sound keys. Shorten or combine cues.', loc);
        spend?.(count);
        remainingLevels -= count;
        for (let k = start; k <= steps; k++) {
          const time = k === steps ? last : add(first, tickTime(k, 120));
          let level = { gain: 0, pan: 0 };
          if (spatial) {
            // The take ends just before its next tick. Never ask it for
            // the first pose of a different shot, or a nonexistent row.
            const at = compare(time, segment.end) < 0 ? time : maximum(first, sub(time, tickTime(1, 1e9)));
            const { camera, position } = sampleLeaf(segment, at, true, false, object);
            if (position) {
              level = soundAt(camera, position, radius);
              found = true;
            }
          }
          keys.push({ time: add(origin, time), ...level });
        }
      }
      if (!found) fault('RG440', `No 3D source named ${object} appears during this sound. Check its name and cue time.`, loc);
      event.envelopes = [...event.envelopes, { keys }];
    }

    if (!clips.length) fault('RG307', 'A video needs at least one clip.');
    const output = track();
    for (const clip of clips) flatten(output, clip, zero, clip.duration, one, undefined, undefined, 0, { envelopes: [] });
    for (const emitter of emitters) followSound(emitter);
    const subtitles = subtitleTrack(subtitleSegments);
    function subtitleAt(time) {
      const cue = subtitles[firstAfter(subtitles, ({ end }) => compare(end, time) <= 0)];
      return cue && compare(cue.start, time) <= 0 ? cue : undefined;
    }
    // Restrict camera queries to the base track. Don't decode footage, composite
    // overlays, or step unrelated simulations to check a 3D camera path.
    function base3d(time, cameraOnly) {
      const segment = output.segments[firstAfter(output.segments, ({ end }) => compare(end, time) <= 0)];
      if (!segment || compare(time, segment.start) < 0) return;
      const { clip } = segment;
      if (sceneSegment(clip)) return sampleLeaf(segment, time, cameraOnly);
    }
    return {
      duration: output.duration, segments: output.segments, overlays: output.overlays, audio, cueSegments, subtitles, subtitleAt,
      shots: shots.sort((a, b) => compare(a.start, b.start)),
      audioBuses: [...buses.keys()].sort().map(name => buses.get(name)),
      // Sample the base clip with the same interpolation, subject tracking,
      // focus and retiming as the picture, without preparing mesh data.
      cameraAt: time => base3d(time, true),
      sceneAt: time => base3d(time, false),
      sample(time, { animated = false } = {}) {
        const scene = sampleTrack(output, time, { active: 0, animated });
        const subtitle = subtitleAt(time);
        return subtitle?.burn ? { ...scene, timedSubtitle: subtitle } : scene;
      },
    };
  };
}
