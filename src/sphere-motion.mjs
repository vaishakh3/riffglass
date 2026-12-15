// Sweeps use meters throughout. The shared spatial index keeps integer
// millimeter bounds, so only candidate boxes cross the unit boundary.
export function createSphereMotion({ fault, collision, product }) {
  const fail = (message, loc) => fault('RG428', message, loc);
  const vector = ({ x, y, z }) => [x, y, z];
  const point = ([x, y, z]) => ({ x, y, z });
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mul = (v, a) => [a * v[0], a * v[1], a * v[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const length = v => Math.sqrt(dot(v, v));
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const zero = () => [0, 0, 0];
  const coordinates = v => v.every(x => Math.abs(x) <= 10_000);
  const distanceEpsilon = 1e-11; // meters, above double precision error at the world limit
  const speedEpsilon = 1e-9;
  function checkSphere(p, radius, loc) {
    if (!coordinates(p)) fail('A sphere center must be inside ±10,000m.', loc);
    if (!(radius >= 0.001 && radius <= 10_000)) fail('A sphere radius must be from 1mm to 10,000m.', loc);
  }

  // The envelope is only a broad-phase test. A sphere can miss a corner
  // of an expanded box by as much as (sqrt(3) - 1) times its radius.
  function candidates(world, p, d, radius, mask, sensors, visit) {
    const r = radius + distanceEpsilon;
    const x0 = (p[0] + Math.min(0, d[0]) - r) * 1000, x1 = (p[0] + Math.max(0, d[0]) + r) * 1000;
    const y0 = (p[1] + Math.min(0, d[1]) - r) * 1000, y1 = (p[1] + Math.max(0, d[1]) + r) * 1000;
    const z0 = (p[2] + Math.min(0, d[2]) - r) * 1000, z1 = (p[2] + Math.max(0, d[2]) + r) * 1000;
    const outside = ({ low, high }) => low[0] > x1 || high[0] < x0 || low[1] > y1 ||
      high[1] < y0 || low[2] > z1 || high[2] < z0;
    function scan(node) {
      if (node !== world && (!(node.layers & mask) || outside(node))) return;
      if (node.colliders) {
        for (const box of node.colliders) {
          if ((box.layer & mask) && (sensors === undefined || box.sensor === sensors) && !outside(box)) visit(box);
        }
      } else {
        scan(node.left);
        scan(node.right);
      }
    }
    if (mask) scan(collision.spatialIndex(world));
  }

  function closest(p, box) {
    return [
      Math.max(box.low[0] / 1000, Math.min(p[0], box.high[0] / 1000)),
      Math.max(box.low[1] / 1000, Math.min(p[1], box.high[1] / 1000)),
      Math.max(box.low[2] / 1000, Math.min(p[2], box.high[2] / 1000)),
    ];
  }

  // First intersection of |u + t*v| with a radius. Project onto the
  // line before taking the square root. Subtracting two squared lengths
  // from the original, possibly distant, start would erase short chords.
  function entry(u, v, r, limit) {
    const approach = -dot(u, v);
    if (approach <= 0) return Infinity;
    const vv = dot(v, v), center = approach / vv;
    const x = u[0] + center * v[0], y = u[1] + center * v[1], z = u[2] + center * v[2];
    const gap = r * r - (x * x + y * y + z * z);
    if (gap < -2 * r * distanceEpsilon) return Infinity;
    // Tangency can leave a tiny positive residual after cancellation,
    // which would spuriously tilt a grazing normal.
    const chord = gap > 32 * Number.EPSILON * r * Math.max(1, r) ? Math.sqrt(gap / vv) : 0;
    const t = center - chord;
    const tolerance = distanceEpsilon / Math.sqrt(vv);
    return t < -tolerance || t > limit + tolerance ? Infinity : Math.max(0, Math.min(limit, t));
  }

  // Split only where the nearest box feature can change. Inside an
  // interval each component of (center - closest point) is linear or
  // zero. The same equation handles faces, cylindrical edges and corners.
  function boxTime(p, d, r, box) {
    const start = sub(p, closest(p, box));
    if (dot(start, start) <= (r + distanceEpsilon) ** 2) return 0;
    if (dot(start, d) >= 0) return Infinity;
    const times = [0, 1];
    for (let i = 0; i < 3; i++) {
      if (!d[i]) continue;
      const a = (box.low[i] / 1000 - p[i]) / d[i];
      const b = (box.high[i] / 1000 - p[i]) / d[i];
      if (a > 0 && a < 1) times.push(a);
      if (b > 0 && b < 1) times.push(b);
    }
    times.sort((a, b) => a - b);
    const offset = zero(), velocity = zero();
    for (let j = 1; j < times.length; j++) {
      const t = times[j - 1], end = times[j];
      if (t === end) continue;
      for (let i = 0; i < 3; i++) {
        const here = p[i] + (t + end) * 0.5 * d[i];
        const low = box.low[i] / 1000, high = box.high[i] / 1000;
        if (here < low || here > high) {
          offset[i] = p[i] - (here < low ? low : high) + t * d[i];
          velocity[i] = d[i];
        } else offset[i] = velocity[i] = 0;
      }
      const first = entry(offset, velocity, r, end - t);
      if (first !== Infinity) return Math.min(1, t + first);
    }
    return Infinity;
  }

  function overlap(world, at, radius, mask, sensors, loc) {
    const p = vector(at);
    checkSphere(p, radius, loc);
    collision.checkMask(mask, loc);
    const ids = [];
    candidates(world, p, zero(), radius, mask, sensors, box => {
      if (length(sub(p, closest(p, box))) < radius - distanceEpsilon) ids.push(box.id);
    });
    return ids.sort();
  }

  function cast(world, from, to, radius, mask, sensors, loc) {
    const p = vector(from), end = vector(to), d = sub(end, p);
    checkSphere(p, radius, loc);
    checkSphere(end, radius, loc);
    collision.checkMask(mask, loc);
    let hit, fraction = Infinity;
    const span = length(d);
    const tolerance = distanceEpsilon / Math.max(1, span);
    candidates(world, p, d, radius, mask, sensors ? undefined : false, box => {
      const t = boxTime(p, d, radius, box);
      if (t === Infinity) return;
      if (!hit || t < fraction - tolerance || Math.abs(t - fraction) <= tolerance && box.id < hit.id) {
        fraction = t;
        hit = box;
      }
    });
    if (!hit) return { variant: 'None', values: [] };
    const center = add(p, mul(d, fraction)), touch = closest(center, hit);
    const delta = sub(center, touch), distance = length(delta);
    const [normalX, normalY, normalZ] = !fraction && distance < radius - distanceEpsilon ? zero() : mul(delta, 1 / distance);
    return { variant: 'Some', values: [{
      id: hit.id, at: point(center), point: point(touch), distance: span * fraction, fraction,
      normalX, normalY, normalZ,
    }] };
  }
  const radians = Math.PI / 180;
  function validate(item, loc) {
    const { id, at, radius, mass, bounce, friction, rolling, velocity, spinX, spinY, spinZ, qx, qy, qz, qw } = item;
    if (!/^[A-Za-z_][\w-]{0,63}$/.test(id)) fail('Sphere IDs need 1–64 letters, digits, underscores or hyphens and start with a letter or underscore.', loc);
    const p = vector(at);
    checkSphere(p, radius, loc);
    if (!p.every(x => Math.abs(x) + radius <= 10_000 + distanceEpsilon)) fail(`Sphere ${id} must fit inside ±10,000m.`, loc);
    if (!(mass >= 0.001 && mass <= 1_000_000)) fail('A sphere has a mass from 0.001 to 1000000.', loc);
    if (![bounce, friction, rolling].every(n => n >= 0 && n <= 1)) fail('Bounce, friction and rolling resistance run from 0 to 1.', loc);
    if (!vector(velocity).every(n => Math.abs(n) <= 1000)) fail('A sphere moves at up to 1000 m/s per axis.', loc);
    if (![spinX, spinY, spinZ].every(n => Math.abs(n) <= 1e9)) fail('A sphere spins at up to a billion degrees per second per axis.', loc);
    if (!(Math.abs(qx * qx + qy * qy + qz * qz + qw * qw - 1) <= 1e-9)) fail('A saved sphere needs a unit orientation.', loc);
    return item;
  }

  const blank = () => ({ grounded: false, contacts: [], triggers: [], impacts: [] });
  function body(id, at, radius, mass, bounce, friction, rolling, loc) {
    return validate({ id, at, radius, mass, bounce, friction, rolling, velocity: point(zero()),
      spinX: 0, spinY: 0, spinZ: 0, qx: 0, qy: 0, qz: 0, qw: 1, ...blank() }, loc);
  }

  function change(item, name, a, b, c, loc) {
    if (name === 'movedTo') return validate({ ...item, at: a, ...blank() }, loc);
    if (name === 'withSpin') return validate({ ...item, spinX: a, spinY: b, spinZ: c }, loc);
    const velocity = name === 'push' ? point(add(vector(item.velocity), mul(vector(a), 1 / item.mass))) : a;
    return validate({ ...item, velocity }, loc);
  }

  function orientation(item, loc) {
    const { qx, qy, qz, qw } = validate(item, loc);
    return [qx, qy, qz, qw];
  }

  // The angular displacement vector keeps whole turns and their sign.
  // Two unit quaternions alone cannot distinguish a full turn from rest.
  function spin(tilt, angular, amount) {
    const rate = length(angular);
    if (!rate || !amount) return tilt;
    const h = rate * amount / 2;
    const q = product([...mul(angular, Math.sin(h) / rate), Math.cos(h)], tilt);
    const magnitude = Math.hypot(...q);
    return q.map(v => v / magnitude);
  }

  // A captured interval ends on the later tick. Each row stores the
  // end fraction, the center there and the rotation over that segment.
  function sample(path, position, tilt, phase) {
    let start = 0;
    for (const [end, x, y, z, ax, ay, az] of path) {
      const next = [x, y, z];
      const amount = phase < end ? (phase - start) / (end - start) : 1;
      tilt = spin(tilt, [ax, ay, az], amount);
      if (phase <= end) return { position: add(position, mul(sub(next, position), amount)), tilt };
      position = next;
      start = end;
    }
    return { position, tilt };
  }

  // A normal points from b (or the wall) toward a. Both contact
  // velocities include spin about the center of the moving sphere.
  function relative(a, b) {
    return b ? sub(a.v, b.v) : a.v;
  }

  function apply(a, b, n, impulse) {
    a.v = add(a.v, mul(impulse, a.inverse));
    const spin = cross(n, impulse);
    // I = 2/5 m r². The lever arm and impulse both change sign on b.
    a.w = sub(a.w, mul(spin, 2.5 * a.inverse / a.radius));
    if (b) {
      b.v = sub(b.v, mul(impulse, b.inverse));
      b.w = sub(b.w, mul(spin, 2.5 * b.inverse / b.radius));
    }
  }

  // Resolve all simultaneous constraints in stable order, including
  // resting neighbors that may take an impulse from this collision.
  function solve(contacts, charge) {
    for (let pass = 0; pass < 96; pass++) {
      charge(contacts.length * 2);
      let change = 0;
      for (const c of contacts) {
        const { a, b, n, inverse, target, friction } = c;
        const old = c.normal;
        const delta = target - dot(relative(a, b), n);
        c.normal = Math.max(0, old + delta / inverse);
        const applied = c.normal - old;
        if (applied) {
          a.v = add(a.v, mul(n, applied * a.inverse));
          if (b) b.v = sub(b.v, mul(n, applied * b.inverse));
          change = Math.max(change, Math.abs(applied) * inverse);
        }
        if (!friction || !c.normal && !old) continue;
        let slip = sub(relative(a, b), cross(a.w, mul(n, a.radius)));
        if (b) slip = sub(slip, cross(b.w, mul(n, b.radius)));
        const tangent = sub(slip, mul(n, dot(slip, n)));
        // Translating and spinning gives 1/m + r²/I = 3.5/m.
        let total = sub(c.tangent, mul(tangent, 1 / (3.5 * inverse)));
        const magnitude = length(total), limit = friction * c.normal;
        if (magnitude > limit) total = mul(total, limit / magnitude);
        const drag = sub(total, c.tangent);
        apply(a, b, n, drag);
        c.tangent = total;
        change = Math.max(change, length(drag) * 3.5 * inverse);
      }
      if (change < 1e-12) return;
    }
  }

  // Start a resting vertical stack with the weight borne by each
  // contact. Passing load from the top down keeps a long stack still
  // without hundreds of solver passes or a growing position correction.
  function support(contacts, fall) {
    if (!fall) return;
    const weight = new Map();
    const supports = [];
    for (const c of contacts) {
      const { a, b, n } = c;
      if (Math.abs(n[1]) < 1 - 1e-12) continue;
      const up = n[1] > 0 ? a : b, down = n[1] > 0 ? b : a;
      if (!up || Math.abs(up.v[1] + fall) > speedEpsilon || down && Math.abs(down.v[1] + fall) > speedEpsilon) continue;
      if (!weight.has(up)) {
        weight.set(up, fall / up.inverse);
        supports.push({ up, down, c });
      }
    }
    supports.sort((a, b) => a.up.p[1] - b.up.p[1]);
    const grounded = new Set();
    for (const { up, down } of supports) if (!down || grounded.has(down)) grounded.add(up);
    for (let i = supports.length - 1; i >= 0; i--) {
      const { up, down, c } = supports[i];
      if (!grounded.has(up)) continue;
      c.normal = weight.get(up);
      if (down) weight.set(down, weight.get(down) + c.normal);
      // The impulses above and below cancel all but this body's own weight.
      up.v[1] = 0;
    }
  }

  function impact(a, other, n, speed, impulse, fraction) {
    a.contacts.add(other);
    a.impacts.push({ id: other, fraction, speed, impulse, point: point(sub(a.p, mul(n, a.radius))),
      normalX: n[0], normalY: n[1], normalZ: n[2] });
  }

  // Resist rolling on a fixed horizontal surface. Remove equal amounts
  // of translation and rim speed to preserve an existing no-slip roll.
  function resist(a, fall, rolling) {
    if (!rolling || fall <= 0) return;
    const speed = Math.hypot(a.v[0], a.v[2]);
    if (speed) {
      const factor = Math.max(0, 1 - rolling * fall / speed);
      a.v[0] *= factor;
      a.v[2] *= factor;
      a.w[0] *= factor;
      a.w[2] *= factor;
    }
    const change = rolling * fall / a.radius;
    a.w[1] = Math.sign(a.w[1]) * Math.max(0, Math.abs(a.w[1]) - change);
  }

  function simulate(world, bodies, seconds, gravity, mask, loc, charge = () => {}, paths) {
    if (bodies.length > 32) fail('A simulation step moves up to 32 spheres.', loc);
    if (!(seconds > 0 && seconds <= 0.25)) fail('A simulation step lasts more than 0s and at most 250ms.', loc);
    if (!(Math.abs(gravity) <= 1000)) fail('Gravity is between −1000 and 1000 m/s².', loc);
    collision.checkMask(mask, loc);
    const names = new Set(world.colliders.map(c => c.id));
    const fall = gravity * seconds;
    const input = bodies.map(item => {
      const { id, at, velocity, radius, mass, spinX, spinY, spinZ } = validate(item, loc);
      if (names.has(id)) fail(`Sphere ${id} repeats the ID of a collider or another sphere.`, loc);
      names.add(id);
      const v = vector(velocity);
      v[1] -= fall;
      return { id, item, p: vector(at), v, radius, inverse: 1 / mass,
        w: mul([spinX, spinY, spinZ], radians), q: [item.qx, item.qy, item.qz, item.qw], path: paths && [],
        grounded: false, resisted: false, contacts: new Set(), triggers: new Set(), impacts: [] };
    });
    const ordered = input.slice().sort((a, b) => a.id < b.id ? -1 : 1);
    const cost = ordered.length * (world.colliders.length + ordered.length);
    const hasSensors = world.colliders.some(box => box.sensor && (box.layer & mask));
    let elapsed = 0;
    // A light sphere caught between a heavy sphere and a wall can
    // bounce infinitely often in finite time. Keep recently hit
    // neighbors as resting constraints once their gap is microscopic.
    const repeats = new Map();
    const key = (a, id) => a.id + '/' + id;

    function trace(a, duration) {
      const end = Math.min(1, (elapsed + duration) / seconds);
      const last = a.path.at(-1);
      if (end <= (last?.[0] ?? 0)) return;
      // All bodies advance at each impact. Split only the paths of
      // bodies whose motion actually changed, including a change of spin.
      if (last && a.v.every((v, i) => v === a.lastV[i] && a.w[i] === a.lastW[i])) {
        last[0] = end;
        for (let i = 0; i < 3; i++) {
          last[1 + i] = a.p[i];
          last[4 + i] += a.w[i] * duration;
        }
      } else {
        a.path.push([end, ...a.p, ...mul(a.w, duration)]);
        a.lastV = a.v.slice();
        a.lastW = a.w.slice();
      }
    }

    function advance(duration) {
      if (hasSensors) charge(ordered.length * world.colliders.length);
      for (const a of ordered) {
        const d = mul(a.v, duration);
        if (hasSensors) candidates(world, a.p, d, a.radius, mask, true, box => {
          if (boxTime(a.p, d, a.radius, box) !== Infinity) a.triggers.add(box.id);
        });
        if (duration > 0) {
          a.p = add(a.p, d);
          a.q = spin(a.q, a.w, duration);
          if (a.path) trace(a, duration);
        }
      }
      elapsed += duration;
    }

    // Search on the relative segment. Only approaching contacts can
    // stop the clock. A tangent or a separating touch cannot trap it.
    function next(remaining) {
      charge(cost);
      let first = Infinity;
      for (let i = 0; i < ordered.length; i++) {
        const a = ordered[i], d = mul(a.v, remaining);
        function touchingAtStart(delta, radius, velocity, other) {
          const dist = length(delta);
          if (dist < radius - distanceEpsilon) fail(`Sphere ${a.id} overlaps ${other}.`, loc);
          if (dot(velocity, delta) < -1e-12 * dist) first = 0;
        }
        candidates(world, a.p, d, a.radius, mask, false, box => {
          const t = boxTime(a.p, d, a.radius, box);
          if (t === Infinity) return;
          const center = add(a.p, mul(d, t));
          const delta = sub(center, closest(center, box));
          if (t === 0) touchingAtStart(delta, a.radius, a.v, box.id);
          else if (t < first && dot(a.v, delta) < -speedEpsilon * a.radius) first = t;
        });
        for (let j = i + 1; j < ordered.length; j++) {
          const b = ordered[j], radius = a.radius + b.radius;
          const delta = sub(a.p, b.p), velocity = relative(a, b);
          if (dot(delta, delta) <= (radius + distanceEpsilon) ** 2) {
            touchingAtStart(delta, radius, velocity, b.id);
            continue;
          }
          const path = mul(velocity, remaining);
          const t = entry(delta, path, radius, 1);
          if (t < first && dot(velocity, add(delta, mul(path, t))) < -speedEpsilon * radius) first = t;
        }
      }
      return first;
    }

    function touching(resting = false) {
      charge(cost);
      const contacts = [];
      for (let i = 0; i < ordered.length; i++) {
        const a = ordered[i];
        function record(delta, radius, id, b, surface) {
          const distance = length(delta);
          const last = repeats.get(key(a, id));
          const clustered = !resting && last?.count >= 2 && elapsed - last.time < 2e-5 && last.speed < 2;
          const slop = clustered ? Math.min(1e-5, a.radius * 0.0001) : distanceEpsilon;
          if (distance > radius + slop) return;
          if (distance < radius - distanceEpsilon) fail(`Sphere ${a.id} overlaps ${id}.`, loc);
          const n = mul(delta, 1 / distance);
          const speed = Math.max(0, -dot(relative(a, b), n));
          const { bounce, friction, rolling } = a.item;
          const restitution = b ? Math.max(bounce, b.item.bounce) : (surface?.bounce ?? bounce);
          // Settle under a single step of gravity, retaining slow lateral strikes.
          const cutoff = Math.max(speedEpsilon, 1.1 * Math.abs(fall * n[1]));
          contacts.push({ a, b, id, n, speed, normal: 0, tangent: zero(),
            inverse: a.inverse + (b?.inverse ?? 0), target: !clustered && speed > cutoff ? speed * restitution : 0,
            rolling: surface?.rolling ?? rolling,
            friction: b ? Math.sqrt(friction * b.item.friction) : (surface?.friction ?? friction) });
        }
        candidates(world, a.p, zero(), a.radius + 1e-5, mask, false, box => {
          record(sub(a.p, closest(a.p, box)), a.radius, box.id, undefined, box.response);
        });
        for (let j = i + 1; j < ordered.length; j++) {
          const b = ordered[j];
          record(sub(a.p, b.p), a.radius + b.radius, b.id, b);
        }
      }
      return contacts;
    }

    for (let event = 0; elapsed < seconds; event++) {
      if (event === 64) fail('Too many sphere impacts in one step. Reduce the time step or speed.', loc);
      const remaining = seconds - elapsed;
      const t = next(remaining);
      if (t === Infinity) {
        advance(remaining);
        break;
      }
      advance(t * remaining);
      const contacts = touching();
      if (event === 0 && elapsed === 0 && fall > 0) support(contacts, fall);
      solve(contacts, charge);
      for (const { a, b, n, normal, id, speed, rolling } of contacts) {
        if (!(normal > 0)) continue;
        const name = key(a, id);
        const last = repeats.get(name);
        repeats.set(name, { time: elapsed, speed, count: last && elapsed - last.time < 2e-5 ? last.count + 1 : 1 });
        if (!b && n[1] > 1 - 1e-9 && !a.resisted && Math.abs(a.v[1]) < speedEpsilon) {
          resist(a, gravity * (seconds - elapsed), rolling);
          a.resisted = true;
        }
        a.contacts.add(id);
        b?.contacts.add(a.id);
        if (speed <= speedEpsilon || !b && n[1] * fall > 0 && speed <= Math.abs(n[1] * fall) + speedEpsilon) continue;
        const fraction = Math.min(1, elapsed / seconds);
        impact(a, id, n, speed, normal, fraction);
        if (b) impact(b, a.id, mul(n, -1), speed, normal, fraction);
      }
      if (t === 1) break;
    }

    const resting = touching(true);
    for (let pass = 0; pass < ordered.length; pass++) {
      let changed = false;
      for (const { a, b, n, id } of resting) {
        if (dot(relative(a, b), n) > speedEpsilon) continue;
        a.contacts.add(id);
        b?.contacts.add(a.id);
        if (n[1] > 0.5 && !a.grounded && (!b || b.grounded)) changed = a.grounded = true;
        if (n[1] < -0.5 && b && !b.grounded && a.grounded) changed = b.grounded = true;
      }
      if (!changed) break;
    }
    return input.map(a => {
      const [spinX, spinY, spinZ] = mul(a.w, 1 / radians);
      const [qx, qy, qz, qw] = a.q;
      const result = validate({ ...a.item, at: point(a.p), velocity: point(a.v), spinX, spinY, spinZ, qx, qy, qz, qw,
        grounded: a.grounded, contacts: [...a.contacts].sort(), triggers: [...a.triggers].sort(), impacts: a.impacts }, loc);
      if (a.path?.length && (a.path.length > 1 || length(a.path[0].slice(4)) >= Math.PI - 1e-9)) {
        a.path.at(-1)[0] = 1;
        paths.set(result, { from: vector(a.item.at), tilt: orientation(a.item, loc), segments: a.path });
      }
      return result;
    });
  }

  return { cast, overlap, body, change, orientation, simulate, sample };
}
