import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { mixWav } from '../src/artifacts.mjs';
import { build, capture, replay } from '../src/jobs.mjs';
import { core, loadProject, validateTake } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const shot = `
sound Ping = tone(1600, 12ms)
sound Tac = tone(800, 8ms)
event Rail(wall: String, fraction: Float)
const center = point3(0m, 0m, 0m)
const size = point3(0.001m, 1m, 1m)
const world = collisionWorld([
    boxCollider("right", point3(1.101m, 0m, 0m), size),
    boxCollider("left", point3(-1.101m, 0m, 0m), size)
])
const cue = sphereBody("cue", center, 0.1m, bounce = 1, friction = 0)
    .withVelocity(point3(16m, 0m, 0m))
const view = perspective(point3(0m, 1m, 4m), center)
record Rack(balls: List<SphereBody>)
system step(old: Rack, keys: WorldInput) -> Rack {
    let balls = world.simulateSpheres(old.balls, keys.dt, gravity = 0)
    for ball in balls {
        for hit in ball.impacts {
            emit Rail(hit.id, hit.fraction)
            playSoundAt(Ping, hit.point, fraction = hit.fraction)
        }
    }
    return Rack(balls)
}
const marble = sphere(0.1m)
fn draw(s: Rack) -> Scene3D {
    var pieces: List<Node3D> = []
    for b in s.balls { pieces = pieces.append(b.node(marble)) }
    return scene3d(pieces, view)
}
game Shot {
    tickRate = 4
    initial = Rack([cue])
    draw = draw
    step = step
}
export Shot to "shot.html"
input run = takeFile("takes/shot.take")
video Slow { sequence [run.window(0s, 250ms).interpolated().retime(1, 8)] }
video Part { sequence [run.window(70ms, 250ms).retime(2)] }
video Cut { sequence [run.window(0s, 62.5ms), run.window(62.5ms, 1s)] }
export Slow to "slow.mp4" at 48fps
export Part to "part.mp4" at 24fps
export Cut to "cut.mp4" at 24fps
video Find {
    let first = run.events<Rail>().where(e => e.wall == "right").occurrence(0)
    let second = run.events<Rail>().where(e => e.timeAt(e.fraction) == 187.5ms).exactlyOne()
    let tail = run.events<Rail>().occurrence(0).time
    sequence [run.window(first.timeAt(first.fraction), second.timeAt(second.fraction)).interpolated(),
              run.window(second.timeAt(0), tail)]
}
export Find to "find.mp4" at 48fps
video Invalid { sequence [run.window(0s, run.events<Rail>().occurrence(1).timeAt(1.25))] }
export Invalid to "invalid.mp4" at 24fps
`;
const beat = `
sound Bass = tone(160, 60ms)
sound Hat = tone(1000, 15ms)
record Clock(n: Int)
system step(s: Clock, keys: GridInput) -> Clock {
    playSound(Bass)
    playSound(Hat, channel = "music", fraction = 0.8)
    playSound(Hat, pan = 0.75, fraction = 0.8)
    playSound(Hat, fraction = 0.05)
    playSound(Hat, fraction = 0)
    return Clock(s.n + 1)
}
fn draw(s: Clock) -> List<Tile> { return [tile(0, 0, "#af5024")] }
game Beat { width = 2 height = 2 tickRate = 4 initial = Clock(0) step = step draw = draw }
export Beat to "beat.html"
`;

function fixture(t, source = shot) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-timing-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'game');
  writeFileSync(join(root, 'main.rg'), source);
  writeFileSync(join(root, 'route.json'), '{"commands":[{"keys":[],"ticks":4}]}');
  const project = loadProject(root);
  const record = id => {
    const saved = capture(project, id, 'takes/shot.take', undefined, 'route.json', { compact: id === 'Shot' });
    assert.equal(replay(project, id, saved.replay).ticks, 4);
    return JSON.parse(readFileSync(join(root, saved.output)));
  };
  function film(id) {
    const edit = loadProject(root);
    return core.timeline(edit.plan(edit.target(id)).value);
  }
  return { root, project, record, film };
}

test('the two rail clicks in one tick land exactly on both filmed contacts, including at ⅛ speed', t => {
  const { record, film } = fixture(t);
  const { audio } = record('Shot');
  assert.equal(audio.format, 'riffglass.game-audio/2');
  assert.deepEqual(audio.cues.map(c => c.fraction), [0.25, 0.75, 0.25, 0.75, 0.25, 0.75, 0.25, 0.75]);
  assert.ok(audio.cues[0].pan > 0 && audio.cues[1].pan < 0);
  const cut = film('Cut'), slow = film('Slow');
  assert.deepEqual(cut.audio.map(c => core.show(c.start)), [1, 3, 5, 7, 9, 11, 13, 15].map(n => n + '/16'));
  assert.deepEqual(slow.audio.map(c => core.show(c.start)), ['1/2', '3/2']);
  const pcm = mixWav(slow).subarray(44);
  let last = 0;
  for (const [i, cue] of slow.audio.entries()) {
    const ball = slow.sample(cue.start).objects[0];
    assert.ok(Math.abs(ball.position[0] - (i ? -1 : 1)) < 1e-9);
    const first = (i + 0.5) * 48_000 * 4;
    assert.ok(pcm.subarray(last, first).every(byte => !byte));
    assert.ok(pcm.subarray(first, first + 128).some(byte => byte));
    last = first + 8 * 576 * 4;
  }
  assert.ok(pcm.subarray(last).every(byte => !byte));
  const cutToSound = film('Find');
  assert.equal(core.show(cutToSound.duration), '3/8');
  assert.equal(core.show(cutToSound.audio[0].start), '0');
  assert.ok(Math.abs(cutToSound.sample(core.zero).objects[0].position[0] - 1) < 1e-9);
  assert.throws(() => film('Invalid'), { code: 'RG306', message: /fraction/ });
  const part = film('Part').audio;
  assert.equal(part.length, 2);
  assert.equal(core.show(part[0].sourceStart), '3/400');
  assert.equal(core.show(part[1].start), '47/800');
});

test('a recorded interval fits a film beat exactly with either order of retime and editorial keys', t => {
  const { record, film } = fixture(t, shot + `
fn between() -> Clip {
    let one = run.events<Rail>().occurrence(0)
    let two = run.events<Rail>().occurrence(1)
    let tail = run.endTime() - run.duration()
    let head = run.startTime() + run.duration() - run.endTime()
    return run.window(one.timeAt(one.fraction) + tail, two.timeAt(two.fraction) + head).interpolated()
}
fn angle(c: Clip) -> Clip {
    let end = perspective(point3(0m, 3m, 4m), center)
    return c.withViews([viewKey(0s, view), viewKey(c.duration(), end, "linear")])
        .withShutterTrack([shutterKey(0s, 36deg), shutterKey(c.duration(), 180deg, "linear")])
}
video Bars {
    let full = between().retime(1, 2)
    let shot = angle(full.fitDuration(1s)).shot("first")
    let next = angle(full).fitDuration(500ms).retime(1, 2).shot("second")
    sequence [shot, next]
}
video Cropped {
    let part = run.window(run.startTime(), run.endTime()).interpolated().retime(2)
    let sequenceCut = part.trim(31.25ms, 156.25ms).fitDuration(1s)
    sequence [sequenceCut]
}
export Bars to "bars.mp4" at 24fps
export Cropped to "crop.mp4" at 24fps
`);
  record('Shot');
  const song = film('Bars');
  assert.equal(core.show(song.duration), '2');
  assert.deepEqual(song.shots.map(s => core.show(s.start)), ['0', '1']);
  assert.deepEqual(song.segments.map(s => core.show(s.clip.speed)), ['1/8', '1/8']);
  assert.deepEqual(song.audio.map(c => core.show(c.start)), ['0', '1']);
  const pcm = mixWav(song).subarray(44);
  assert.equal(pcm.length, 2 * 48_000 * 4);
  assert.deepEqual(pcm.subarray(0, pcm.length / 2), pcm.subarray(pcm.length / 2));
  for (const second of [0, 1]) {
    for (const i of [0, 7, 3, 5, 1, 2]) {
      const time = core.fraction(BigInt(second * 8 + i), 8n);
      const scene = song.sample(time);
      assert.ok(Math.abs(scene.objects[0].position[0] - (1 - i / 4)) < 1e-8);
      assert.ok(Math.abs(scene.view.eye[1] - (1 + i / 4)) < 1e-8);
      assert.equal(song.shutterAt(time), 36 + i * 18);
    }
  }
  const cut = film('Cropped');
  assert.equal(core.show(cut.duration), '1');
  assert.deepEqual(cut.audio.map(c => core.show(c.start)), ['0', '1/2']);
  assert.deepEqual(cut.audio.map(c => core.show(c.speed)), ['1/4', '1/4']);
});

test('out-of-order grid cues play in time with stable ties and both tick boundaries', t => {
  const { record } = fixture(t, beat);
  const take = record('Beat');
  assert.equal(take.audio.cues.length, 20);
  const five = take.audio.cues.slice(0, 5);
  assert.deepEqual(five.map(c => c.fraction), [0, 0.05, 0.8, 0.8, undefined]);
  assert.equal(five[2].channel, 'music');
  assert.equal(five[3].pan, 0.75);
  validateTake(take, 'beat.take');
  for (const fraction of [-0.1, 2, '0', null, 0.9, 1e-11, NaN, Infinity]) {
    five[1].fraction = fraction;
    assert.throws(() => validateTake(take, 'beat.take'), { code: 'RG305', message: /timing/ });
  }
  five[1].fraction = 0.05;
  take.audio.format = 'riffglass.game-audio/1';
  assert.throws(() => validateTake(take, 'beat.take'), { code: 'RG305', message: /timing/ });
});

test('a timing error leaves the tick and its sounds uncommitted', t => {
  for (const invalid of [beat.replace('0.05', '-0.1'), shot.replace('fraction = hit.fraction', 'fraction = 1.1')]) {
    const { project } = fixture(t, invalid);
    const { value, evaluator } = project.game(invalid.includes('game Beat') ? 'Beat' : 'Shot');
    const game = core.makeAuthoredGame(value, evaluator);
    const before = game.snapshot();
    assert.throws(() => game.step({}), { code: 'RG425', message: /fraction/ });
    assert.deepEqual(game.snapshot(), before);
  }
});

test('Web Audio schedules one batch with the same spacing as the take', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 90_000,
}, async t => {
  const { project, root } = fixture(t, beat);
  const game = build(project, project.target('Beat'));
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addInitScript(() => {
    const start = AudioBufferSourceNode.prototype.start;
    window.played = [];
    AudioBufferSourceNode.prototype.start = function (at, ...args) {
      window.played.push(at);
      return start.call(this, at, ...args);
    };
  });
  await page.goto(pathToFileURL(join(root, game.output)).href);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.waitForFunction(() => window.played.length >= 5);
  const times = await page.evaluate(() => window.played.slice(0, 5));
  assert.deepEqual(times.map(time => Math.round((time - times[0]) * 48000)), [0, 600, 9600, 9600, 12000]);
});
