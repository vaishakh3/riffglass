// Use one time grid and one event schedule in CPU and GPU water.
// In particular, a pulse landing on a boundary belongs to the next step.
export function waterGrid(pool, seconds) {
  const { width, depth, speed, fade, cells = 256, plain } = pool;
  const cell = Math.max(width, depth) / cells;
  const [across, along] = [Math.max(2, Math.round(width / cell)), Math.max(2, Math.round(depth / cell))];
  // Half a cell a step: well inside what keeps the stepping stable. Plain water goes as far a step as stays stable, as Three.js's does.
  const tick = cell / speed * (plain ? Math.SQRT1_2 : 0.5);
  const wanted = Math.max(0, seconds) / tick;
  const target = Math.floor(wanted) + 1;
  const size = across * along;
  if (!Number.isSafeInteger(target) || target * size > 2 ** 32) {
    throw Object.assign(new Error('This water frame exceeds 4,294,967,296 simulated cell updates. Reduce cells, speed or duration.'), { code: 'RG302' });
  }
  const hold = Math.exp(-(plain ? 1 : 2) * tick / fade);
  return { width, depth, cell, across, along, tick, plain, hold, wanted, target, size };
}

export function waterPulses(waves, step, tick, bump) {
  const from = step * tick, to = (step + 1) * tick;
  for (let index = 1; index < waves.length; index++) {
    const { x: wx, z: wz, start, amplitude, reach, toX, toZ, lasts, push, press, path, smooth } = waves[index];
    if (push !== undefined) {
      // A splash: the water under it is pushed down through its time, gaining speed and not yet depth, and all the pool rises by as much as that takes, so no water is lost.
      const share = (Math.min(to, start + press) - Math.max(from, start)) / press;
      if (share > 0) bump(wx, wz, reach, -push * share * tick, false);
    } else if (lasts === undefined) {
      if (start >= from && start < to) bump(wx, wz, reach, amplitude);
    } else if (to > start && from < start + lasts) {
      // A wake: its maker presses a hollow into the water where it comes to and fills the one where it was, so no water is gained or lost.
      const place = time => {
        if (path) {
          let low = 0, high = path.length - 1;
          while (high > low + 1) {
            const mid = (low + high) >>> 1;
            if (path[mid][0] > time) high = mid;
            else low = mid;
          }
          const [t0, x0, z0] = path[low], [t1, x1, z1] = path[high];
          const phase = Math.min(1, Math.max(0, (time - t0) / (t1 - t0)));
          const share = smooth ? phase * phase * (3 - 2 * phase) : phase;
          return [x0 + (x1 - x0) * share, z0 + (z1 - z0) * share];
        }
        const share = Math.min(1, Math.max(0, (time - start) / lasts));
        return [wx + (toX - wx) * share, wz + (toZ - wz) * share];
      };
      if (from > start) bump(...place(from), reach, amplitude);
      if (to < start + lasts) bump(...place(to), reach, -amplitude);
    }
  }
}

// A solid part given waves, as it stands at a time: a ripple lifts points in a spreading ring; each wave moves a point up and down by half its height and, by
// its steepness, toward the crest (a Gerstner wave). A part that lies flat and faces up gets the waves' own normals.
// Stepped water (a first wave holding `pool`) is instead a grid of heights stepped through time from 0 by the wave equation:
// each drop is laid on it at its start, a wake along its path, and the grid's edges are walls the water bounces off.
// Keep the last two heights and a bounded set of earlier pairs. A seek restores the closest pair at or before its target.
export function waveMesh({ waves, polygons, center, normals: _, tangents: _t, shapes: __, shapeClips: ___, ...part }, seconds, context = waveMesh) {
  const flat = polygons.every(polygon => polygon.every(point => Math.abs(point[1] - polygon[0][1]) < 1e-9) &&
    (polygon[1][2] - polygon[0][2]) * (polygon[2][0] - polygon[0][0]) - (polygon[1][0] - polygon[0][0]) * (polygon[2][2] - polygon[0][2]) > 0);
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  const normals = [];
  const pool = waves[0]?.pool;
  let level;
  if (pool) {
    const kept = context.pools ??= new Map();
    const { width, depth, cell, across, along, tick, plain, hold, wanted, target, size } = waterGrid(pool, seconds);
    const key = JSON.stringify(waves);
    let state = kept.get(key);
    if (!state) {
      const capacity = Math.max(0, Math.min(32, Math.floor((context.checkpointBytes ?? 8 * 1024 * 1024) / (size * 16))));
      state = { steps: 0, now: new Float64Array(size), before: new Float64Array(size), next: new Float64Array(size),
        saved: new Map(), capacity, stride: 8 };
      if (kept.size >= 4) kept.delete(kept.keys().next().value);
      kept.set(key, state);
    } else if (kept.size > 1) {
      kept.delete(key);
      kept.set(key, state);
    }
    // A forward jump after a rewind can also skip to an existing checkpoint.
    const { saved, capacity } = state;
    let best = state.steps <= target ? state.steps : 0;
    if (state.steps > target || target - state.steps >= state.stride) {
      for (const step of saved.keys()) if (step > best && step <= target) best = step;
    }
    if (best !== state.steps) {
      if (best) {
        state.now.set(saved.get(best).now);
        state.before.set(saved.get(best).before);
      } else {
        state.now.fill(0);
        state.before.fill(0);
      }
      state.steps = best;
      if (context.stats) {
        const field = best ? 'restores' : 'restarts';
        context.stats[field] = (context.stats[field] ?? 0) + 1;
      }
    }
    if (context.stats) context.stats.steps = (context.stats.steps ?? 0) + target - state.steps;
    // A round bump of water `amount` high at its middle and `reach` wide from there, added without any motion of its own.
    const bump = (bx, bz, reach, amount, both = true) => {
      const original = both ? 0 : state.now.reduce((sum, value) => sum + value, 0);
      const [c0, c1, r0, r1] = [(bx - reach + width / 2) / cell - 0.5, (bx + reach + width / 2) / cell - 0.5, (bz - reach + depth / 2) / cell - 0.5, (bz + reach + depth / 2) / cell - 0.5];
      for (let row = Math.max(0, Math.ceil(r0)); row <= Math.min(along - 1, Math.floor(r1)); row++) {
        for (let column = Math.max(0, Math.ceil(c0)); column <= Math.min(across - 1, Math.floor(c1)); column++) {
          const far = Math.hypot((column + 0.5) * cell - width / 2 - bx, (row + 0.5) * cell - depth / 2 - bz) / reach;
          if (far >= 1) continue;
          const more = amount * (Math.cos(far * Math.PI) + 1) / 2;
          state.now[row * across + column] += more;
          if (both) state.before[row * across + column] += more;
        }
      }
      if (!both) {
        const lift = (original - state.now.reduce((sum, value) => sum + value, 0)) / state.now.length;
        for (let at = 0; at < state.now.length; at++) state.now[at] += lift;
      }
    };
    while (state.steps < target) {
      const { now, before, next } = state;
      for (let row = 0; row < along; row++) {
        const up = row > 0 ? across : 0, down = row < along - 1 ? across : 0;
        for (let column = 0; column < across; column++) {
          const at = row * across + column;
          const left = column > 0 ? 1 : 0, right = column < across - 1 ? 1 : 0;
          // Plain water is stepped from its four neighbors only, with no evening out: crisper rings, a little unlike along the grid and across it.
          if (plain) {
            next[at] = ((now[at - up] + now[at + down] + now[at - left] + now[at + right]) / 2 - before[at]) * hold;
            continue;
          }
          // The nine cells about this one, weighed so that waves run alike in every direction.
          const bend = (4 * (now[at - up] + now[at + down] + now[at - left] + now[at + right]) +
            now[at - up - left] + now[at - up + right] + now[at + down - left] + now[at + down + right] - 20 * now[at]) / 6;
          const previous = (4 * (before[at - up] + before[at + down] + before[at - left] + before[at + right]) +
            before[at - up - left] + before[at - up + right] + before[at + down - left] + before[at + down + right] - 20 * before[at]) / 6;
          // Its motion is evened out a little with its neighbors', which calms the ripples a cell or two long that the grid cannot carry.
          next[at] = now[at] + (now[at] - before[at]) * hold + bend / 4 + (bend - previous) * 0.08;
        }
      }
      [state.now, state.before, state.next] = [next, now, before];
      state.steps++;
      waterPulses(waves, state.steps - 1, tick, bump);
      // Double spacing as a shot grows, keeping early and late checkpoints at the same density.
      if (capacity && state.steps % state.stride === 0 && !saved.has(state.steps)) {
        if (saved.size >= capacity) {
          state.stride *= 2;
          for (const step of saved.keys()) if (step % state.stride) saved.delete(step);
        }
        if (state.steps % state.stride === 0) saved.set(state.steps, { now: state.now.slice(), before: state.before.slice() });
      }
    }
    if (context.stats) {
      context.stats.checkpoints = saved.size;
      context.stats.checkpointBytes = saved.size * size * 16;
    }
    // Between the two last grids for the time between their steps, and between cells for the place between their middles.
    const between = wanted - (state.steps - 1);
    level = (x, z) => {
      // A place past a wall reads the water as far inside it, so the water does not lean across the wall.
      const inside = (place, side) => Math.abs(place) > side / 2 ? Math.sign(place) * Math.max(0, side - Math.abs(place)) : place;
      const [gx, gz] = [Math.min(across - 1, Math.max(0, (inside(x, width) + width / 2) / cell - 0.5)), Math.min(along - 1, Math.max(0, (inside(z, depth) + depth / 2) / cell - 0.5))];
      const [column, row] = [Math.min(across - 2, Math.floor(gx)), Math.min(along - 2, Math.floor(gz))];
      const [fx, fz, at] = [gx - column, gz - row, row * across + column];
      const read = grid => (grid[at] * (1 - fx) + grid[at + 1] * fx) * (1 - fz) + (grid[at + across] * (1 - fx) + grid[at + across + 1] * fx) * fz;
      return read(state.before) * (1 - between) + read(state.now) * between;
    };
    level.cell = cell;
  }
  const moved = polygons.map(polygon => {
    const turned = [];
    normals.push(turned);
    return polygon.map(point => {
      const [x, y, z] = point.map((value, axis) => value + center[axis]);
      let [dx, dy, dz, nx, ny, nz] = [0, 0, 0, 0, 1, 0];
      if (level) {
        dy = level(x, z);
        nx = (level(x - level.cell, z) - level(x + level.cell, z)) / (2 * level.cell);
        nz = (level(x, z - level.cell) - level(x, z + level.cell)) / (2 * level.cell);
      }
      for (const { k, amplitude, pinch, rate, x: wx, z: wz, start, speed, width, fade } of level ? [] : waves) {
        if (start !== undefined) {
          // A ripple: a ring of crests `width` deep that leaves (wx, wz) at `start`, runs outward at `speed` and dies away over `fade`.
          const age = seconds - start;
          if (age < 0) continue;
          const [ox, oz] = [x - wx, z - wz];
          const reach = Math.hypot(ox, oz);
          const behind = reach - speed * age;
          const strength = amplitude * Math.exp(-age / fade - (behind / width) ** 2);
          dy += strength * Math.cos(k * behind);
          if (reach > 1e-9) {
            const slope = strength * (-2 * behind / (width * width) * Math.cos(k * behind) - k * Math.sin(k * behind));
            nx -= slope * ox / reach;
            nz -= slope * oz / reach;
          }
          continue;
        }
        const phase = k * (wx * x + wz * z) - rate * seconds;
        const cosine = Math.cos(phase);
        const sine = Math.sin(phase);
        dx += pinch * wx * cosine;
        dz += pinch * wz * cosine;
        dy += amplitude * sine;
        nx -= wx * k * amplitude * cosine;
        nz -= wz * k * amplitude * cosine;
        ny -= pinch * k * sine;
      }
      const length = Math.hypot(nx, ny, nz);
      turned.push([nx, ny, nz].map(value => Math.round(value / length * 1e5) / 1e5));
      const next = [x + dx, y + dy, z + dz];
      for (let axis = 0; axis < 3; axis++) {
        low[axis] = Math.min(low[axis], next[axis]);
        high[axis] = Math.max(high[axis], next[axis]);
      }
      return next;
    });
  });
  const middle = low.map((value, axis) => (value + high[axis]) / 2);
  return {
    ...part, kind: 'solid', center: middle, size: low.map((value, axis) => Math.max(high[axis] - value, 0.001)),
    polygons: moved.map(polygon => polygon.map(point => point.map((value, axis) => value - middle[axis]))),
    ...(flat && { normals }),
  };
}
