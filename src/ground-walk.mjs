// Input and output of the collision solver are integer millimetres. The
// field underneath the centre of the feet is piecewise linear in metres.
// Follow each face and sweep the body along that 3D path. Sampling only
// the destination would allow a fast character to cross an entire ridge.
export function walkGround(terrain, start, extent, delta, step, walking, falling, sweep, fail) {
  const { field, terrainSpans, terrainSurface, heightAt, maxSlope, id } = terrain;
  const origin = field.origin ?? [0, 0, 0];
  const mm = value => Math.round(value * 1000);
  const floor = (x, z) => {
    if (Math.abs(x / 1000 - origin[0]) > field.width / 2 || Math.abs(z / 1000 - origin[2]) > field.depth / 2) return -Infinity;
    return mm(heightAt(field, x / 1000, z / 1000)) + extent[1];
  };
  let position = start;
  const blocked = [false, false, false];
  const contacts = new Set(), triggers = new Set();
  const accept = moved => {
    position = moved.center;
    for (const key of moved.contacts) contacts.add(key);
    for (const key of moved.triggers) triggers.add(key);
  };
  const bottom = floor(start[0], start[2]);
  if (bottom - start[1] > 1) fail('A walker starts below the terrain. Place its feet on or above the field.');
  if (bottom > start[1]) {
    accept(sweep(start, [0, bottom - start[1], 0]));
    if (position[1] < bottom) fail('There is no room for a walker above the terrain.');
  }

  // Jump before crossing the slope. A high face cannot add its rise to
  // a jump in progress. A ceiling still arrests the ascent.
  if (delta[1] > 0) {
    const up = sweep(position, [0, delta[1], 0]);
    accept(up);
    blocked[1] = up.blocked[1];
  }

  // The regular box step test is speculative. Only report sensors from
  // the accepted route, including the vertical portions of a step.
  function tryStep(dx, dz, endY) {
    if (!walking || !step || endY > position[1] + step) return false;
    const up = sweep(position, [0, step, 0]);
    if (up.center[1] <= position[1] || up.center[1] < endY) return false;
    const over = sweep(up.center, [dx, 0, dz]);
    if (over.center[0] !== position[0] + dx || over.center[2] !== position[2] + dz) return false;
    const down = sweep(over.center, [0, endY - over.center[1], 0]);
    if (!down.grounded && floor(down.center[0], down.center[2]) !== down.center[1]) return false;
    accept(up);
    accept(over);
    accept(down);
    return true;
  }

  function stop(dx, dz) {
    if (dx) blocked[0] = true;
    if (dz) blocked[2] = true;
    contacts.add(id);
    return false;
  }
  const targetX = start[0] + delta[0], targetZ = start[2] + delta[2];
  // A lateral collision cancels at least one axis. The remaining axis
  // may follow a different face, so walk it from the actual point of impact.
  for (let pass = 0; pass < 2; pass++) {
    const x = position[0], z = position[2];
    const dx = blocked[0] ? 0 : targetX - x, dz = blocked[2] ? 0 : targetZ - z;
    if (!dx && !dz) break;
    let interrupted = false;
    function advance(to, y) {
      const sx = Math.round(dx * to) + x - position[0];
      const sz = Math.round(dz * to) + z - position[2];
      const dy = y - position[1];
      if (!sx && !dy && !sz) return true;
      const move = sweep(position, [sx, dy, sz]);
      const wall = move.blocked[0] || move.blocked[2];
      if (wall && tryStep(sx, sz, y)) return true;
      if (dy > 0 && move.blocked[1]) {
        // Keep the body on the entry side if rounding the point where
        // the head meets a ceiling puts the feet inside the slope.
        if (floor(move.center[0], move.center[2]) <= move.center[1]) accept(move);
        else for (const key of move.contacts) contacts.add(key);
        return stop(dx, dz);
      }
      accept(move);
      if (wall) {
        blocked[0] ||= move.blocked[0];
        blocked[2] ||= move.blocked[2];
        return false;
      }
      return true;
    }

    let entered = false;
    function span(from, to, a, b) {
      terrain.charge(1);
      // Grid vertices can be off the millimetre lattice. Sample the same
      // rounded point on both sides of the seam, including on steep faces.
      const levelAt = (t, value) => {
        const surface = floor(x + Math.round(dx * t), z + Math.round(dz * t));
        return surface === -Infinity ? mm(value) + extent[1] : surface;
      };
      const low = levelAt(from, a), high = levelAt(to, b);
      if (!entered && from > 0) {
        // Stop on the last outside millimetre if the field begins above
        // the walker's feet. Reaching the edge first would put it below
        // the surface and the final support test would lift it through.
        const edgeX = Math.abs((x + dx * from) / 1000 - origin[0]);
        const edgeZ = Math.abs((z + dz * from) / 1000 - origin[2]);
        const rate = Math.max(dx && Math.abs(edgeX - field.width / 2) < 1e-8 ? Math.abs(dx) : 0,
          dz && Math.abs(edgeZ - field.depth / 2) < 1e-8 ? Math.abs(dz) : 0);
        if (!advance(Math.max(0, from - 1 / rate), position[1])) return false;
        if (low > position[1] && (!walking || low - position[1] > step)) return stop(dx, dz);
        if (!advance(from, Math.max(position[1], low))) return false;
      }
      entered = true;
      const feet = position[1];
      const follows = falling && Math.abs(feet - low) <= 1;
      let endY = feet;
      if (high > feet || follows) {
        const mid = (from + to) / 2;
        const slope = terrainSurface(field, (x + dx * mid) / 1000, (z + dz * mid) / 1000).slope;
        const steep = slope > maxSlope + 1e-9;
        if (b - a > 1e-9 && (steep || !falling) && (high > feet || follows)) {
          // Reach the hillside from midair without climbing through it.
          if (feet > low + 1) {
            const touch = from + (to - from) * Math.min(1, (feet - low) / (high - low));
            if (!advance(touch, feet)) return false;
          }
          return stop(dx, dz);
        }
        if ((!steep && follows) || high > feet) endY = high;
      }
      return advance(to, endY);
    }
    terrainSpans(field, x / 1000, z / 1000, dx / 1000, dz / 1000, (...args) => {
      interrupted = !span(...args);
      return !interrupted;
    });
    if (!interrupted && advance(1, position[1])) break;
  }

  const level = floor(position[0], position[2]);
  const drop = amount => sweep(position, [0, Math.max(-amount, level - position[1]), 0]);
  let landed = drop(Math.max(0, -delta[1]));
  accept(landed);
  if (walking && step && !landed.grounded && position[1] > level) {
    const snap = drop(step);
    if (snap.grounded || snap.center[1] === level) {
      accept(snap);
      landed = snap;
    }
  }
  const onGround = position[1] === level;
  if (onGround) contacts.add(id);
  for (const key of landed.support) contacts.add(key);
  blocked[1] ||= landed.blocked[1] || falling && (landed.grounded || onGround);
  return { center: position, grounded: landed.grounded || onGround, contacts, triggers, blocked };
}
