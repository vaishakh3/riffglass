// The host and standalone games share the same curves and bind-space deformation.
export function createShapeMotion({ asNumber, compare, fault, clipLimit = 16, actorAt, weights, partPolygons, solid, triangleCount, createGraphics }) {
  // A glTF animation can drive both bones and shape weights. Keep the
  // two domains on one clock. A shorter track holds its last key while
  // the other finishes. Explicit shaping() tracks override named weights.
  const shapeSets = new WeakMap();
  function shapeClip(mesh, name) {
    if (!mesh?.[0]?.shapeClips) return;
    let set = shapeSets.get(mesh);
    if (!set) {
      set = new Map();
      for (const { name, tracks, loop } of mesh[0].shapeClips) {
        const rig = mesh[0]?.skin?.clips.find(clip => clip.name === name);
        const end = Math.max(...tracks.map(track => track.keys.at(-1).time));
        // Joint samplers also wrap by duration. Share the extended clip
        // identity across ticks so the two sides loop at the same instant.
        const joint = rig && end > rig.duration ? { ...rig, duration: end } : rig;
        set.set(name, { tracks, joint, loop, duration: end });
      }
      shapeSets.set(mesh, set);
    }
    return set.get(name);
  }

  function loopClip(mesh, name, enabled, loc) {
    const skin = mesh[0]?.skin;
    const rig = skin?.clips.some(clip => clip.name === name);
    const face = shapeClip(mesh, name);
    if (!rig && !face) fault('RG430', `This mesh has no clip named ${name}.`, loc);
    if (enabled && !rig && !face.duration) fault('RG308', 'A loop needs at least one key after 0s.', loc);
    const replacement = rig && { ...skin, clips: skin.clips.map(clip =>
      clip.name === name ? { ...clip, loop: enabled } : clip) };
    const shapeClips = face && mesh[0].shapeClips.map(clip =>
      clip.name === name ? { ...clip, loop: enabled } : clip);
    return mesh.map(part => ({ ...part, ...(rig && { skin: replacement }), ...(face && { shapeClips }) }));
  }

  function allShapes(playback, keyed) {
    const a = playback?.amounts, b = playback?.blend?.amounts;
    if (!a && !b) return keyed;
    if (!playback.blend && !keyed) return a;
    const result = new Map(a);
    if (playback.blend) {
      const mix = playback.blend.amount;
      for (const [shape, weight] of result) result.set(shape, weight * (1 - mix));
      if (b) for (const [shape, weight] of b) result.set(shape, (result.get(shape) ?? 0) + weight * mix);
    }
    if (keyed) for (const [shape, weight] of keyed) result.set(shape, weight);
    return [...result];
  }

  const shapeLimit = 8;
  function checkShapeCount(parts, loc, extra) {
    const names = new Set(extra ? [extra] : []);
    for (const part of parts) if (part.shapes) for (const shape of part.shapes) names.add(shape.name);
    if (names.size > shapeLimit) fault('RG302', `A mesh has up to ${shapeLimit} shapes.`, loc);
  }

  // A shape weight is shared by the whole mesh, including across material
  // groups. Collect the tracks from every component before binding a rig.
  function mergeShapes(parts, loc) {
    if (!parts.some(part => part.shapes)) return parts;
    checkShapeCount(parts, loc);
    const sources = new Set(parts.map(part => part.shapeClips).filter(Boolean));
    if (!sources.size) return parts;
    const clips = new Map(), repeat = new Map();
    for (const source of sources) for (const { name, tracks, loop } of source) {
      if (loop !== undefined) {
        if (repeat.has(name) && repeat.get(name) !== loop) {
          fault('RG308', `The clip ${name} has conflicting loop settings. Set loopClip() after merge().`, loc);
        }
        repeat.set(name, loop);
      }
      if (!clips.has(name)) clips.set(name, new Map());
      if (clips.size > clipLimit) fault('RG302', `A mesh has up to ${clipLimit} shape clips.`, loc);
      const byShape = clips.get(name);
      for (const track of tracks) {
        const before = byShape.get(track.shape);
        if (before && before !== track && JSON.stringify(before) !== JSON.stringify(track)) {
          fault('RG308', `The clip ${name} has conflicting tracks for shape ${track.shape}.`, loc,
            ['Give the two shapes different names or set their shared track after merge().']);
        }
        byShape.set(track.shape, track);
      }
    }
    const shapeClips = [...clips].map(([name, tracks]) => ({ name, tracks: [...tracks.values()],
      ...(repeat.has(name) && { loop: repeat.get(name) }) }));
    return parts.map(part => ({ ...part, shapeClips }));
  }

  // Keyed shape amounts: a track is { shape, keys: [{ time (seconds), amount }], easing }, held before its first key and after its last.
  function segment(keys, seconds, later, hint) {
    if (hint > 0 && hint < keys.length && keys[hint - 1].time <= seconds && seconds < keys[hint].time) return hint;
    let next = 0, end = keys.length;
    while (next < end) {
      const index = (next + end) >> 1;
      if (later ? keys[index].time > seconds : keys[index].time >= seconds) end = index;
      else next = index + 1;
    }
    return next;
  }

  function shapeAmount(track, seconds, bounded = true, next = segment(track.keys, seconds, true)) {
    const { keys, easing } = track;
    if (!next) return keys[0].amount;
    if (next === keys.length) return keys[next - 1].amount;
    const before = keys[next - 1], after = keys[next];
    if (easing === 'step') return before.amount;
    const span = after.time - before.time;
    const t = (seconds - before.time) / span;
    const phase = easing === 'smooth' || easing === 'cubic' ? t * t * (3 - 2 * t) : t;
    const value = before.amount + (after.amount - before.amount) * phase;
    if (easing !== 'cubic') return value;
    const result = value + span * t * (1 - t) * (before.outgoing * (1 - t) - after.incoming * t);
    // Playback observes the shape range. A GLB export splitting a span
    // to insert another target's key needs the value of the original cubic.
    return bounded ? Math.min(2, Math.max(-1, result)) : result;
  }

  // Imported channels frequently share one timeline. Test the previous
  // interval against each channel's own keys, even at a step or a hold.
  function sampleShapes(tracks, seconds) {
    const amounts = new Array(tracks.length);
    let next = 0;
    for (let i = 0; i < tracks.length; i++) {
      const track = tracks[i];
      next = segment(track.keys, seconds, true, next);
      amounts[i] = [track.shape, shapeAmount(track, seconds, true, next)];
    }
    return amounts;
  }

  // The rate of change per second just before (`later` false) or just after a time.
  function shapeSlope(track, seconds, later) {
    const next = segment(track.keys, seconds, later);
    if (!next || next === track.keys.length) return 0;
    const before = track.keys[next - 1], after = track.keys[next];
    const rate = (after.amount - before.amount) / (after.time - before.time);
    if (track.easing === 'step') return 0;
    if (track.easing === 'linear') return rate;
    const phase = (seconds - before.time) / (after.time - before.time);
    const smooth = rate * 6 * phase * (1 - phase);
    if (track.easing === 'smooth') return smooth;
    return smooth + before.outgoing * (1 - phase) * (1 - 3 * phase) + after.incoming * phase * (3 * phase - 2);
  }

  function shapeTrack(mesh, shape, keys, easing, loc) {
    if (!mesh.some(part => part.shapes?.some(entry => entry.name === shape))) {
      const names = [...new Set(mesh.flatMap(part => part.shapes?.map(entry => entry.name) ?? []))];
      fault('RG430', `This mesh has no shape named ${shape}.`, loc, [`Available shapes: ${names.join(', ') || 'none'}.`]);
    }
    if (!['linear', 'smooth', 'step', 'cubic'].includes(easing)) fault('RG308', 'Shape easing must be "linear", "smooth", "step" or "cubic".', loc);
    if (easing !== 'cubic' && keys.some(key => key.incoming || key.outgoing)) fault('RG308', 'Shape slopes need "cubic" easing.', loc);
    if (keys.length < 1 || keys.length > 256) fault('RG308', 'A shape needs 1 to 256 keys.', loc);
    if (keys.some((key, index) => index && compare(key.time, keys[index - 1].time) <= 0)) fault('RG308', 'Shape keys must be in order of time, each later than the one before.', loc);
    return { shape, keys: keys.map(key => ({ time: asNumber(key.time), amount: key.amount,
      ...(easing === 'cubic' && { incoming: key.incoming ?? 0, outgoing: key.outgoing ?? 0 }) })), easing };
  }

  // A morph is a displacement in bind space. Freeze automatic weights
  // and UVs at rest, before moving a vertex nearer another joint.
  const shapeBases = new WeakMap();
  function shapeBase(mesh) {
    if (!mesh[0]?.skin) return mesh;
    if (shapeBases.has(mesh)) return shapeBases.get(mesh);
    const prepared = actorAt?.prepare(mesh);
    const base = mesh.map((part, index) => {
      const fixed = prepared?.[index];
      const bind = part.bind ?? fixed?.bind ?? partPolygons(part).map(face =>
        face.map(point => weights(part.skin.joints, point, part.skin.blend)));
      return { ...part, bind, ...(fixed?.uvs && { uvs: fixed.uvs }) };
    });
    shapeBases.set(mesh, base);
    return base;
  }
  // glTF blends all offsets in one vector space, then normalizes the
  // completed direction. Re-normalizing after every target biases the mix.
  function morphPart(part, amounts, keep) {
    const { shapes, shapeClips, ...base } = part;
    if (!shapes) return keep ? part : base;
    const active = [];
    for (const [name, amount] of amounts) if (amount) {
      const shape = shapes.find(entry => entry.name === name);
      if (shape) active.push({ shape, amount });
    }
    if (!active.length) return keep ? part : base;
    const accumulate = (key, point, face, corner) => {
      let [x, y, z] = point;
      for (const { shape, amount } of active) {
        const delta = shape[key]?.[face][corner];
        if (!delta) continue;
        x += delta[0] * amount;
        y += delta[1] * amount;
        z += delta[2] * amount;
      }
      return [x, y, z];
    };
    if (keep) {
      base.shapes = shapes;
      if (shapeClips) base.shapeClips = shapeClips;
    }
    function mixDirection(field, key) {
      if (!active.some(({ shape }) => shape[key])) return;
      const scales = keep && [];
      base[field] = part[field].map((polygon, face) => {
        if (scales) scales.push([]);
        return polygon.map((direction, corner) => {
          const vector = accumulate(key, direction, face, corner);
          const length = Math.hypot(...vector);
          if (scales) scales[face].push(length > 1e-12 ? 1 / length : 1);
          if (!(length > 1e-12)) return direction;
          const unit = vector.map(value => value / length);
          if (direction.length === 4) unit.push(direction[3]);
          return unit;
        });
      });
      // Static shaped() retains editable targets. Preserve the relative
      // lengths of their offsets for another shaped() or a model export.
      if (scales) base.shapes = base.shapes.map(shape => !shape[key] ? shape : { ...shape,
        [key]: shape[key].map((polygon, face) => polygon.map((v, corner) =>
          v.map(value => value * scales[face][corner]))) });
    }
    mixDirection('normals', 'normalDeltas');
    mixDirection('tangents', 'tangentDeltas');
    return solid(partPolygons(part).map((polygon, face) =>
      polygon.map((point, corner) => accumulate('moves', point, face, corner))), base);
  }

  // An object with keyed shapes shows its mesh at the amounts of the scene time; equal amounts share one mesh.
  const reshaped = new WeakMap();
  function shapedMesh(mesh, amounts) {
    if (!reshaped.has(mesh)) reshaped.set(mesh, new Map());
    const made = reshaped.get(mesh);
    const id = amounts.map(([shape, amount]) => `${shape}:${amount}`).join(' ');
    if (!made.has(id)) {
      const keep = Math.max(1, Math.min(256, Math.floor(65536 / triangleCount(mesh))));
      if (made.size >= keep) made.delete(made.keys().next().value);
      made.set(id, shapeBase(mesh).map(part => morphPart(part, amounts, false)));
    }
    return made.get(id);
  }

  // A GLB timeline exports the rest mesh and the scalar channels.
  // A live scene also offers exact geometry on demand, for software
  // rendering, reflections, collision queries and frozen frames.
  const baked = new WeakMap();
  class LiveShape {
    constructor(rest, amounts) {
      this.rest = rest;
      this.amounts = amounts;
    }
    get mesh() {
      let result = baked.get(this);
      if (!result) {
        result = shapedMesh(this.rest, this.amounts);
        baked.set(this, result);
      }
      return result;
    }
  }
  function shapeFrame(rest, amounts, keyed, animated) {
    const frame = animated ? { rest, amounts } : new LiveShape(rest, amounts);
    if (keyed) frame.keyed = keyed;
    return frame;
  }

  // Freeze the surface basis at the authored endpoints. This is an
  // explicit choice for procedural shapes: blending corner normals is
  // different from recomputing area-weighted normals after every move.
  let graphics;
  function morphNormals(mesh, loc, charge) {
    if (!mesh.some(part => part.shapes)) fault('RG302', 'morphNormals() needs a mesh with at least one shape.', loc);
    graphics ??= createGraphics();
    return mesh.map(part => {
      if (!part.shapes) return part;
      const faces = graphics.faces(part, true);
      const uvs = part.uvs ?? faces.map(face => face.primary ?? face.uvs);
      // Imported directions and relative offsets must survive unmodified.
      if (part.normals) return { ...part, uvs };
      const directions = list => list.map(face => face.normals ?? face.points.map(() => face.normal));
      const normals = directions(faces);
      if (normals.some(face => face.some(v => !v.every(Number.isFinite)))) {
        fault('RG302', 'morphNormals() needs a rest surface without collapsed faces.', loc);
      }
      const shapes = part.shapes.map(shape => {
        charge([part], loc);
        const polygons = part.polygons.map((face, f) => face.map((p, c) =>
          p.map((value, axis) => value + shape.moves[f][c][axis])));
        const target = directions(graphics.faces({ ...part, polygons }));
        // A collapsed target (a closed eyelid, for example) has no
        // unique face normal. Keep its bind direction at that endpoint.
        const normalDeltas = target.map((face, f) => face.map((v, c) => v.every(Number.isFinite)
          ? v.map((value, axis) => value - normals[f][c][axis]) : [0, 0, 0]));
        return { ...shape, normalDeltas };
      });
      return { ...part, shapes, normals, uvs };
    });
  }

  function shapeOffsets(name, rest, moved, base, target) {
    const delta = (from, to) => from.map((face, i) => face.map((v, j) =>
      [0, 1, 2].map(k => to[i][j][k] - v[k])));
    // glTF only animates the tangent's xyz. Keep the base handedness.
    return { name, moves: delta(rest, moved),
      ...(base.normals && target.normals && { normalDeltas: delta(base.normals, target.normals) }),
      ...(base.tangents && target.tangents && { tangentDeltas: delta(base.tangents, target.tangents) }) };
  }

  function transformShapes(part, normals, tangents, move, turns, lean) {
    // A normal offset follows the inverse transpose of the scale.
    // Divide both it and the rest direction by the rest vector's
    // length. Tangents use the forward transform and keep their sign.
    const delta = (values, base, apply) => values.map((face, i) => face.map((v, j) => {
      const length = Math.hypot(...apply(base[i][j].slice(0, 3)));
      return apply(v).map(x => x / length);
    }));
    part.shapes = part.shapes.map(({ normalDeltas, tangentDeltas, moves, name }) => ({
      name, moves: turns ? moves.map(face => face.map(move)) : moves,
      ...(normalDeltas && part.normals && { normalDeltas: turns ? delta(normalDeltas, normals, lean) : normalDeltas }),
      ...(tangentDeltas && part.tangents && { tangentDeltas: delta(tangentDeltas, tangents, move) }),
    }));
  }

  return { shapeClip, loopClip, allShapes, sampleShapes, shapeAmount, shapeSlope, shapeTrack, shapeBase, morphPart, shapeFrame, morphNormals,
    checkShapeCount, mergeShapes, transformShapes, shapeOffsets };
}
