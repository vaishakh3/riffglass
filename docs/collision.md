# 3D collision queries and movement

Use an immutable `CollisionWorld` from a fixed-tick game system. It supports swept boxes, rolling spheres, overlap tests, raycasts and sensors. Coordinates use right-handed, Y-up meters. Boxes and their bounds use millimeter steps. Spheres keep full precision. The same implementation runs in the CLI, browser, and desktop player.

```riffglass
const barrier = box(0.2m, 2m, 4m)
const walls = meshColliders("barrier", barrier, point3(3m, 1m, 0m))
const world = collisionWorld(walls.append(
    boxCollider("checkpoint", point3(2m, 0.5m, 0m), point3(0.1m, 0.5m, 0.5m), layer = 2, sensor = true)
))
const moved = world.moveBox(point3(0m, 0.5m, 0m), point3(0.25m, 0.5m, 0.25m), point3(8m, 0m, 0m))
```

In this example, the box passes through `checkpoint` and stops at `x = 2.65m`. The result has `blockedX = true` and `triggers = ["checkpoint"]`.

## Queries

| API | Behavior |
| --- | --- |
| `boxCollider(id, at, half, layer = 1, sensor = false)` | Adds a box defined by its center and half extents. |
| `box.withContact(bounce, friction, rolling)` | Returns a solid box with any of these contact coefficients set, each from 0 to 1. [Surface response](#surface-response) |
| `meshColliders(id, mesh, at, layer = 1, sensor = false)` | Creates one axis-aligned proxy per mesh part, translated by `at` and padded outward to millimeters. Names use the mesh part index, such as `barrier_0`. Separate parts preserve gaps. |
| `collisionWorld(boxes)` | Stores up to 512 boxes and checks for duplicate IDs. |
| `world.moveBox(at, half, delta, mask = 65535)` | Returns a `BoxMotion` with its new center `at`, `blockedX/Y/Z`, `grounded`, `contacts`, and `triggers`. |
| `world.overlapBox(at, half, mask = 65535, sensors = false)` | Returns matching IDs in lexical order. Set `sensors = true` to query sensor volumes. An overlap requires positive interior volume. |
| `world.raycast(from, to, mask = 65535, sensors = false)` | Returns `Option<RayHit>` for the nearest point on a finite segment. A hit has `id`, `at`, `distance`, and `normalX/Y/Z`. Turn on `sensors` to include sensor volumes. |

Collider layers are masks from 1 to 65535. Queries include a collider when the query and collider share a bit. A box move stops at the first solid contact, clips the blocked axes, and slides along the remaining axes. Contact times use integer ratios, with lexical ID order for ties. The final position is grounded when a downward probe finds support within 1 mm. Starting inside a solid raises `RG428`.

Sensors report intersections along the traveled route, including at the starting position. They can report the same ID on successive ticks. Keep trigger state in your authored record when an event should fire once. Collider worlds used by Docking Bay are checked before package delivery and described by the MCP target inspector.

Ray endpoints count. A ray that starts strictly inside a box returns distance zero and a zero normal. Equal-time hits choose the lexically first collider ID, including across branches of the spatial index. Worlds of 16 boxes or more build a bounding-volume hierarchy on their first raycast. [Raycast timings and parity checks](benchmarks/README.md#static-box-raycasts)

## Moving bodies

`world.simulate(bodies, dt, gravity = 9.81, mask = 65535)` advances a list of boxes by one step and returns the list in the same order. Keep the list in the game state and call it once per tick with `input.dt`. [`crates.rg`](examples/crates.rg) is a complete game in which a player body pushes a stack of crates onto a sensor pad.

| API | Behavior |
| --- | --- |
| `body(id, at, half, mass = 1, bounce = 0, friction = 0.5)` | Makes a box at rest, defined by its center and half extents. |
| `body.withVelocity(velocity)` | Sets the velocity. A `Point3` here reads as meters per second. |
| `body.push(impulse)` | Adds `impulse / mass` to the velocity. |
| `body.movedTo(at)` | Places the body and clears its contact state. |
| `body.at`, `.velocity`, `.grounded`, `.contacts`, `.triggers` | The result of the latest step. `contacts` lists the colliders and bodies struck during that step; a body at rest strikes nothing. `triggers` lists the sensors crossed. |

Each step adds gravity, then moves the bodies one at a time in list order. A body is swept against the world's solid boxes and every other body, so boxes never overlap. A struck body exchanges momentum along the struck axis according to both masses and the larger `bounce`. A body that lands on a supported body treats it as ground. A grounded body loses `friction × gravity × dt` of speed relative to what it stands on, so a rider is carried by the box under it.

A `Body` stays axis-aligned. Its place in the list affects the result. For a rotating ball, use a [sphere](#rolling-spheres). A step moves up to 64 bodies and lasts at most 250 ms. Speeds are limited to 1000 m/s per axis. A body that starts inside a solid box or another body raises `RG428`. A game with `saveVersion` can keep `Body` and `Point3` values in its state.

## Surface response

Give the table a soft cloth and a lively rail. The same cue ball will settle on one and rebound from the other.

```riffglass
const bed = boxCollider("cloth", point3(0m, -0.25m, 0m), point3(3m, 0.25m, 1.5m))
    .withContact(bounce = 0.026, friction = 0.275, rolling = 0.047)
const pad = boxCollider("rail", point3(0m, 0.15m, -1.6m), point3(3m, 0.15m, 0.1m))
    .withContact(bounce = 0.876, friction = 0.018)
const table = collisionWorld([bed, pad])
const cue = sphereBody("cue", point3(1m, 0.145m, 0m), 0.145m, bounce = 0.949)
const shot = cue.withVelocity(point3(0m, 0m, -8m))
const after = table.simulateSpheres([shot], 200ms)
```

Each argument is optional. A value replaces the corresponding coefficient for that contact, including when you set it to zero. Omitted values keep an earlier override or use the moving body's coefficient. Each call returns a new collider, so `bed.withContact(friction = 0, rolling = 0)` gives you a second surface with the same bounce.

- Spheres use bounce along the normal and friction at the point of contact. Rolling resistance applies on a horizontal support.
- Axis-aligned bodies use bounce along each blocked axis and friction on the final support. When fixed boxes tie on an axis or share support, the first ID in lexical order supplies that coefficient. Rolling resistance applies only to spheres.
- Body-to-body contacts, deliberate walker movement and geometric queries are unchanged. A sensor cannot have a contact response. Setting one or passing a value outside 0 to 1 raises `RG428`.

## Rolling spheres

In [Aphelion](examples/aphelion/), an aiming guide runs the same simulation that drives the shot. Try a two-rail rebound and follow it from the table into a slow-motion close-up.

Use a sphere for a marble, a ball or a moving camera that needs clearance. Aim from the **center**. The cast returns both the center when the surface first touches and the nearest point on the collider.

```riffglass
const rail = boxCollider("rail", point3(2m, 0.3m, 0m), point3(0.1m, 0.3m, 4m))
const table = collisionWorld([rail])
const start = point3(1m, 0.2m, 0m)
const aim = table.castSphere(start, point3(3m, 0.2m, 0m), 0.1m)
const cue = sphereBody("cue", start, 0.1m, bounce = 0.8, friction = 0.0)
const shot = cue.withVelocity(point3(6m, 0m, 0m))
const after = table.simulateSpheres([shot], 200ms, gravity = 0)
```

The center reaches x = 1.8 m after 0.8 m of travel. The contact point on the rail is at x = 1.9 m. The sphere rebounds at 4.8 m/s and travels the rest of the step in the opposite direction, ending at x = 1.48 m.

| Operation | Behavior |
| --- | --- |
| `world.castSphere(from, to, radius, mask = 65535, sensors = false)` | Returns `Option<SphereHit>` with `id`, center `at`, closest `point`, center travel `distance`, `fraction` along the segment and a floating-point outward normal `normalX/Y/Z`. Turning on sensors includes them alongside solids. |
| `world.overlapSphere(at, radius, mask = 65535, sensors = false)` | Lists intersecting solid IDs, or only sensor IDs with `sensors = true`. A tangent has no interior overlap. |
| `sphereBody(id, at, radius, mass = 1, bounce = 0, friction = 0.5, rolling = 0)` | Creates a sphere at rest. `withVelocity`, `push` and `movedTo` work like the box methods. Moving clears contacts, triggers and impacts. |
| `ball.withSpin(x, y, z)` | Set `spinX`, `spinY` and `spinZ` as world-axis angles per second. Positive rotation follows the right-hand rule. |
| `ball.node(mesh, scale = 1)` | Draw a centered mesh with the sphere’s ID, position and accumulated orientation. Give the mesh the physical radius. Scale changes only the drawing. |
| `world.simulateSpheres(bodies, dt, gravity = 9.81, mask = 65535)` | Advance up to 32 spheres together against one another and the selected fixed boxes. Supply `input.dt` in a stage game. The result preserves input order. |

**For a camera**, cast from the subject toward the desired eye position. On a hit, use `hit.at` for the eye. A cast includes both endpoints and grazes. An initially penetrating sphere returns zero distance and a zero normal. Use `overlapSphere` to find a clear start. Equal-time hits choose the lexically first collider.

**For a game**, check `grounded` at the end of the tick. The sorted `contacts` list includes objects that took an impulse and those still touching at rest. The sorted `triggers` list includes the start and each segment actually traveled. `impacts` gives a `List<SphereImpact>` in time order for sound, scoring and animation. Each entry names the other `id`, the contact `point`, outward `normalX/Y/Z`, approach `speed` in m/s, normal `impulse` and the `fraction` of this tick elapsed. A pair reports one entry per side with opposite normals. Choose one side when playing a sound. Ordinary support under gravity is quiet.

The solver applies gravity once, then searches for the earliest contact along the relative motion. It tests box faces, rounded edges and corners separately using closest-point distance. Spheres retain submillimeter positions. Simultaneous constraints use stable ID order. For two spheres, the larger bounce controls restitution. Tangential friction couples translation to spin using solid-sphere inertia. For a pair it uses the geometric mean of the two friction values. On a flat floor, `rolling` slows a rolling sphere by up to `rolling × gravity × dt` per step. Set it to zero to coast.

**Slow motion.** Draw each ball with `ball.node(markedMesh)`. Step the same bodies once per tick with `world.simulateSpheres(balls, input.dt)`. Capture the game, then try `run.window(0s, 1s).interpolated().retime(1, 8)`. The film follows every rebound and direction of spin, even when the ball comes back to its starting point or turns several times in one tick. A camera on the ball follows that motion too.

For the sound of a cushion, use `playSoundAt(Click, hit.point, fraction = hit.fraction)` in the impact loop. Emit the fraction as a `Float` field of an event too. When editing a take, `strike.timeAt(strike.fraction)` returns the instant of impact on the same clock as the sound. See the [two-rail test](../test/impact-audio.test.mjs).

Only a continuous rigid pose with the same ID and mesh carries this path. Teleports, replaced meshes, separate substeps and additional motion tracks use the [ordinary take rules](scenes.md#scene-and-camera-contract). The endpoints still determine `maxDistance`. Keep the default held frames to see exactly what the player saw. [Recording format and limits](formats.md#stage-take-transforms)

**Limits.** Keep radii at least 1 mm and fit the spheres inside ±10,000 m. Use a positive step up to 250 ms, speeds up to 1,000 m/s per axis, masses from 0.001 to 1,000,000 and coefficients from 0 to 1. Initial penetrations, duplicate IDs or excessive repeated impacts raise `RG428`. Use smaller ticks in crowded scenes. The game evaluation budget also applies. A moving `Body` box and a `SphereBody` belong to separate simulations. The solver approximates simultaneous contacts, settles small bounces under gravity and combines rapidly repeating contacts across microscopic gaps. A versioned game can save spheres, hits and impacts, including accumulated orientation.

## Walkers

A `Walker` is a character moved by intent instead of forces. `world.walk(walker, x, z, jump, dt, gravity = 9.81, bodies = [], mask = 65535)` advances it one step. Keep it in the game state and call it once per tick. [`ridge.rg`](examples/ridge.rg) is a complete game in which a walker climbs a ramp, jumps a gap and touches a beacon.

| API | Behavior |
| --- | --- |
| `walker(at, half, speed = 4m, jump = 1.2m, step = 0.3m)` | Makes a walker box. `speed` is meters per second, `jump` is the height of a held jump, and `step` is the tallest rise it climbs without jumping. |
| `x`, `z` | The direction to walk, each from −1 to 1. A diagonal is no faster than a straight line. |
| `jump` | Whether the jump control is held this tick. Pass `input.action`. |
| `bodies` | Bodies that block the walker and that it can stand on. |
| `walker.movedTo(at)` | Places the walker at rest. |
| `walker.at`, `.velocity`, `.grounded`, `.contacts`, `.triggers` | The result of the latest step. `contacts` includes the ground it stands on. |
| `rampColliders(id, at, half, toward = "x+", steps = 8, layer = 1)` | Fills a box below its diagonal with a staircase that rises toward `"x+"`, `"x-"`, `"z+"` or `"z-"`. Boxes are named `id_0` upward. |

A walker changes direction at once, on the ground and in the air. It climbs any rise up to `step` and stays on the ground when it walks down one. A jump still happens when the control is pressed up to 100 ms after walking off an edge or up to 120 ms before landing. Releasing the control while rising halves the remaining upward speed, so a tap gives a short jump. Holding the control does not jump again on landing.

`rampColliders` makes a staircase of boxes. Choose enough steps that each rise of `height / steps` is within the walker’s `step`. Bodies treat a ramp as stairs and do not slide down it. A walker does not push bodies and is not carried by one it stands on. Steer a `Body` when the player must push things. `simulate` does not see walkers, so a body can move into one. That body is ignored by the walker until they separate. A game with `saveVersion` can keep a `Walker` in its state.

## Walking on terrain

![A red probe stands above a cyan contact ring, then jumps away from it on snow marked with contour lines](media/summit.jpg)

[Summit](examples/summit.rg) draws a cyan ring on the triangle below a probe. Jump and the ring stays on the ground. Walk past the edge and the ray misses, so the ring disappears. The [browser test](../test/ground-player.test.mjs) downloads the state and controls, then checks the route against the command-line player.

```sh
node bin/riffglass.mjs init summit --template stage
cp docs/examples/summit.rg summit/main.rg
node bin/riffglass.mjs build Summit --project summit
```

Open `summit/build/summit.html` offline. Use the arrow keys to move and Space to jump. The angle in the corner comes from the triangle supporting the probe.

```riffglass excerpt=examples/summit.rg
let next = walls.walkOn(ground, state.hiker, input.axisX, -input.axisY, input.action, input.dt,
    maxSlope = 75deg, id = "tundra")
```

`world.walkOn(ground, walker, x, z, jump, dt, maxSlope = 45deg, gravity = 9.81, bodies = [], mask = 65535, id = "ground")` returns a `Walker`. Use the same [height field](language.md) for its mesh and its queries.

- Start the centre of the walker at least `half.y` above the sampled surface. The centre of the feet follows each triangle crossed. The box still sweeps against walls, ceilings, sensors and bodies. A wide foot can overhang or clip a slope.
- An uphill face steeper than `maxSlope` blocks the approach. Set an angle from 0° through 90°. A jump can clear the crest. Descent beyond the limit uses gravity and the usual step-down allowance. The edge is finite. Stepping off it starts a fall.
- A walker can step onto low boxes and slide along walls on a slope. `step` controls ledges and boxes. A walkable continuous slope needs no step allowance. Movement is resolved in millimetres.
- The field has a unique contact ID. `mask` filters the world's boxes. The selected terrain and any supplied bodies always participate. Saves can carry the walker and `TerrainHit` values. `world.simulate` continues to handle box bodies only.

[Matched terrain queries](benchmarks/README.md#terrain-rays-in-chromium) cover vertical probes, third-person cameras and long crossings. A game can use [object grids](scenes.md#selecting-nearby-scenery) to select scenery and [trails](fields.md#trails-across-a-slope) to draw the route.

## Docking Bay

Docking Bay derives its barricade and gate collision boxes from the visible meshes. Board edges use authored boxes. Switch and dock sensors use layer 4. The authored system opens the gate by choosing the open collision world and emits the same typed docking events used by the film.

An integration test widens the gate from 0.49 m to 0.71 m. It records the stopped cargo position changing from −0.615 m to −0.725 m. The first take and its rendered frame stay byte-identical. Docking Bay converts version 1 saves from grid coordinates to lengths and resumes at the saved tick. Baked takes from the previous build can still be used in the new project. Recorded input replays require their matching build. [Save upgrades](language.md#upgrade-a-save) · [Physics and take test](../test/scene.test.mjs)

The current profile models static axis-aligned colliders, authored kinematic motion, walkers, and box bodies that do not rotate. Walkers can use a height field. Dynamic sloped bodies, rotations and joints remain release work. [Release gates](engineering.md)
