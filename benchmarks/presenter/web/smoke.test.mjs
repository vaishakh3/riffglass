// No browser, server, SDK or network access. All generated inputs are tiny.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { byteRange, preflight, serve } from './smoke.mjs';

const hash = x => createHash('sha256').update(x).digest('hex');
function mock(t, performer = 'ines') {
  const root = mkdtempSync(join(tmpdir(), 'presenter-smoke-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const site = join(root, 'site'), project = join(root, 'project');
  mkdirSync(site);
  mkdirSync(project);
  mkdirSync(join(site, 'runtime'));
  const name = performer === 'ines' ? 'Inés' : 'Mira';
  const line = 'Synthetic fixture for preflight only.';
  const save = (path, data) => writeFileSync(path, JSON.stringify(data));
  save(join(project, 'performance.json'), {performer, frames: 120, fps: 24, closedLipFrames: [10], fullBlinkFrames: [59]});
  save(join(project, 'speech.json'), {line, voice:'supplied'});
  writeFileSync(join(site, 'index.html'), '<title>'+ name + ' • Riffglass</title><h1 id="name">' + name + '</h1>');
  for (const asset of ['play.mjs', 'live.mjs', 'stream.mjs', 'screen.css','runtime/graphics.mjs',
    'runtime/morph-stream.mjs', 'runtime/stage-gl.mjs', 'runtime/panels.mjs', 'runtime/panel-fit.mjs']) {
    writeFileSync(join(site, asset), 'unused');
  }
  const frames = Array.from({length:120}, (_, i) => {
    const amount = i === 10 ? 0 : .3;
    return [{header:[Math.sin(i/20)]}, {}, {header:[amount, i===59?1:0]}, {}, {header:[amount]}, {header:[amount]}];
  });
  const actors = [['outfit',['inhale']],['hair',[]],['face',['smile','blink']],['brows',['brow']],
    ['eyes',['smile']],['oral',['smile']]].map(([id,names]) => ({id,names}));
  const take = {format:'mira.web/1', frames, actors, line, fps:24, sampleRate:48000, voice:{arrayType:'Int16Array', count:480000}};
  const movie = Buffer.from('sample-bytes');
  writeFileSync(join(site,'native.mp4'), movie);
  const cfg = {line, performer, displayName:name, voiceLabel:'Supplied narration', count:120, fps:24, width:432, height:768,
    fingerprint:hash('project'), wavSha256:hash('audio'), proxy:'native.mp4', proxySha256:hash(movie)};
  function write() {
    const bytes=Buffer.from(JSON.stringify(take)), length=Buffer.alloc(4);
    length.writeUInt32LE(bytes.length, 0);
    const body=gzipSync(Buffer.concat([length, bytes]));
    writeFileSync(join(site,'take.bin'), body);
    cfg.takeSha256=hash(body);
    save(join(site,'config.json'), cfg);
  }
  write();
  return {site, project, cfg, take, write};
}

test('a portrait ID tracks the fitted identity even when its rig is Mira', async t => {
  const { site, project, cfg, write } = mock(t, 'mira');
  writeFileSync(join(project, 'performance.json'), JSON.stringify({
    performer: 'mira', identity: { id: 'mara', format: 'riffglass.portrait/v1' },
  }));
  writeFileSync(join(site, 'index.html'), '<title>Mara • Riffglass</title><h1 id="name">Mara</h1>');
  cfg.displayName = 'Mara';
  write();
  assert.equal((await preflight(site, project)).name, 'Mara'); // older pack
  cfg.portraitId = 'mara';
  write();
  const info = await preflight(site, project);
  for (const mode of ['id', 'legacy']) {
    let request;
    await serve({ route(_, callback) { request = callback; } }, site, info, mode, { requests: [], errors: [] });
    const response = await request({
      request: () => ({ url: () => 'http://127.0.0.1:18873/local/presenter/config.json',
        method: () => 'GET', headers: () => ({}) }),
      fulfill: result => result,
    });
    const fallback = JSON.parse(response.body);
    assert.equal(fallback.displayName, undefined);
    assert.equal(fallback.portraitId, mode === 'legacy' ? undefined : 'mara');
  }
  cfg.portraitId = 'nari';
  write();
  await assert.rejects(preflight(site, project), /Wrong portrait ID/);
});

test('an independent cheek track follows the eyes during lip closure', async t => {
  const { site, project, take, write } = mock(t);
  writeFileSync(join(project, 'performance.json'), JSON.stringify({
    performer: 'ines', frames: 120, fps: 24, closedLipFrames: [10], independentCheeks: true,
  }));
  take.actors[2].names.push('cheek');
  take.actors[4].names = ['cheek'];
  for (const frame of take.frames) {
    frame[2].header.push(.17);
    frame[4].header = [.17];
  }
  write();
  assert.equal((await preflight(site, project)).closed, null);
  take.frames[10][4].header[0] = 0;
  write();
  await assert.rejects(preflight(site, project), assert.AssertionError);
  take.frames[10][2].header[2] = 0;
  write();
  assert.equal((await preflight(site, project)).closed, 10);
});

test('single-range requests support open ends and reject invalid or multiple ranges', () => {
  assert.deepEqual(byteRange(undefined, 12), [0,11]);
  assert.deepEqual(byteRange('bytes=2-4', 12), [2,4]);
  assert.deepEqual(byteRange('bytes=8-', 12), [8,11]);
  assert.deepEqual(byteRange('bytes=8-99', 12), [8,11]);
  assert.deepEqual(byteRange('bytes=-3', 12), [9,11]);
  for (const x of ['bytes=4-3','bytes=-','bytes=12-','bytes=-0','bytes=0-2,3-4']) assert.equal(byteRange(x,12),null);
});
test('both identity headers, packed smile ranges, corrupted data and mismatched speaker labels', async t => {
  for (const id of ['mira','ines']) {
    const {site, project, take, write, cfg}=mock(t,id);
    const info=await preflight(site,project,false);
    assert.deepEqual([info.marker,info.closed,info.blink,info.performer],[104,10,59,id]);
    take.frames[50][4].header[0]=0;
    write();
    await assert.rejects(preflight(site,project,false), /deep-equal/);
    cfg.displayName='Wrong name';
    write();
    await assert.rejects(preflight(site,project,false),/Wrong name/);
    cfg.displayName=info.name;
    write();
    writeFileSync(join(site,'take.bin'),'bad');
    await assert.rejects(preflight(site,project,false),/checksum mismatch/);
  }
});
test('interception delivers MP4 ranges, metadata fallbacks and an isolated direct config', async t => {
  const {site,project}=mock(t);
  const info=await preflight(site,project,false);
  const base='http://127.0.0.1:18873/local/presenter/';
  for (const mode of ['normal','direct','legacy','id']) {
    let serveRequest;
    const record = {requests:[], errors:[]};
    await serve({ route(_, callback){serveRequest=callback;} },site,info,mode,record);
    const request = (url,range) => serveRequest({
      request:()=>({url:()=>url,method:()=> 'GET', headers:()=>({range})}),
      fulfill:r=>r,abort:async()=>null,
    });
    const cfg=JSON.parse((await request(base+'config.json')).body);
    assert.equal(cfg.displayName, ['id','legacy'].includes(mode) ? undefined : 'Inés');
    assert.equal(cfg.performer, mode==='legacy'?undefined:'ines');
    assert.equal(cfg.proxy, mode==='direct'?undefined:'native.mp4');
    assert.equal((await request(base+'index.html?test')).status,200);
    if (mode!=='direct') {
      const r=await request(base+'native.mp4','bytes=2-6');
      assert.equal(r.status,206);
      assert.equal(r.headers['content-range'],'bytes 2-6/12');
      assert.equal(r.body.toString(),'mple-');
      assert.equal((await request(base+'native.mp4','bytes=24-')).status,416);
    }
    assert.deepEqual(record.errors,[]);
    assert.equal(await request(base+'../other.json'),null);
    assert.equal(record.errors.length,1);
  }
});
