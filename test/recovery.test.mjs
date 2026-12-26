import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import {
  chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { jobHistory } from '../src/mcp/history.mjs';
import { projectJobs } from '../src/mcp/jobs.mjs';
import { liveProcess, processStart } from '../src/mcp/lease.mjs';
import { json, replace } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const sessionScript = fileURLToPath(new URL('./fixtures/job-session.mjs', import.meta.url));
const legacy = fileURLToPath(new URL('./fixtures/job-history-v1/', import.meta.url));
const media = process.env.RIFFGLASS_MEDIA_TEST === '1';
const posix = process.platform !== 'win32';
const never = new AbortController().signal;
const reel = (duration, heading = 'RECOVERY') => `const heading: String = control("${heading}", label = "Heading")
video Reel { sequence [card(heading, "RIFFGLASS", ${duration})] }
export Reel to "reel.mp4" at rate(30000, 1001)
`;
const heavy = { kind: 'render', target: 'Reel', size: '640x360', spatial: 2, temporal: 4 };
const frame = index => ({ kind: 'render', target: 'Reel', frame: index, size: '128x72' });

function project(t, source = reel('410ms')) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'riffglass-recovery-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'motion');
  writeFileSync(join(root, 'main.rg'), source);
  return root;
}

function open(t, root) {
  const jobs = projectJobs(root);
  t.after(() => jobs.close());
  return jobs;
}

async function eventually(read, description, limit = 30_000) {
  const deadline = Date.now() + limit;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 15));
  }
  assert.fail(description);
}

function terminate(pid) {
  assert.ok(Number.isInteger(pid) && pid > 1 && pid !== process.pid);
  try { process.kill(pid, 'SIGKILL'); }
  catch (error) { if (error.code !== 'ESRCH') throw error; }
}

// Starts another session in its own process and returns once its job has been accepted.
async function session(t, root, request, env = process.env, action = 'start') {
  const child = spawn(process.execPath, [sessionScript, root, JSON.stringify(request), action], { stdio: ['ignore', 'pipe', 'inherit'], env });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const accepted = JSON.parse((await lines.next()).value);
  const outcome = lines.next().then(({ value }) => value && JSON.parse(value));
  return { child, id: accepted.id, accepted, outcome };
}

const record = (root, id) => JSON.parse(readFileSync(join(root, 'build', '_mcp-jobs', id + '.json')));

function firstCheckpoint(root) {
  const frames = join(root, 'build', '_frames');
  if (!existsSync(frames)) return;
  for (const entry of readdirSync(frames, { withFileTypes: true })) {
    const path = join(frames, entry.name, 'frame-000000.png');
    if (entry.isDirectory() && existsSync(path + '.sha256')) return path;
  }
}

async function killSession(t, root, running) {
  const { worker } = await eventually(() => {
    const saved = record(root, running.id);
    return saved.worker && saved;
  }, 'The session did not record its worker.');
  t.after(() => terminate(worker));
  terminate(running.child.pid);
  // The worker notices its session is gone and stops the whole delivery, including an encoder.
  await eventually(() => !liveProcess(worker), 'The worker outlived its session.');
  return worker;
}

test('reads histories written before resumable journals and keeps them beside new jobs', { timeout: 60_000 }, async t => {
  const root = project(t);
  const store = join(root, 'build', '_mcp-jobs');
  mkdirSync(store, { recursive: true });
  cpSync(legacy, store, { recursive: true });
  const before = new Map(readdirSync(legacy).map(name => [name, readFileSync(join(store, name))]));
  const jobs = open(t, root);
  const listed = jobs.list(64);
  assert.deepEqual(listed.map(job => job.status).sort(), ['cancelled', 'failed', 'succeeded']);
  for (const earlier of listed) {
    const saved = JSON.parse(before.get(earlier.id + '.json'));
    assert.equal(saved.format, 'riffglass.job/1');
    assert.deepEqual(jobs.status(earlier.id), saved.job);
    // These records hold no operation, so there is nothing safe to run again.
    assert.throws(() => jobs.resume(earlier.id), { code: 'RG412' });
  }
  const done = listed.find(job => job.status === 'succeeded');
  assert.match(jobs.status(done.id).files[0].sha256, /^[\da-f]{64}$/);

  const fresh = jobs.start(frame(0));
  assert.equal((await jobs.wait(fresh.id, 30_000, never)).status, 'succeeded');
  assert.equal(record(root, fresh.id).format, 'riffglass.job/2');
  assert.equal(jobs.list(64).length, 4);
  for (const [name, bytes] of before) assert.deepEqual(readFileSync(join(store, name)), bytes);
});

test('ignores damaged journals, plans and leases without losing healthy jobs', { timeout: 60_000 }, async t => {
  const root = project(t);
  const store = join(root, 'build', '_mcp-jobs');
  const jobs = open(t, root);
  const healthy = jobs.start(frame(0));
  assert.equal((await jobs.wait(healthy.id, 30_000, never)).status, 'succeeded');
  const good = record(root, healthy.id);
  const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const pendingJob = n => ({ id: id(n), kind: 'render', target: 'Reel', status: 'running', createdAt: good.job.createdAt });
  const operation = good.operation;
  const damaged = [
    readFileSync(join(store, healthy.id + '.json')).subarray(0, 40),
    Buffer.from([0, 255, 254, 7]),
    '[]',
    'null',
    json({ ...good, job: { ...good.job, id: id(99) } }),
    json({ ...good, job: { ...good.job, id: id(5), finishedAt: 'yesterday' } }),
    json({ format: 'riffglass.job/2', job: pendingJob(6), operation, owner: 0 }),
    json({ format: 'riffglass.job/2', job: pendingJob(7), operation, owner: process.pid, ownerStart: 12 }),
    json({ format: 'riffglass.job/2', job: pendingJob(8), operation: { ...operation, target: 'Other' }, owner: process.pid }),
    json({ format: 'riffglass.job/2', job: { ...pendingJob(9), files: [{ path: '../outside' }] }, operation, owner: process.pid }),
    json({ format: 'riffglass.job/3', job: { ...good.job, id: id(10) }, operation }),
    json({ format: 'riffglass.job/1', job: pendingJob(11) }),
  ];
  damaged.forEach((bytes, index) => writeFileSync(join(store, id(index) + '.json'), bytes));
  mkdirSync(join(store, id(50) + '.json'));
  if (posix) {
    writeFileSync(join(root, 'elsewhere.json'), json({ ...good, job: { ...good.job, id: id(51) } }));
    symlinkSync(join(root, 'elsewhere.json'), join(store, id(51) + '.json'));
  }
  writeFileSync(join(store, healthy.id + '.plan'), 'not a fingerprint');
  writeFileSync(join(store, 'notes.json'), '{}');

  const observer = open(t, root);
  assert.deepEqual(observer.list(64).map(job => job.id), [healthy.id]);
  assert.deepEqual(jobHistory(root).list().map(job => job.id), [healthy.id]);
  for (let index = 0; index < 12; index++) assert.throws(() => observer.status(id(index)), { code: 'RG412' });
  assert.equal(jobHistory(root).plan(healthy.id), undefined);

  // A damaged lease ticket is superseded instead of blocking the project forever.
  const lease = join(store, 'lease');
  const newest = readdirSync(lease).sort().at(-1);
  writeFileSync(join(lease, newest), '{"format":"riffglass.lease/1","owner":');
  const next = observer.start(frame(1));
  assert.equal((await observer.wait(next.id, 30_000, never)).status, 'succeeded');
  writeFileSync(join(lease, readdirSync(lease).sort().at(-1)), json({ format: 'riffglass.lease/1', owner: 'me', released: false }));
  const after = observer.start(frame(2));
  assert.equal((await observer.wait(after.id, 30_000, never)).status, 'succeeded');
  assert.equal(observer.list(64).length, 3);
});

test('does not mistake a reused process ID for the session that owned a job', {
  skip: processStart(process.pid) === undefined && 'This platform exposes no process start time.',
  timeout: 60_000,
}, async t => {
  const root = project(t);
  const store = join(root, 'build', '_mcp-jobs');
  const jobs = open(t, root);
  const seed = jobs.start(frame(0));
  assert.equal((await jobs.wait(seed.id, 30_000, never)).status, 'succeeded');
  const { operation } = record(root, seed.id);
  const started = processStart(process.pid);
  assert.equal(liveProcess(process.pid, started), true);
  // Every job hand-off asks for start times; the cost of one uncached answer is recorded per host.
  const idle = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' });
  t.after(() => idle.kill());
  const asking = performance.now();
  const answer = processStart(idle.pid);
  t.diagnostic(`An uncached process start lookup took ${Math.round(performance.now() - asking)} ms on ${process.platform} and ${answer ? 'answered' : 'gave no answer'}.`);
  assert.equal(liveProcess(process.pid, started + '0'), false);

  // This process stands in for an unrelated program that was later given the dead session's process ID.
  const write = (id, ownerStart, extra = {}) => writeFileSync(join(store, id + '.json'), json({
    format: 'riffglass.job/2', operation, owner: process.pid, ownerStart, ...extra,
    job: { id, kind: 'render', target: 'Reel', status: 'running', createdAt: '2026-01-01T00:00:00.000Z', startedAt: '2026-01-01T00:00:00.000Z' },
  }));
  const reused = '00000000-0000-4000-8000-000000000001';
  const current = '00000000-0000-4000-8000-000000000002';
  const worker = '00000000-0000-4000-8000-000000000003';
  write(reused, started + '0');
  write(current, started);
  write(worker, started + '0', { worker: process.pid, workerStart: started + '1' });
  assert.equal(jobs.status(reused).status, 'interrupted');
  assert.equal(jobs.status(reused).resumable, true);
  assert.equal(jobs.status(reused).diagnostic.code, 'RG416');
  assert.equal(jobs.status(worker).status, 'interrupted');
  assert.equal(jobs.status(current).status, 'running');
  assert.throws(() => jobs.resume(current), { code: 'RG412' });

  // The dead session also left the project lease held under the same reused ID.
  const lease = join(store, 'lease');
  const ticket = (BigInt(readdirSync(lease).sort().at(-1).slice(0, 20)) + 1n).toString().padStart(20, '0') + '.json';
  writeFileSync(join(lease, ticket), json({ format: 'riffglass.lease/1', owner: process.pid, ownerStart: started + '0', released: false }));
  const attempt = jobs.resume(reused);
  assert.equal(attempt.retryOf, reused);
  assert.equal((await jobs.wait(attempt.id, 30_000, never)).status, 'succeeded');

  // A live holder with the recorded start time still excludes other writers.
  const held = (BigInt(readdirSync(lease).sort().at(-1).slice(0, 20)) + 1n).toString().padStart(20, '0') + '.json';
  writeFileSync(join(lease, held), json({ format: 'riffglass.lease/1', owner: process.ppid, ownerStart: processStart(process.ppid), released: false }));
  assert.throws(() => jobs.write(() => assert.fail('The lease was not honoured.')), { code: 'RG412' });
  const waiting = jobs.start(frame(1));
  assert.equal((await jobs.wait(waiting.id, 600, never)).status, 'queued');
  rmSync(join(lease, held));
  assert.equal((await jobs.wait(waiting.id, 30_000, never)).status, 'succeeded');
});

test('runs concurrent submissions from separate sessions one at a time', { timeout: 120_000 }, async t => {
  const root = project(t);
  const sessions = await Promise.all([0, 1, 2, 3, 4].map(index => session(t, root, frame(index))));
  const outcomes = await Promise.all(sessions.map(item => item.outcome));
  assert.deepEqual(outcomes.map(job => job.status), Array(5).fill('succeeded'));
  assert.deepEqual(outcomes.map(job => job.result.frame).sort(), [0, 1, 2, 3, 4]);
  const spans = outcomes.map(job => [Date.parse(job.startedAt), Date.parse(job.finishedAt)]).sort(([a], [b]) => a - b);
  for (let index = 1; index < spans.length; index++) {
    assert.ok(spans[index][0] >= spans[index - 1][1], `Jobs ${index - 1} and ${index} held the project together.`);
  }
  const jobs = open(t, root);
  assert.equal(jobs.list(64).length, 5);
  assert.equal(jobs.write(() => 'saved'), 'saved');
});

test('resumes frame generation after its session is killed and rejects a changed plan', { timeout: 180_000 }, async t => {
  const root = project(t, reel('1s'));
  const operation = { ...heavy, pngOnly: true };
  const running = await session(t, root, operation);
  const queued = await session(t, root, frame(3));
  assert.equal(queued.accepted.status, 'queued');
  const checkpoint = await eventually(() => firstCheckpoint(root), 'No frame checkpoint was published.');
  await killSession(t, root, running);
  const bytes = readFileSync(checkpoint);
  const { mtimeMs } = statSync(checkpoint);

  const jobs = open(t, root);
  const interrupted = jobs.status(running.id);
  assert.equal(interrupted.status, 'interrupted');
  assert.equal(interrupted.resumable, true);
  // The other session's queued job ran once the dead session's lease lapsed.
  assert.equal((await queued.outcome).status, 'succeeded');

  const attempt = jobs.resume(running.id);
  assert.notEqual(attempt.id, running.id);
  assert.equal(attempt.retryOf, running.id);
  const recovered = await jobs.wait(attempt.id, 120_000, never);
  assert.equal(recovered.status, 'succeeded');
  assert.ok(recovered.result.reusedFrames >= 1 && recovered.result.reusedFrames < recovered.result.frames);
  assert.deepEqual(readFileSync(checkpoint), bytes);
  assert.equal(statSync(checkpoint).mtimeMs, mtimeMs);
  const folder = join(checkpoint, '..');
  assert.equal(readdirSync(folder).filter(name => /^frame-\d{6}\.png$/.test(name)).length, recovered.result.frames);
  assert.equal(jobs.status(running.id).status, 'interrupted');

  // An editor can save while the worker imports the CLI. A pin checked before
  // this import must not authorize a render that loads the revised source after it.
  const source = join(root, 'main.rg');
  const revised = reel('1s', 'REVISED');
  const loader = join(root, 'edit-on-cli-import.mjs');
  writeFileSync(loader, `
    import { writeFileSync } from 'node:fs';
    export function resolve(specifier, context, nextResolve) {
      if (context.parentURL?.endsWith('/src/mcp/job-worker.mjs') && specifier.endsWith('/bin/riffglass.mjs')) {
        writeFileSync(${JSON.stringify(source)}, ${JSON.stringify(revised)});
      }
      return nextResolve(specifier, context);
    }
  `);
  const register = `import { register } from 'node:module'; register(${JSON.stringify(pathToFileURL(loader).href)});`;
  const env = { ...process.env, NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(register)}` };
  const stale = await session(t, root, running.id, env, 'resume');
  const refused = await stale.outcome;
  assert.equal(readFileSync(source, 'utf8'), revised);
  assert.equal(refused.status, 'failed');
  assert.equal(refused.diagnostic.code, 'RG411');
  assert.deepEqual(readFileSync(checkpoint), bytes);
});

test('keeps the last validated delivery when a session dies during encoding, then resumes from every frame', {
  skip: !media || !posix, timeout: 180_000,
}, async t => {
  const root = project(t);
  const jobs = open(t, root);
  const first = jobs.start(heavy);
  const delivered = await jobs.wait(first.id, 120_000, never);
  assert.equal(delivered.status, 'succeeded');
  const outputs = [delivered.result.output, delivered.result.audio, delivered.result.manifest];
  const validated = outputs.map(path => readFileSync(join(root, path)));

  // Revised audio and picture share the delivered names, so the interrupted encode must not replace either.
  writeFileSync(join(root, 'main.rg'), reel('410ms', 'REVISED'));
  const tools = mkdtempSync(join(tmpdir(), 'riffglass-encoder-'));
  t.after(() => rmSync(tools, { recursive: true, force: true }));
  const mark = join(tools, 'encoding');
  writeFileSync(join(tools, 'ffmpeg'), `#!/bin/sh\ntouch "${mark}"\nexec sleep 120\n`);
  chmodSync(join(tools, 'ffmpeg'), 0o755);
  const running = await session(t, root, heavy, { ...process.env, PATH: tools + delimiter + process.env.PATH });
  await eventually(() => existsSync(mark), 'The delivery never reached its encoder.', 120_000);
  await killSession(t, root, running);

  assert.equal(jobs.status(running.id).status, 'interrupted');
  outputs.forEach((path, index) => assert.deepEqual(readFileSync(join(root, path)), validated[index], path));
  const staged = () => readdirSync(join(root, 'build')).filter(name => name.includes('.tmp'));
  assert.ok(staged().length >= 1);
  const old = new Date(Date.now() - 5 * 60_000);
  for (const name of staged()) utimesSync(join(root, 'build', name), old, old);

  const attempt = jobs.resume(running.id);
  const recovered = await jobs.wait(attempt.id, 120_000, never);
  assert.equal(recovered.status, 'succeeded');
  assert.equal(recovered.result.reusedFrames, recovered.result.frames);
  assert.equal(recovered.result.reusedDelivery, false);
  assert.deepEqual(staged(), []);
  const video = join(root, recovered.result.output);
  assert.notDeepEqual(readFileSync(video), validated[0]);
  const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-of', 'json', video]));
  assert.equal(streams[0].nb_read_frames, String(recovered.result.frames));
  assert.equal(streams[1].sample_rate, '48000');
  const again = jobs.start(heavy);
  assert.equal((await jobs.wait(again.id, 60_000, never)).result.reusedDelivery, true);
});

test('resumes a batch after its session is killed, reusing delivered variants, and rejects an edited spec', {
  skip: !media, timeout: 240_000,
}, async t => {
  const root = project(t, reel('1s'));
  const spec = { format: 'riffglass.batch/1', id: 'recovery', variants: [
    { id: 'quick', target: 'Reel', size: '128x72' },
    { id: 'slow', target: 'Reel', size: '640x360', spatial: 2, temporal: 4, controls: { 'main.rg#heading': 'SECOND' } },
  ] };
  writeFileSync(join(root, 'variants.json'), JSON.stringify(spec));
  const operation = { kind: 'render-batch', path: 'variants.json' };
  const running = await session(t, root, operation);
  const batch = join(root, 'build', '_batches', 'batch-recovery');
  // When the wait fails, the states that were seen say whether the batch stalled, failed or finished unobserved.
  const seen = [];
  const partial = await eventually(() => {
    if (!existsSync(batch)) return;
    for (const name of readdirSync(batch).filter(name => /^report-.*\.json$/.test(name))) {
      const report = JSON.parse(readFileSync(join(batch, name)));
      const state = report.variants.map(variant => variant.status + (variant.error ? ` (${JSON.stringify(variant.error)})` : '')).join(', ');
      if (seen.at(-1) !== state) seen.push(state);
      if (report.variants[0].status === 'succeeded' && report.variants[1].status === 'rendering') return report;
    }
  }, 'The batch never reached its second variant.', 120_000).catch(error => {
    // A new error, because the test reporter prints the stack, which keeps the message the error was made with.
    throw new Error(`${error.message} Batch folder ${existsSync(batch) ? `held ${readdirSync(batch).join(', ') || 'nothing'}` : 'was never created'}; states seen: ${seen.join(' → ') || 'none'}; job: ${JSON.stringify((() => { try { return open(t, root).status(running.id); } catch (failed) { return String(failed); } })()).slice(0, 600)}.`, { cause: error });
  });
  const quick = join(root, partial.variants[0].delivery.output);
  const bytes = readFileSync(quick);
  const { mtimeMs } = statSync(quick);
  await killSession(t, root, running);

  const jobs = open(t, root);
  assert.equal(jobs.status(running.id).status, 'interrupted');
  const attempt = jobs.resume(running.id);
  const recovered = await jobs.wait(attempt.id, 180_000, never);
  assert.equal(recovered.status, 'succeeded');
  assert.equal(recovered.result.status, 'succeeded');
  const [one, two] = recovered.result.variants;
  assert.equal(one.delivery.reusedDelivery, true);
  assert.equal(two.delivery.reusedDelivery, false);
  assert.deepEqual(readFileSync(quick), bytes);
  assert.equal(statSync(quick).mtimeMs, mtimeMs);
  const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-of', 'json', join(root, two.delivery.output)]));
  assert.equal(streams[0].nb_read_frames, String(two.delivery.frames));

  spec.variants[1].controls['main.rg#heading'] = 'THIRD';
  writeFileSync(join(root, 'variants.json'), JSON.stringify(spec));
  const stale = jobs.resume(running.id);
  const refused = await jobs.wait(stale.id, 60_000, never);
  assert.equal(refused.status, 'failed');
  assert.equal(refused.diagnostic.code, 'RG411');
  assert.deepEqual(readFileSync(quick), bytes);
});

// MCP hosts start servers with a handful of environment variables. The start-time lookup has to work there too.
const hostVariables = ['APPDATA', 'HOMEDRIVE', 'HOMEPATH', 'LOCALAPPDATA', 'PATH', 'PROCESSOR_ARCHITECTURE', 'SYSTEMDRIVE', 'SYSTEMROOT',
  'TEMP', 'USERNAME', 'USERPROFILE', 'PROGRAMFILES', 'HOME', 'LOGNAME', 'SHELL', 'TERM', 'USER'];
test('reads a process start time under the reduced environment of an MCP host', {
  skip: processStart(process.pid) === undefined && 'This platform exposes no process start time.', timeout: 60_000,
}, t => {
  const lease = fileURLToPath(new URL('../src/mcp/lease.mjs', import.meta.url));
  const script = `const { processStart } = await import(${JSON.stringify(new URL('../src/mcp/lease.mjs', import.meta.url).href)});
    const began = performance.now();
    const value = processStart(process.ppid);
    console.log(JSON.stringify({ ms: Math.round(performance.now() - began), answered: value !== undefined }));`;
  assert.ok(existsSync(lease));
  const reduced = Object.fromEntries(Object.entries(process.env).filter(([name]) => hostVariables.includes(name.toUpperCase())));
  const run = env => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { env, encoding: 'utf8' }));
  const full = run(process.env);
  const host = run(reduced);
  t.diagnostic(`Start lookup on ${process.platform}: full environment ${full.ms} ms, host environment ${host.ms} ms${host.answered ? '' : ' with no answer'}.`);
  assert.ok(host.answered, 'The lookup gave no answer.');
  assert.ok(host.ms < 3000, `The lookup took ${host.ms} ms.`);
});

test('replacing a file waits out a program that holds it open, and gives up on any other failure', () => {
  const held = Object.assign(new Error('held'), { code: 'EPERM' });
  let calls = 0;
  assert.equal(replace('from', 'to', (from, to) => { if (++calls < 3) throw held; return `${from}>${to}`; }), 'from>to');
  assert.equal(calls, 3);
  const gone = Object.assign(new Error('gone'), { code: 'ENOENT' });
  calls = 0;
  assert.throws(() => replace('from', 'to', () => { calls++; throw gone; }), gone);
  assert.equal(calls, 1);
});
