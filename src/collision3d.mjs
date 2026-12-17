// The same bounded, integer-millimeter collision queries run in the CLI and packaged players.
export function createCollision3d(fault) {
  const axes = [0, 1, 2];
  const scale = 1000;
  const area = 10_000 * scale;
  const rayIndexes = new WeakMap();
  const leafSize = 8;
  const indexedBoxCount = 16;
  const coordinates = point => [point.x, point.y, point.z];
  const mm = value => Math.round(value * scale) || 0;
  const vector = ({ x, y, z }) => [mm(x), mm(y), mm(z)];
  const point = ([x, y, z]) => ({ x: x / scale, y: y / scale, z: z / scale });
  const fail = (message, loc) => fault('RG428', message, loc);
  const plus = (a, b) => a.map((value, axis) => value + b[axis]);
  const minus = (a, b) => a.map((value, axis) => value - b[axis]);
  const inside = (at, low, high) => axes.every(axis => at[axis] > low[axis] && at[axis] < high[axis]);

  function collider(id, low, high, layer, sensor, loc) {
    if (!/^[A-Za-z_][\w-]{0,63}$/.test(id)) fail('Collider IDs need 1–64 letters, digits, underscores or hyphens and start with a letter or underscore.', loc);
    if (!Number.isSafeInteger(layer) || layer < 1 || layer > 65535) fail('Collision layers use nonzero masks from 1 to 65535.', loc);
    if (axes.some(axis => low[axis] < -area || high[axis] > area || low[axis] >= high[axis])) {
      fail('Each collider must have positive millimeter extents and fit inside ±10,000m.', loc);
    }
    return { id, low, high, layer, sensor };
  }

  function positiveHalf(half, loc) {
    const extent = vector(half);
    if (extent.some(value => value < 1)) fail('Box half extents must round to at least 1mm per axis.', loc);
    return extent;
  }

  function box(id, at, half, layer, sensor, loc) {
    const center = vector(at);
    const extent = positiveHalf(half, loc);
    return collider(id, minus(center, extent), plus(center, extent), layer, sensor, loc);
  }

  function fromMesh(id, mesh, at, layer, sensor, loc) {
    const offset = coordinates(at);
    return mesh.map(({ center, size }, index) => {
      // Round proxy faces outward so even a submillimeter mesh part stays inside its proxy.
      const low = center.map((value, axis) => Math.floor((value + offset[axis] - size[axis] / 2) * scale));
      const high = center.map((value, axis) => Math.ceil((value + offset[axis] + size[axis] / 2) * scale));
      return collider(`${id}_${index}`, low, high, layer, sensor, loc);
    });
  }

  // These are properties of a contact with the fixed surface. Omitted
  // coefficients keep the earlier override, or the moving body's value.
  function contact(box, bounce, friction, rolling, loc) {
    if (box.sensor) fail('Only solid colliders have a contact response.', loc);
    const response = { ...box.response };
    for (const [key, value] of Object.entries({ bounce, friction, rolling })) {
      if (value == null) continue;
      if (!(value >= 0 && value <= 1)) fail('Surface ' + key + ' runs from 0 to 1.', loc);
      response[key] = value;
    }
    return { ...box, response };
  }

  function world(colliders, loc) {
    if (colliders.length > 512) fail('A collision world can contain up to 512 boxes.', loc);
    const ordered = [...colliders].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    for (let index = 1; index < ordered.length; index++) {
      if (ordered[index - 1].id === ordered[index].id) fail(`Duplicate collider ID ${ordered[index].id}.`, loc);
    }
    return { colliders: ordered };
  }

  function checkMask(mask, loc) {
    if (!Number.isSafeInteger(mask) || mask < 0 || mask > 65535) fail('Query masks must be from 0 to 65535.', loc);
  }

  function selected(target, mask, loc) {
    checkMask(mask, loc);
    return target.colliders.filter(collider => (collider.layer & mask) !== 0);
  }

  // Fractions carry integer numerators and positive denominators. With the world bound,
  // cross-products remain safe integers, including equal-time contacts on different axes.
  const compare = (a, b) => a.n * b.d - b.n * a.d;
  const end = { n: 1, d: 1 };

  function cast(from, delta, low, high, solid) {
    let entryNumerator = 0;
    let entryDenominator = 1;
    let exitNumerator = 1;
    let exitDenominator = 1;
    const normal = [0, 0, 0];
    let interval = -1;
    for (const axis of axes) {
      const p = from[axis];
      const d = delta[axis];
      if (!d) {
        if (solid ? p <= low[axis] || p >= high[axis] : p < low[axis] || p > high[axis]) return;
        continue;
      }
      const direction = Math.sign(d);
      const denominator = Math.abs(d);
      const entry = direction > 0 ? low[axis] - p : p - high[axis];
      const exit = direction > 0 ? high[axis] - p : p - low[axis];
      const ordering = entry * entryDenominator - entryNumerator * denominator;
      if (ordering > 0) {
        entryNumerator = entry;
        entryDenominator = denominator;
        normal.fill(0);
      }
      if (ordering >= 0) normal[axis] = -direction;
      if (exit * exitDenominator < exitNumerator * denominator) {
        exitNumerator = exit;
        exitDenominator = denominator;
      }
      interval = entryNumerator * exitDenominator - exitNumerator * entryDenominator;
      if (interval > 0) return;
    }
    if (solid) {
      if (!normal.some(Boolean)) return;
      // An isolated tangent does not enter a solid. Arrival exactly on a face still counts.
      if (interval === 0 && entryNumerator < entryDenominator) return;
      if (entryNumerator === entryDenominator && axes.some(axis =>
        from[axis] + delta[axis] === low[axis] && delta[axis] < 0 ||
        from[axis] + delta[axis] === high[axis] && delta[axis] > 0)) return;
    }
    return { first: { n: entryNumerator, d: entryDenominator }, normal };
  }

  const expanded = ({ low, high }, half) => [minus(low, half), plus(high, half)];
  const distance = (delta, time) => delta.map(value => Math.trunc(value * time.n / time.d) || 0);

  function overlap(target, at, half, mask, sensors, loc) {
    const center = vector(at);
    const extent = positiveHalf(half, loc);
    return selected(target, mask, loc).filter(collider =>
      collider.sensor === sensors && inside(center, ...expanded(collider, extent))).map(({ id }) => id);
  }

  function sweep(target, at, half, delta, mask, loc) {
    const { center, blocked, grounded, contacts, triggers } =
      travel(selected(target, mask, loc), vector(at), positiveHalf(half, loc), vector(delta), loc);
    return { at: point(center), blockedX: blocked[0], blockedY: blocked[1], blockedZ: blocked[2], grounded, contacts, triggers };
  }

  function travel(colliders, center, extent, remaining, loc, slope = false, self) {
    const destination = plus(center, remaining);
    const goingUp = remaining[1] > 0;
    if (destination.some(value => Math.abs(value) > area)) fail('The requested move must end inside ±10,000m.', loc);
    // A slide only shortens each component of this sweep. Include face touches
    // for sensors and the 1mm support probe below the lowest possible center.
    const minX = Math.min(center[0], destination[0]) - extent[0], maxX = Math.max(center[0], destination[0]) + extent[0];
    const minY = Math.min(center[1], destination[1]) - extent[1] - 1, maxY = Math.max(center[1], destination[1]) + extent[1];
    const minZ = Math.min(center[2], destination[2]) - extent[2], maxZ = Math.max(center[2], destination[2]) + extent[2];
    const solids = [], sensors = [];
    for (const collider of colliders) {
      const { low, high } = collider;
      if (collider === self || high[0] < minX || low[0] > maxX || high[2] < minZ || low[2] > maxZ ||
          high[1] < minY || low[1] > maxY) continue;
      const list = collider.sensor ? sensors : solids;
      list.push({ id: collider.id, low: minus(low, extent), high: plus(high, extent) });
    }
    const overlap = solids.find(({ low, high }) => inside(center, low, high));
    if (overlap) fail(`A moving box starts inside collider ${overlap.id}. Choose a clear starting position.`, loc);
    const blocked = [false, false, false];
    const contacts = new Set();
    const triggers = new Set();
    const struck = [];

    function sense(travel) {
      for (const { id, low, high } of sensors) {
        if (cast(center, travel, low, high, false)) triggers.add(id);
      }
    }
    for (let iteration = 0; iteration < 3 && remaining.some(Boolean); iteration++) {
      let first = end;
      let hits = [];
      for (const { id, low, high } of solids) {
        const result = cast(center, remaining, low, high, true);
        if (!result) continue;
        const order = compare(result.first, first);
        if (order < 0) {
          hits = [];
          first = result.first;
        }
        if (order <= 0) hits.push({ id, normal: result.normal });
      }
      const travel = distance(remaining, first);
      sense(travel);
      center = plus(center, travel);
      remaining = minus(remaining, travel);
      for (const { id, normal } of hits) {
        contacts.add(id);
        for (const axis of axes) {
          if (!normal[axis]) continue;
          blocked[axis] = true;
          remaining[axis] = 0;
          struck.push({ id, axis });
        }
      }
      // A wall changes the projected path. A ceiling can only be reached
      // by climbing. Re-query the ground before spending either remainder.
      if (slope && (blocked[0] || blocked[2] || blocked[1] && goingUp)) break;
    }
    sense([0, 0, 0]);
    const support = solids.filter(({ low, high }) => cast(center, [0, -1, 0], low, high, true)?.normal[1] === 1).map(({ id }) => id);
    return { center, blocked, grounded: support.length > 0, contacts: [...contacts], triggers: [...triggers], struck, support };
  }

  const bodyLimit = 64;
  const speedLimit = 1_000_000;

  function body(id, at, half, velocity, mass, bounce, friction, loc) {
    const shape = box(id, at, half, 1, false, loc);
    const speed = coordinates(velocity).map(value => value * scale || 0);
    if (!speed.every(value => Math.abs(value) <= speedLimit)) fail('A body moves at up to 1000 m/s per axis.', loc);
    if (!(mass >= 0.001 && mass <= 1_000_000)) fail('A body has a mass from 0.001 to 1000000.', loc);
    if (!(bounce >= 0 && bounce <= 1) || !(friction >= 0 && friction <= 1)) fail('Body bounce and friction run from 0 to 1.', loc);
    const center = shape.low.map((low, axis) => (low + shape.high[axis]) / 2);
    return { id, at: point(center), half: point(minus(shape.high, center)), velocity: point(speed), mass, bounce, friction, grounded: false, contacts: [], triggers: [], carry: point([0, 0, 0]) };
  }

  // Bodies move one at a time in list order, each swept against the world and the other bodies,
  // so no two boxes ever overlap. A struck body takes momentum along the struck axis.
  function simulate(target, bodies, seconds, gravity, mask, loc) {
    if (bodies.length > bodyLimit) fail(`A simulation step moves up to ${bodyLimit} bodies.`, loc);
    if (!(seconds > 0 && seconds <= 0.25)) fail('A simulation step lasts more than 0s and at most 250ms.', loc);
    if (!(Math.abs(gravity) <= 1000)) fail('Gravity is between −1000 and 1000 m/s².', loc);
    const obstacles = selected(target, mask, loc);
    const names = new Set(target.colliders.map(({ id }) => id));
    const state = bodies.map(item => {
      if (names.has(item.id)) fail(`Body ${item.id} repeats the ID of a collider or another body.`, loc);
      names.add(item.id);
      return { ...item, center: vector(item.at), extent: vector(item.half), speed: coordinates(item.velocity).map(value => value * scale), part: coordinates(item.carry).map(value => value * scale), supported: item.grounded, contacts: new Set(), triggers: new Set() };
    });
    const index = new Map(state.map((item, at) => [item.id, at]));
    let surfaces;
    for (const box of obstacles) if (!box.sensor && box.response) (surfaces ??= new Map()).set(box.id, box.response);
    // Keep fixed boxes first, followed by one proxy per body in list order.
    // Later bodies must see earlier moves made during this very step.
    for (const item of state) {
      item.proxy = { id: item.id, sensor: false, low: minus(item.center, item.extent), high: plus(item.center, item.extent) };
      obstacles.push(item.proxy);
    }
    const fall = gravity * seconds * scale;
    const clampSpeed = value => Math.max(-speedLimit, Math.min(speedLimit, value)) || 0;
    for (const item of state) item.speed[1] = clampSpeed(item.speed[1] - fall);
    for (const item of state) {
      // Whole millimeters move now. The fraction is carried to the next step so speed is not rounded away.
      const wanted = item.speed.map((value, axis) => value * seconds + item.part[axis]);
      const step = wanted.map(value => Math.round(value) || 0);
      item.part = wanted.map((value, axis) => value - step[axis] || 0);
      const moved = travel(obstacles, item.center, item.extent, step, loc, false, item.proxy);
      item.center = moved.center;
      for (const axis of axes) {
        item.proxy.low[axis] = item.center[axis] - item.extent[axis];
        item.proxy.high[axis] = item.center[axis] + item.extent[axis];
      }
      for (const id of moved.contacts) item.contacts.add(id);
      for (const id of moved.triggers) item.triggers.add(id);
      for (const axis of axes) {
        if (!moved.blocked[axis]) continue;
        item.part[axis] = 0;
        const hits = moved.struck.filter(hit => hit.axis === axis);
        const partner = hits.every(hit => index.has(hit.id)) ? state[index.get(hits[0].id)] : undefined;
        const before = item.speed[axis];
        // A body that rests on something acts as part of the ground for whatever lands on it.
        if (partner && !(axis === 1 && before < 0 && partner.supported)) {
          const spring = Math.max(item.bounce, partner.bounce);
          const total = item.mass + partner.mass;
          const closing = before - partner.speed[axis];
          const shared = (item.mass * before + partner.mass * partner.speed[axis]) / total;
          item.speed[axis] = clampSpeed(shared - partner.mass * spring * closing / total);
          partner.speed[axis] = clampSpeed(shared + item.mass * spring * closing / total);
          partner.contacts.add(item.id);
        } else {
          // Fixed boxes precede dynamic ones in travel(), in lexical ID order.
          const spring = partner ? Math.max(item.bounce, partner.bounce) : (surfaces?.get(hits[0].id)?.bounce ?? item.bounce);
          const lively = Math.abs(before) > 4 * Math.abs(fall) + 50;
          item.speed[axis] = lively ? clampSpeed(-before * spring) : 0;
        }
      }
      item.supported = moved.grounded && gravity >= 0;
      if (item.supported && item.speed[1] <= 0) {
        const carrier = moved.support.map(id => state[index.get(id)]).find(Boolean);
        const grip = (surfaces?.get(moved.support[0])?.friction ?? item.friction) * Math.abs(fall);
        for (const axis of [0, 2]) {
          const base = moved.support.length === 1 && carrier ? carrier.speed[axis] : 0;
          const slip = item.speed[axis] - base;
          item.speed[axis] = clampSpeed(base + Math.sign(slip) * Math.max(0, Math.abs(slip) - grip));
        }
      }
    }
    return state.map(({ id, center, half, speed, part, mass, bounce, friction, supported, contacts, triggers }) => ({
      id, at: point(center), half, velocity: point(speed), mass, bounce, friction, grounded: supported,
      contacts: [...contacts].sort(), triggers: [...triggers].sort(), carry: point(part),
    }));
  }

  const directions = { 'x+': [0, 1], 'x-': [0, -1], 'z+': [2, 1], 'z-': [2, -1] };

  // A ramp is a staircase of solid boxes; a walker climbs it when each rise fits its step.
  function ramp(id, at, half, toward, steps, layer, loc) {
    const whole = box(id, at, half, layer, false, loc);
    if (!Object.hasOwn(directions, toward)) fail('A ramp rises toward "x+", "x-", "z+" or "z-".', loc);
    if (!Number.isSafeInteger(steps) || steps < 2 || steps > 64) fail('A ramp has from 2 to 64 steps.', loc);
    const [axis, sign] = directions[toward];
    const run = whole.high[axis] - whole.low[axis];
    const rise = whole.high[1] - whole.low[1];
    if (run < steps || rise < steps) fail('Each ramp step must be at least 1mm long and 1mm high.', loc);
    return Array.from({ length: steps }, (_, index) => {
      const near = Math.round(run * index / steps);
      const far = Math.round(run * (index + 1) / steps);
      const low = [...whole.low];
      const high = [...whole.high];
      low[axis] = sign > 0 ? whole.low[axis] + near : whole.high[axis] - far;
      high[axis] = sign > 0 ? whole.low[axis] + far : whole.high[axis] - near;
      high[1] = whole.low[1] + Math.round(rise * (index + 1) / steps);
      return collider(`${id}_${index}`, low, high, layer, false, loc);
    });
  }

  const coyote = 0.1;
  const buffer = 0.12;

  function walker(at, half, speed, jump, step, loc) {
    const shape = box('walker', at, half, 1, false, loc);
    if (!(speed >= 0 && speed <= 100)) fail('A walker moves at 0 to 100 m/s.', loc);
    if (!(jump >= 0 && jump <= 100)) fail('A walker jumps 0m to 100m high.', loc);
    if (!(step >= 0 && step <= 10)) fail('A walker steps up 0m to 10m.', loc);
    const center = shape.low.map((low, axis) => (low + shape.high[axis]) / 2);
    return {
      at: point(center), half: point(minus(shape.high, center)), velocity: point([0, 0, 0]), speed, jump, step: mm(step) / scale,
      grounded: false, contacts: [], triggers: [], air: 1, wish: 0, held: false, carry: point([0, 0, 0]),
    };
  }

  // A walker is moved by intent, not by forces: it goes where it is steered, climbs steps, stays on
  // the ground when walking down them, and jumps slightly early or late without missing.
  function walk(target, mover, x, z, jump, seconds, gravity, bodies, mask, loc, terrain) {
    if (!(seconds > 0 && seconds <= 0.25)) fail('A walk step lasts more than 0s and at most 250ms.', loc);
    if (!(gravity >= 0 && gravity <= 1000)) fail('A walker needs gravity from 0 to 1000 m/s².', loc);
    if (!(Math.abs(x) <= 1 && Math.abs(z) <= 1)) fail('Walk directions run from −1 to 1 on each axis.', loc);
    if (bodies.length > bodyLimit) fail(`A walker meets up to ${bodyLimit} bodies.`, loc);
    const center = vector(mover.at);
    const extent = vector(mover.half);
    const names = bodies.length || terrain ? new Set(target.colliders.map(({ id }) => id)) : null;
    const boxes = bodies.map(item => {
      if (names.has(item.id)) fail(`Body ${item.id} repeats the ID of a collider or another body.`, loc);
      names.add(item.id);
      const at = vector(item.at);
      const half = vector(item.half);
      return { id: item.id, sensor: false, low: minus(at, half), high: plus(at, half) };
    // Bodies do not see the walker, so one may have moved into it. It is ignored until they part.
    }).filter(item => !inside(center, ...expanded(item, extent)));
    if (terrain) {
      if (!(terrain.maxSlope >= 0 && terrain.maxSlope <= 90)) fail('A walker climbs slopes from 0deg to 90deg.', loc);
      if (!/^[A-Za-z_][\w-]{0,63}$/.test(terrain.id) || names.has(terrain.id)) fail('The ground needs a valid, unique collider ID.', loc);
    }
    const colliders = selected(target, mask, loc);
    if (boxes.length) colliders.push(...boxes);
    const contacts = new Set();
    const triggers = new Set();
    const note = moved => {
      for (const id of moved.contacts) contacts.add(id);
      for (const id of moved.triggers) triggers.add(id);
    };
    const length = Math.hypot(x, z);
    const shrink = length > 1 ? 1 / length : 1;
    const part = coordinates(mover.carry).map(value => value * scale);
    let rising = mover.velocity.y * scale;
    let wish = jump && !mover.held ? buffer : Math.max(0, mover.wish - seconds);
    let jumped = false;
    if (wish > 0 && mover.jump > 0 && gravity > 0 && (mover.grounded || mover.air <= coyote)) {
      rising = Math.sqrt(2 * gravity * mover.jump) * scale;
      wish = 0;
      jumped = true;
    } else if (mover.held && !jump && rising > 0) {
      rising /= 2; // Letting go early makes a shorter jump.
    }
    rising = Math.max(-speedLimit, rising - gravity * seconds * scale);
    const wanted = [x * shrink * mover.speed * scale * seconds + part[0], rising * seconds + part[1], z * shrink * mover.speed * scale * seconds + part[2]];
    const whole = wanted.map(value => Math.round(value) || 0);
    const rest = wanted.map((value, axis) => value - whole[axis] || 0);
    function result(position, blockedFlat, supported) {
      if (blockedFlat[0]) rest[0] = 0;
      if (blockedFlat[1]) rest[2] = 0;
      const grounded = supported && rising <= 0;
      return {
        ...mover, at: point(position),
        velocity: point([blockedFlat[0] ? 0 : x * shrink * mover.speed * scale, rising, blockedFlat[1] ? 0 : z * shrink * mover.speed * scale]),
        grounded, contacts: [...contacts].sort(), triggers: [...triggers].sort(),
        air: grounded ? 0 : jumped ? 1 : Math.min(1, mover.air + seconds), wish, held: jump, carry: point(rest),
      };
    }
    if (terrain) {
      const sweep = (at, delta) => {
        terrain.charge(1 + colliders.length * 4);
        return travel(colliders, at, extent, delta, loc, true);
      };
      const moved = terrain.walk(terrain, center, extent, whole, mm(mover.step), mover.grounded && !jumped,
        rising <= 0, sweep, message => fail(message, loc));
      note(moved);
      if (moved.blocked[1]) {
        rising = 0;
        rest[1] = 0;
      }
      return result(moved.center, [moved.blocked[0], moved.blocked[2]], moved.grounded);
    }
    const flat = [whole[0], 0, whole[2]];
    const reach = at => (at[0] - center[0]) ** 2 + (at[2] - center[2]) ** 2;
    let moved = travel(colliders, center, extent, flat, loc);
    const height = mm(mover.step);
    let stepped = false;
    if ((moved.blocked[0] || moved.blocked[2]) && mover.grounded && !jumped && height > 0) {
      const up = travel(colliders, center, extent, [0, height, 0], loc);
      const lift = up.center[1] - center[1];
      const over = lift > 0 ? travel(colliders, up.center, extent, flat, loc) : undefined;
      const down = over ? travel(colliders, over.center, extent, [0, -lift, 0], loc) : undefined;
      if (down?.grounded && reach(down.center) > reach(moved.center)) {
        for (const id of [...up.triggers, ...over.triggers, ...down.triggers]) triggers.add(id);
        for (const id of over.contacts) contacts.add(id);
        moved = { ...down, blocked: over.blocked };
        stepped = true;
      }
    }
    if (!stepped) note(moved);
    const blockedFlat = [moved.blocked[0], moved.blocked[2]];
    let fall = travel(colliders, moved.center, extent, [0, whole[1], 0], loc);
    note(fall);
    if (fall.blocked[1]) {
      rising = 0;
      rest[1] = 0;
    }
    if (mover.grounded && !jumped && !fall.grounded && height > 0) {
      const snap = travel(colliders, fall.center, extent, [0, -height, 0], loc);
      if (snap.grounded) {
        note(snap);
        fall = snap;
        rising = 0;
        rest[1] = 0;
      }
    }
    return result(fall.center, blockedFlat, fall.grounded);
  }

  function rayIndex(colliders) {
    const low = [area, area, area];
    const high = [-area, -area, -area];
    let layers = 0;
    for (const collider of colliders) {
      layers |= collider.layer;
      for (const axis of axes) {
        low[axis] = Math.min(low[axis], collider.low[axis]);
        high[axis] = Math.max(high[axis], collider.high[axis]);
      }
    }
    if (colliders.length <= leafSize) return { low, high, layers, colliders };
    const axis = axes.reduce((best, axis) => high[axis] - low[axis] > high[best] - low[best] ? axis : best);
    colliders.sort((a, b) => a.low[axis] + a.high[axis] - b.low[axis] - b.high[axis]);
    const middle = colliders.length >> 1;
    return { low, high, layers, axis, left: rayIndex(colliders.slice(0, middle)), right: rayIndex(colliders.slice(middle)) };
  }

  // Sphere queries and thin rays share the same lazy index.
  function spatialIndex(world) {
    if (world.colliders.length < indexedBoxCount) return world;
    if (!rayIndexes.has(world)) rayIndexes.set(world, rayIndex(world.colliders.slice()));
    return rayIndexes.get(world);
  }

  // A ray is asked for far more often than anything else here, so its slab test keeps the
  // segment and the latest entry in plain numbers instead of building arrays and objects.
  // It answers exactly as cast(from, delta, low, high, false) does.
  let sx = 0, sy = 0, sz = 0, dx = 0, dy = 0, dz = 0;
  let entryN = 0, entryD = 1, exitN = 1, exitD = 1, faceX = 0, faceY = 0, faceZ = 0;

  function slab(p, d, low, high, axis) {
    if (!d) return p >= low && p <= high;
    const forward = d > 0;
    const denominator = forward ? d : -d;
    const entry = forward ? low - p : p - high;
    const exit = forward ? high - p : p - low;
    const ordering = entry * entryD - entryN * denominator;
    if (ordering > 0) {
      entryN = entry;
      entryD = denominator;
      faceX = faceY = faceZ = 0;
    }
    if (ordering >= 0) {
      const face = forward ? -1 : 1;
      if (axis === 0) faceX = face; else if (axis === 1) faceY = face; else faceZ = face;
    }
    if (exit * exitD < exitN * denominator) {
      exitN = exit;
      exitD = denominator;
    }
    return entryN * exitD - exitN * entryD <= 0;
  }

  function enters(low, high) {
    entryN = 0;
    entryD = exitN = exitD = 1;
    faceX = faceY = faceZ = 0;
    return slab(sx, dx, low[0], high[0], 0) && slab(sy, dy, low[1], high[1], 1) && slab(sz, dz, low[2], high[2], 2);
  }

  function ray(target, from, to, mask, sensors, loc) {
    checkMask(mask, loc);
    sx = mm(from.x); sy = mm(from.y); sz = mm(from.z);
    const ex = mm(to.x), ey = mm(to.y), ez = mm(to.z);
    dx = ex - sx; dy = ey - sy; dz = ez - sz;
    // Most candidates miss the segment's own bounds without requiring a slab test.
    const minX = sx < ex ? sx : ex, maxX = sx < ex ? ex : sx;
    const minY = sy < ey ? sy : ey, maxY = sy < ey ? ey : sy;
    const minZ = sz < ez ? sz : ez, maxZ = sz < ez ? ez : sz;
    let found, nearN = 0, nearD = 1, nearX = 0, nearY = 0, nearZ = 0;
    const colliders = target.colliders;
    if (mask && colliders.length < indexedBoxCount) {
      // A small world is walked in place, with no helper built for the call.
      for (let index = 0; index < colliders.length; index++) {
        const collider = colliders[index];
        const { low, high } = collider;
        if (!(collider.layer & mask) || collider.sensor && !sensors || high[0] < minX || low[0] > maxX ||
          high[1] < minY || low[1] > maxY || high[2] < minZ || low[2] > maxZ || !enters(low, high)) continue;
        const order = found ? entryN * nearD - nearN * entryD : -1;
        if (order < 0 || order === 0 && collider.id < found.id) {
          found = collider;
          nearN = entryN; nearD = entryD; nearX = faceX; nearY = faceY; nearZ = faceZ;
        }
      }
    } else if (mask) {
      const intersect = collider => {
        const { low, high } = collider;
        if (!(collider.layer & mask) || collider.sensor && !sensors || high[0] < minX || low[0] > maxX ||
          high[1] < minY || low[1] > maxY || high[2] < minZ || low[2] > maxZ || !enters(low, high)) return;
        const order = found ? entryN * nearD - nearN * entryD : -1;
        if (order < 0 || order === 0 && collider.id < found.id) {
          found = collider;
          nearN = entryN; nearD = entryD; nearX = faceX; nearY = faceY; nearZ = faceZ;
        }
      };
      function visit(node) {
        const { low, high } = node;
        if (!(node.layers & mask) || high[0] < minX || low[0] > maxX || high[1] < minY || low[1] > maxY ||
          high[2] < minZ || low[2] > maxZ || !enters(low, high) || found && entryN * nearD - nearN * entryD > 0) return;
        if (node.colliders) {
          for (const collider of node.colliders) intersect(collider);
        } else if ((node.axis === 0 ? dx : node.axis === 1 ? dy : dz) >= 0) {
          visit(node.left);
          visit(node.right);
        } else {
          visit(node.right);
          visit(node.left);
        }
      }
      visit(spatialIndex(target));
    }
    if (!found) return { variant: 'None', values: [] };
    const ratio = nearN / nearD;
    return { variant: 'Some', values: [{
      id: found.id, at: { x: (sx + dx * ratio) / scale, y: (sy + dy * ratio) / scale, z: (sz + dz * ratio) / scale },
      distance: Math.hypot(dx, dy, dz) * ratio / scale, normalX: nearX, normalY: nearY, normalZ: nearZ,
    }] };
  }

  return { box, contact, fromMesh, world, checkMask, spatialIndex, overlap, sweep, ray, body, simulate, ramp, walker, walk };
}
