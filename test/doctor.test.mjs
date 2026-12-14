import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { doctor, doctorText } from '../src/doctor.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const fresh = t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-doctor-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};
const find = (report, name) => report.checks.find(check => check.name === name);
// Stand-ins for ffmpeg and ffprobe on PATH.
const tools = ({ ffmpeg = true, muxers = '  E framehash Frame hash\n', encoders = ' V..... libx264  H.264\n A....D aac  AAC\n', ffprobe = true, release = '7.1' } = {}) => (command, flags) => {
  if (command === 'ffmpeg' && !ffmpeg) return { error: new Error('ENOENT') };
  if (command === 'ffprobe' && !ffprobe) return { error: new Error('ENOENT') };
  if (flags.includes('-muxers')) return { status: 0, stdout: muxers };
  return { status: 0, stdout: flags.includes('-encoders') ? encoders : `${command} version ${release} Copyright (c) the developers\nbuilt with gcc` };
};

test('doctor reports a machine with everything, and a project that compiles', async t => {
  const root = fresh(t);
  execFileSync(process.execPath, [cli, 'init', root, '--template', 'stage']);
  const report = await doctor(root, { tool: tools(), browser: false });
  assert.equal(report.ok, true);
  assert.equal(find(report, 'Node.js').status, 'ok');
  assert.deepEqual([find(report, 'ffmpeg').status, find(report, 'ffmpeg').detail], ['ok', 'ffmpeg version 7.1']);
  assert.equal(find(report, 'ffprobe').status, 'ok');
  assert.match(find(report, 'Project').detail, /^compiles; .*1 Game/);
  assert.match(doctorText(report), /^ok {7}Project: compiles/m);
});

test('doctor names each missing part, what it is needed for and how to add it, without failing', async t => {
  const report = await doctor(fresh(t), { tool: tools({ ffmpeg: false, ffprobe: false }), chrome: join(tmpdir(), 'no-such-chrome'), node: '22.3.0' });
  assert.equal(report.ok, true, 'Optional parts do not fail the check.');
  for (const name of ['ffmpeg', 'ffprobe', 'Chrome for WebGL films', 'Desktop packaging']) {
    const check = find(report, name);
    assert.equal(check.status, 'missing', name);
    assert.ok(check.needed.length > 10, name);
  }
  assert.match(find(report, 'ffmpeg').fix, /libx264/);
  assert.match(find(report, 'Desktop packaging').detail, /22\.12|not offered/);
  assert.equal(find(report, 'Project').status, 'none');
  const text = doctorText(report);
  assert.match(text, /Riffglass works here\. 4 optional parts are missing\./);
  assert.match(text, /Needed for: MP4 films/);

  const thin = await doctor(fresh(t), { tool: tools({ encoders: ' A....D aac  AAC\n' }), browser: false });
  assert.deepEqual([find(thin, 'ffmpeg').status, find(thin, 'ffmpeg').detail], ['missing', 'ffmpeg version 7.1, without libx264']);

  const noHashes = await doctor(fresh(t), { tool: tools({ muxers: ' E mp4 MP4\n' }), browser: false });
  assert.equal(find(noHashes, 'ffmpeg').status, 'missing');
  assert.match(find(noHashes, 'ffmpeg').fix, /framehash muxer/);

  // FFmpeg 4.4 is the oldest that passes the media tests; an older one is named with what to install, and a build from git is not judged.
  const old = find(await doctor(fresh(t), { tool: tools({ release: '4.3.2-static https://example.test/' }), browser: false }), 'ffmpeg');
  assert.deepEqual([old.status, old.detail, old.fix], ['missing', 'ffmpeg version 4.3.2-static https://example.test/, older than 4.4', 'Install FFmpeg 4.4 or later with libx264 and AAC.']);
  for (const release of ['4.4.2-0ubuntu0.22.04.1', 'n6.1.1', '10.0', 'N-113456-g1a2b3c4d5e']) {
    assert.equal(find(await doctor(fresh(t), { tool: tools({ release }), browser: false }), 'ffmpeg').status, 'ok', release);
  }
});

test('doctor fails on a Node.js that is too old and on a project that does not compile', async t => {
  const root = fresh(t);
  execFileSync(process.execPath, [cli, 'init', root, '--template', 'asset']);
  writeFileSync(join(root, 'main.rg'), 'export let broken: Mesh = 3\n');
  const report = await doctor(root, { tool: tools(), browser: false, node: '20.11.0' });
  assert.equal(report.ok, false);
  assert.equal(find(report, 'Node.js').status, 'fail');
  assert.equal(find(report, 'Project').status, 'fail');
  assert.match(find(report, 'Project').detail, /^RG\d+: /);
  assert.match(doctorText(report), /FAILED {3}Node\.js: 20\.11\.0/);
});

test('riffglass doctor --out writes a report with no source, no environment and no home path', async t => {
  const root = fresh(t);
  execFileSync(process.execPath, [cli, 'init', root, '--template', 'asset']);
  const out = join(root, 'report.json');
  const ran = spawnSync(process.execPath, [cli, 'doctor', '--project', root, '--chrome', join(homedir(), 'no-such-chrome'), '--out', out],
    { encoding: 'utf8', env: { ...process.env, RIFFGLASS_DOCTOR_SECRET: 'do-not-write-this' } });
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /Report written to/);
  const text = readFileSync(out, 'utf8');
  const report = JSON.parse(text);
  assert.equal(report.format, 'riffglass.doctor/1');
  assert.equal(find(report, 'Chrome for WebGL films').detail, `no browser at ~${sep}no-such-chrome`);
  assert.ok(!text.includes('do-not-write-this') && !text.includes(homedir()));
  assert.ok(!text.includes(readFileSync(join(root, 'main.rg'), 'utf8').split('\n')[0]));
  const structured = spawnSync(process.execPath, [cli, 'doctor', '--project', root, '--chrome', join(homedir(), 'no-such-chrome'), '--json'], { encoding: 'utf8' });
  assert.equal(JSON.parse(structured.stdout).format, 'riffglass.doctor/1');
});

test('doctor lists recent jobs that failed with their errors, and none of their files', async t => {
  const root = fresh(t);
  execFileSync(process.execPath, [cli, 'init', root, '--template', 'stage']);
  assert.equal((await doctor(root, { tool: tools(), browser: false })).jobs, undefined);
  const folder = join(root, 'build', '_mcp-jobs');
  mkdirSync(folder, { recursive: true });
  const job = (n, status, extra = {}) => {
    const id = `00000000-0000-4000-8000-00000000000${n}`;
    writeFileSync(join(folder, `${id}.json`), JSON.stringify({ format: 'riffglass.job/1', job: { id, kind: 'render', target: 'Tour', status,
      createdAt: `2026-01-0${n}T00:00:00.000Z`, finishedAt: `2026-01-0${n}T00:01:00.000Z`, ...extra } }));
  };
  job(1, 'succeeded', { files: [{ path: 'build/Tour.mp4' }] });
  job(2, 'failed', { diagnostic: { code: 'RG407', message: `MP4 needs FFmpeg; looked in ${join(homedir(), 'bin')}`, notes: ['secret note'],
    location: { file: 'main.rg', line: 3, column: 1, length: 4 } }, files: [{ path: 'build/Tour.wav' }] });
  job(3, 'cancelled');
  const report = await doctor(root, { tool: tools(), browser: false });
  assert.deepEqual(report.jobs, [{ kind: 'render', target: 'Tour', status: 'failed', createdAt: '2026-01-02T00:00:00.000Z', finishedAt: '2026-01-02T00:01:00.000Z',
    diagnostic: { code: 'RG407', message: `MP4 needs FFmpeg; looked in ~${sep}bin`, location: { file: 'main.rg', line: 3, column: 1 } } }]);
  // The same list through a link to the project, as a macOS temporary folder is reached.
  if (process.platform !== 'win32') {
    const link = `${root}-link`;
    symlinkSync(root, link);
    t.after(() => rmSync(link, { force: true }));
    assert.deepEqual((await doctor(link, { tool: tools(), browser: false })).jobs, report.jobs);
  }
  assert.match(doctorText(report), /Recent jobs that did not finish:\n {2}2026-01-02T00:01:00\.000Z {2}render Tour {2}failed {2}RG407: MP4 needs FFmpeg/);
});
