// node benchmarks/angle-recovery/run.mjs NEW_DIRECTORY
// Keep the first preview, including refusals. Never apply it to the saved project.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { openProject } from 'riffglass';
import { prepareTimeline } from '../../src/jobs.mjs';
import { pngPixels } from '../../src/png-input.mjs';
import { core, hash, loadProject } from '../../src/project.mjs';
import { initializeProject } from '../../src/templates.mjs';
import { cases } from './cases.mjs';
import { verifyOrbit } from './geometry.mjs';

const repo = resolve(import.meta.dirname, '../..');
const control = 'main.rg#start_detail', target = 'Film', entry = 'main.rg';
const focus = { subject: 'product', margin: 0.12, clearance: 0.05 };
const frames = [2, 3, 4, 5, 6, 7, 8, 9];
const offsets = [-30, 30, -60, 60, -90, 90, -120, 120, -150, 150, -180, 180];
const ranges = [['lead', 0, 2], ['detail', 2, 10], ['tail', 10, 12]];
const info = bytes => ({ bytes: Buffer.byteLength(bytes), sha256: hash(bytes) });
function save(path, data) {
  writeFileSync(path, data, { flag: 'wx' });
  return info(data);
}

function snapshot(root) {
  return readdirSync(root).sort().map(name => {
    const path = join(root, name), stat = lstatSync(path);
    assert.ok(stat.isFile() || stat.isDirectory());
    return [name, stat.isFile() ? info(readFileSync(path)) : snapshot(path)];
  });
}

function fixture(path, source) {
  initializeProject(path, 'asset');
  writeFileSync(join(path, entry), source);
  return openProject(path);
}

// Enumerate legal values independently. The first offset at a physical bearing wins.
function starts({ start, limit }, { min, max }) {
  const legal = new Map();
  for (const offset of [0, ...offsets]) {
    const value = start + offset;
    if (Math.abs(offset) > limit || value < min || value > max) continue;
    const key = (value % 360 + 360) % 360;
    if (!legal.has(key)) legal.set(key, { start: value, offset });
  }
  return [...legal.values()];
}

const fraction = ([a, b], [c, d]) => a * d - b * c;
function better(a, b) {
  return (a.minimum - b.minimum || fraction(a.minimumFraction, b.minimumFraction) ||
    a.median - b.median || Math.abs(b.offset) - Math.abs(a.offset)) > 0;
}

function score(samples, original) {
  const complete = samples.length === 8 && samples.every(({ frame, shot, flags, close, subject: s }, i) =>
    frame === frames[i] && shot === 'detail' && close === 0 && flags.every(f => ['blocked', 'mostly-blocked'].includes(f)) &&
    s?.extent?.rect?.length === 4 && !s.extent.outside.length && Number.isFinite(s.visibility) &&
    Number.isInteger(s.potential) && s.potential >= 4 && s.potential <= 65 * 37 &&
    Number.isInteger(s.visible) && s.visible >= 0 && s.visible <= s.potential);
  if (!complete) return { eligible: false, reason: 'Incomplete or unsafe measurement' };
  const blocked = samples.some(s => s.flags.length);
  const hits = samples.map(s => s.subject.visible).sort((a, b) => a - b);
  const minimum = hits[0], median = (hits[3] + hits[4]) / 2;
  const [minimumFraction] = samples.map(({ subject: s }) => [s.visible, s.potential]).sort(fraction);
  const areas = samples.map(({ subject: { extent: { rect: [l, t, r, b] } } }) => (r - l) * (b - t));
  const result = { minimum, median, minimumFraction, areas, blocked };
  const reasons = [];
  if (!original) reasons.push(blocked ? 'Saved shot' : 'Already clear');
  else {
    if (!original.blocked) reasons.push('No recoverable obstruction');
    if (blocked) reasons.push('Flagged frame');
    if (minimum < 8) reasons.push('Fewer than eight visible hits');
    if (2 * minimumFraction[0] < minimumFraction[1]) reasons.push('Under half visible');
    if (minimum <= original.minimum) reasons.push('Minimum did not improve');
    if (median <= original.median) reasons.push('Median did not improve');
  }
  return { ...result, eligible: !reasons.length, reasons };
}

// The only allowed difference is this literal in the generated, labelled control.
function patch(spec, start) {
  const prefix = 'const start_detail: Angle = control(';
  const at = spec.source.indexOf(prefix);
  assert.ok(at >= 0 && at === spec.source.lastIndexOf(prefix));
  const offset = at + prefix.length, before = spec.start + 'deg', after = start + 'deg';
  assert.ok(spec.source.startsWith(before + ',', offset));
  const source = spec.source.slice(0, offset) + after + spec.source.slice(offset + before.length);
  return { source, offset, before, after };
}

function prepared(root, { shot, size }, source) {
  const p = loadProject(root, new Map(), { overlay: new Map([[entry, source]]) });
  return prepareTimeline(p, p.target(target), { shot, size });
}

function shotRanges({ timeline, fps }) {
  const boundary = time => Number(core.ceil(core.mul(time, fps)));
  return timeline.shots.map(s => [s.name, boundary(s.start), boundary(s.end)]);
}

function concealed({ part, limit }, i) {
  if (part === 'pair/stud' && (!i || limit === 30)) return 'shield';
  if (part === 'token') return 'shell';
}

function checkTrials(row, spec, saved, root, original, check, attempt) {
  const trials = row.search?.trials ?? [];
  const { sheetRevision } = row.request;
  const knob = saved.controls(target).find(c => c.id === control);
  check(knob.value === spec.start && knob.unit === 'deg' && !knob.readOnly, 'Wrong start control');
  const base = score(original.samples);
  const legal = starts(spec, knob);
  const plan = base.blocked ? legal : legal.slice(0, 1);
  check(equal(trials.map(({ start, offset }) => ({ start, offset })), plan), 'Missing, duplicate or out-of-order trials');
  check(equal(original.samples, trials[0]?.samples), 'Saved framing differs from the first trial');
  if (spec.id === 'front-of-dial') check(base.blocked === false, 'Saved dial was not clear');
  row.scores = [];
  let winner;
  for (const [i, trial] of trials.entries()) {
    const { start, offset, samples } = trial;
    const label = 'Trial ' + i + ' at ' + start + ' degrees';
    const result = { start, offset };
    row.scores.push(result);
    attempt(label + ' score', () => {
      Object.assign(result, score(samples, i ? base : undefined));
      check(result.eligible === trial.eligible, label + ' eligibility mismatch');
      if (result.eligible && (winner === undefined || better(result, row.scores[winner]))) winner = i;
      const blocker = concealed(spec, i);
      if (blocker) check(samples.length === 8 && samples.every(({ subject: s }, j) =>
        result.areas?.[j] > 0 && s.potential >= 4 && s.visible === 0 &&
        equal(s.blockers, [{ object: 'product', part: blocker, count: s.potential }])), label + ' concealment mismatch');
    });
    attempt(label + ' geometry', () => {
      const { source, offset: at, before, after } = patch(spec, start);
      result.source = info(source);
      if (i) {
        const selection = [control, start];
        const edit = saved.proposeControl(target, { sheetRevision, selection });
        result.selection = selection;
        result.revision = edit.revision;
        check(edit.status === 'proposed' && edit.expectedSha256 === row.source.sha256 &&
          edit.path === entry && edit.offset === at && edit.before === before && edit.after === after &&
          equal(edit.affectedTargets, [target]), label + ' differs from the checked control');
      }
      const clip = prepared(root, spec, source);
      check(equal(shotRanges(clip), ranges), label + ' changed shot ranges');
      result.geometry = verifyOrbit(clip, { ...spec, start }, samples);
      const g = result.geometry, first = row.scores[0].geometry;
      check(g.pieces === (spec.part === 'pair/stud' ? 2 : 1), label + ' missing part pieces');
      check(g.meshSha256 === first?.meshSha256 && g.lightSha256 === first?.lightSha256, label + ' changed mesh or light');
    });
  }
  row.independentWinner = winner ?? null;
  check(row.search?.winner === winner, 'Winner differs from independent ranking');
  check((row.status === 'proposed') === (winner !== undefined), 'Outcome differs from the decision rule');
  if (winner !== undefined) check(row.proposal?.value === trials[winner].start, 'Proposed value differs from the winner');
}

function checkSheet(row, side, sheet, sdk, framing, media, check) {
  const { part, size } = row;
  const options = { size, frames, subject: focus.subject, part, margin: focus.margin };
  const { report } = sheet;
  const picture = save(join(media, side + '-sheet.png'), sheet.png);
  row[side].sheet = { ...picture, fingerprint: report.fingerprint };
  check(picture.sha256 === report.sha256 && equal(sheet, sdk.inspect(target, options)), side + ' inspection mismatch');
  check(equal(report.grid, framing.grid) && report.part === part && report.subject === focus.subject &&
    equal(report.tiles.map(tile => tile.frame), frames), side + ' wrong inspection selection');
  for (const [i, tile] of report.tiles.entries()) {
    const sample = framing.samples[i];
    check(tile.frame === sample.frame && equal(tile.flags, sample.flags) && equal(tile.subject, sample.subject),
      side + ' framing and preview differ at frame ' + tile.frame);
  }
}

function checkOutputs(row, saved, next, media, check, attempt) {
  const [width, height] = row.size.split('x').map(Number);
  const a = saved.film(target), b = next.film(target);
  const timing = film => [film.frames, film.fps, film.seconds];
  check(equal(timing(a), [12, 8, 1.5]) && equal(timing(a), timing(b)), 'Wrong film timing');
  row.glbs = {};
  for (const editable of [false, true]) {
    const layout = editable ? 'editable' : 'ordinary';
    attempt(layout + ' model', () => {
      const x = saved.modelGlb('Model', { editable }), y = next.modelGlb('Model', { editable });
      row.glbs[layout] = { before: info(x), after: info(y) };
      check(equal(x, y), layout + ' model changed');
    });
  }
  row.frames = [];
  for (let frame = 0; frame < 12; frame++) attempt('Frame ' + frame, () => {
    const before = a.framePng(frame, width, height), after = b.framePng(frame, width, height);
    const x = pngPixels(before, width, height), y = pngPixels(after, width, height);
    let changedPixels = 0;
    for (let i = 0; i < x.length; i += 4) if (x.readUInt32LE(i) !== y.readUInt32LE(i)) changedPixels++;
    row.frames.push({ frame, changedPixels,
      before: save(join(media, 'before-' + frame + '.png'), before),
      after: save(join(media, 'after-' + frame + '.png'), after) });
    if (!frames.includes(frame) || row.status === 'declined') check(equal(before, after), 'Unrelated frame changed ' + frame);
  });
}

function measure(spec, row, out) {
  const { id, source, shot, part, size, limit } = spec;
  const folder = join(out, 'projects', id), media = join(out, 'media', id);
  const root = join(folder, 'saved'), isolated = join(folder, 'after');
  mkdirSync(folder);
  mkdirSync(media);
  const saved = fixture(root, source);
  const files = snapshot(root);
  assert.equal(hash(readFileSync(join(root, entry))), row.source.sha256, 'Wrong saved source digest');
  const check = (ok, message) => { if (!ok) row.errors.push(message); };
  function attempt(stage, action) {
    try { return action(); }
    catch (error) { row.errors.push(stage + ' failed. ' + describe(error)); }
  }
  const sheetRevision = saved.controlSheet(target).sheetRevision;
  row.request = { shot, part, control, sheetRevision, size, limit };
  const options = { shot, part, size, ...focus };
  const [width, height] = size.split('x').map(Number);
  function framing(sdk, label) {
    const report = sdk.film(target).framing(options);
    check(equal([report.width, report.height, report.range, report.grid, report.stride],
      [width, height, [2, 10], width >= height ? [65, 37] : [37, 65], 1]) &&
      report.subject === focus.subject && report.part === part && report.margin === 0.12 && report.clearance === 0.05,
      label + ' wrong framing setup');
    return report;
  }
  row.originalFiles = { initial: hash(JSON.stringify(files)) };
  const preview = attempt('Orbit preview', () => saved.previewOrbit(target, structuredClone(row.request)));
  row.originalFiles.preview = hash(JSON.stringify(snapshot(root)));
  check(row.originalFiles.preview === row.originalFiles.initial, 'Preview changed the saved project');
  if (preview) {
    const { search, comparison, inspection, ...proposal } = preview;
    row.status = proposal.status;
    row.proposal = proposal;
    row.search = search;
    if (comparison) row.previewChangedPixels = comparison.changedPixels;
    if (proposal.status === 'declined') {
      check(Boolean(proposal.reason) && !['before', 'after', 'offset', 'apply', 'edits', 'inspection', 'comparison',
        'revision', 'expectedSha256'].some(field => field in preview), 'Refusal has no reason or exposes an edit');
    }
  }
  check(row.status === (spec.expect === 'recover' ? 'proposed' : 'declined'), 'Prediction missed');
  const original = attempt('Saved framing', () => framing(saved, 'Saved'));
  row.before = { source: info(source), framing: original };
  attempt('Search checks', () => checkTrials(row, spec, saved, root, original, check, attempt));
  // On a refusal the second project is an explicit unchanged control, never
  // an alternate angle. Check a proposal even when the prediction was wrong.
  const changed = row.status === 'proposed';
  let text = source;
  if (changed) {
    const { value } = preview;
    assert.ok(Number.isFinite(value) && value !== spec.start, 'Expected a different numeric angle');
    const edit = patch(spec, value);
    text = edit.source;
    const expected = saved.proposeControl(target, { sheetRevision, selection: [control, value] });
    check(Object.keys(expected).every(k => equal(expected[k], preview[k])) && preview.id === control &&
      preview.path === entry && preview.before === edit.before && preview.after === edit.after &&
      preview.offset === edit.offset && preview.expectedSha256 === hash(source), 'Wrong one-literal proposal');
  }
  const next = fixture(isolated, text);
  const revised = attempt('Isolated framing', () => framing(next, 'Isolated'));
  row.after = { mode: changed ? 'proposal' : 'unchanged', source: info(readFileSync(join(isolated, entry))), framing: revised };
  check(row.after.source.sha256 === hash(text), 'Isolated source digest mismatch');
  const values = sdk => sdk.controls(target).map(c => [c.id, c.value]);
  const expectedValues = values(saved).map(([id, value]) => [id, changed && id === control ? preview.value : value]);
  check(equal(values(next), expectedValues), 'Unrelated control changed');
  attempt('Timing', () => {
    row.before.ranges = shotRanges(prepared(root, spec, source));
    row.after.ranges = shotRanges(prepared(isolated, spec, text));
    check(equal(row.before.ranges, ranges) && equal(row.after.ranges, ranges), 'Shot ranges changed');
  });
  if (changed) {
    const chosen = row.search?.trials?.[row.search.winner];
    check(chosen?.start === preview.value && equal(chosen?.samples, revised?.samples), 'Winner framing differs on reopen');
    attempt('Saved sheet', () => checkSheet(row, 'before', preview.comparison.saved, saved, original, media, check));
    attempt('Proposed sheet', () => checkSheet(row, 'after', preview.inspection, next, revised, media, check));
  } else check(equal(original, revised), 'Unchanged framing did not reproduce');
  attempt('Export checks', () => checkOutputs(row, saved, next, media, check, attempt));
}

function provenance() {
  const dir = 'benchmarks/angle-recovery/';
  const frozen = readFileSync(join(repo, dir, 'INPUTS.sha256'), 'utf8').trim().split('\n');
  const input = Object.fromEntries(frozen.map(line => [line.slice(66), line.slice(0, 64)]));
  const files = new Set([...Object.keys(input), ...['PROTOCOL.md', 'INPUTS.sha256', 'cases.mjs', 'geometry.mjs', 'run.mjs']
    .map(name => dir + name)]);
  for (const file of readdirSync(join(repo, 'src')).sort()) if (file.includes('orbit') && file.endsWith('.mjs')) {
    files.add('src/' + file);
  }
  const current = Object.fromEntries([...files].map(file => [file, hash(readFileSync(join(repo, file)))]));
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
  return { revision, node: process.version, frozen: input, current };
}

if (process.argv.length !== 3) throw Error('Pass a new output directory outside the checkout.');
const out = join(realpathSync(dirname(resolve(process.argv[2]))), basename(resolve(process.argv[2])));
if (relative(repo, out).split(sep)[0] !== '..') throw Error('Use a directory outside the checkout.');
const describe = error => ((error.code ?? error.name) + ' ' + error.message).replaceAll(out, '<run>').replaceAll(repo, '<repo>');
const inputs = provenance();
mkdirSync(out, { mode: 0o700 });
for (const dir of ['media', 'projects']) mkdirSync(join(out, dir));
const results = [];
for (const spec of cases()) {
  const row = { ...spec, source: info(spec.source), status: 'error', errors: [] };
  try { measure(spec, row, out); }
  catch (error) { row.errors.push(describe(error)); }
  if (row.originalFiles) {
    try {
      row.originalFiles.final = hash(JSON.stringify(snapshot(join(out, 'projects', spec.id, 'saved'))));
      if (row.originalFiles.final !== row.originalFiles.initial) row.errors.push('Saved project changed during verification');
    } catch (error) { row.errors.push(describe(error)); }
  }
  row.passed = row.errors.length === 0;
  results.push(row);
  save(join(out, spec.id + '.json'), JSON.stringify(row) + '\n');
}
const summary = { total: results.length, passed: results.filter(r => r.passed).length,
  proposed: results.filter(r => r.status === 'proposed').length, declined: results.filter(r => r.status === 'declined').length,
  trials: results.reduce((n, r) => n + (r.search?.trials?.length ?? 0), 0),
  verified: results.reduce((n, r) => n + (r.scores?.filter(t => t.geometry).length ?? 0), 0) };
const report = { ...inputs, options: { ...focus, target, control, frames, offsets }, summary, cases: results };
save(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(summary));
if (summary.passed !== summary.total) process.exitCode = 1;
