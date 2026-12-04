# 3D collision queries and movement

Use an immutable `CollisionWorld` from a fixed-tick game system. It supports swept box movement, overlap tests, raycasts, and sensor volumes. Positions use right-handed, Y-up meters, with movement and collider bounds quantized to millimeters. The same implementation runs in the CLI, browser, and desktop player.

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

Bodies are axis-aligned boxes and do not rotate. There are no spheres, joints or sleeping, and the order of the list affects the result. A step moves up to 64 bodies and lasts at most 250 ms. Speeds are limited to 1000 m/s per axis. A body that starts inside a solid box or another body raises `RG428`. A game with `saveVersion` can keep `Body` and `Point3` values in its state.

## Docking Bay

Docking Bay derives its barricade and gate collision boxes from the visible meshes. Board edges use authored boxes. Switch and dock sensors use layer 4. The authored system opens the gate by choosing the open collision world and emits the same typed docking events used by the film.

An integration test widens the gate from 0.49 m to 0.71 m. It records the stopped cargo position changing from −0.615 m to −0.725 m. The first take and its rendered frame stay byte-identical. Docking Bay converts version 1 saves from grid coordinates to lengths and resumes at the saved tick. Baked takes from the previous build can still be used in the new project. Recorded input replays require their matching build. [Save upgrades](language.md#upgrade-a-save) · [Physics and take test](../test/scene.test.mjs)

The current profile models static axis-aligned colliders, authored kinematic motion, and box bodies that do not rotate. Rotating bodies, other shapes, and joints remain release work. [Release gates](engineering.md)
