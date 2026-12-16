// Source of truth for names, parameter order, types and literal defaults.
// The full prose search remains available to explain meaning and constraints.
import { readFileSync } from 'node:fs';
import { builtins, methods } from './builtins.mjs';
import { nearby } from './quick-fixes.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { recipeGuide } from './recipes.mjs';
import { proportions } from './brief.mjs';

const topics = {
  arrays: 'Mesh.row Mesh.radial Mesh.place Mesh.fitSize Mesh.fitWithin Mesh.namespaceParts Mesh.namedPart Mesh.paintPart merge',
  geometry: 'box roundedBox sphere cylinder cone torus wheel merge Mesh.at Mesh.place Mesh.fitSize Mesh.fitWithin Mesh.rotate Mesh.scale Mesh.namedPart revolve extrude loft',
  materials: 'Mesh.paint Mesh.material Mesh.brushed Mesh.clearcoat Mesh.glass Mesh.iridescence Mesh.withTexture Mesh.paintPart Mesh.withSurface Mesh.smooth',
  motion: 'point3 object3d group3d poseKey Node3D.motion Node3D.playing Node3D.shaping Clip.moveView viewKey Clip.withViews',
  camera: 'perspective orthographic Mesh.orbit viewKey Clip.withView Clip.moveView Clip.withViews Clip.onRail Clip.travelingWith Clip.aimedAt Clip.focusedOn Clip.withLens focusKey Clip.withFocus',
  lights: 'scene3d Scene3D.lit Scene3D.withShadows Scene3D.withGround Scene3D.withLamp Scene3D.withPanel Scene3D.withSpot Scene3D.graded',
  film: 'sceneShot Mesh.turntable Mesh.orbit showcase card compose dissolve Clip.trim Clip.fitDuration Clip.moveView Clip.shot Clip.retime Clip.withCaption Clip.withShutter Clip.overlay',
  audio: 'tone note rest tune musicLayer soundFile audioBus audioKey Clip.score Clip.scoreAt Clip.audioGain Clip.withAudioBus',
  games: 'cell tile tilemap entities collisionWorld boxCollider sphereBody walker hudText hudBar takeFile Take.window Clip.interpolated',
};
const units = { Time: 's', Length: 'm', Angle: 'deg', Pixels: 'px', Fps: 'fps' };
function parameter({ name, annotation, fallback }) {
  const prefix = name + ':' + annotation;
  if (!fallback) return prefix;
  // Nulls are host sentinels for omission. Riffglass has no null literal.
  if (fallback.value === null) return prefix + '?';
  return prefix + '=' + JSON.stringify(fallback.value) + (units[annotation] ?? '');
}

export function shortSignature(name, fn) {
  return name + '(' + fn.params.map(parameter).join(',') + ')->' + fn.result;
}

const functions = new Map(Object.entries(builtins));
for (const [type, group] of Object.entries(methods)) {
  for (const [name, fn] of Object.entries(group)) functions.set(type + '.' + name, fn);
}
const symbols = [...functions.keys()];
const tail = name => name.split('.').at(-1);
const lower = value => value.toLowerCase();

export function quickGuide() {
  return readFileSync(new URL('../docs/author.md', import.meta.url), 'utf8').trim();
}

export function compactReference(query = '', offset = 0) {
  if (typeof query !== 'string' || query.length > 200 || !Number.isInteger(offset) || offset < 0 || offset > 1000) {
    throw new Diagnostic('RG401', 'Use a reference query of up to 200 characters and an offset from 0 to 1000.');
  }
  const words = query.match(/[a-z_]\w*(?:\.[a-z_]\w*)?/gi) ?? [];
  if (!query.trim()) return { guide: quickGuide() };
  const key = query.trim().toLowerCase();
  const guide = recipeGuide(key);
  if (guide) return { guide };
  if (['argument', 'arguments', 'named arguments', 'parameters'].includes(key)) return { guide: [
    '// Declare parameters with name: Type. In calls use name = value and put any positional arguments first.',
    'fn plate(span: Length) -> Mesh {',
    '    let depth = 0.2m',
    '    return box(span, height = 0.1m, depth = depth)',
    '}',
    'const Panel = plate(span = 1.5m)',
    'export Panel to "panel.glb"',
    '// Use let for local values and const at module scope. Query a call name for parameter order, units and defaults.',
  ].join('\n') };
  if (key === 'brief') return { guide: [
    'Draft a whole entry module offline. MCP patch mode "brief" takes a short English parts list as text.',
    'A wide box base (#ab3467) and two pale spheres (#f5efda) above it. Overall height 75 cm.',
    'Name 1–24 pieces using box, cylinder, cone, sphere or torus. Give explicit counts and #RRGGBB colors. Optional overall height in m, cm or mm.',
    'Preview target Film with frame 0 or inspect Model with draft. For patch_apply keep the target, text and expectedSha256. Set previewFingerprint to the reviewed fingerprint.',
    'Limit 8192 UTF-8 bytes and 1024 tokens. For precise control or RG448, use "plan". Review assumptions with riffglass draft brief.txt --json.',
  ].join('\n') };
  if (key === 'video' || key === 'clips') return { guide: [
    '// The sequence takes Clips. Place a Mesh as a Node3D with a unique id.',
    'const panel = box(1.5m, 1m, 0.2m).paint("#ecbe79")',
    'const hub = point3(0m, 0m, 0m)',
    'const node = object3d("panel", panel, hub)',
    'const view = perspective(point3(0m, 0.8m, 3m), hub, 32deg)',
    'const set = scene3d([node], view)',
    'video Film { sequence [sceneShot(set, 2s), panel.turntable(2s)] }',
    'export Film to "film.mp4" at 24fps',
  ].join('\n') };
  if (key === 'layoutmodel') return { guide: [
    'Start with riffglass draft brief.txt --layout. Keep the numeric draft for offsets or repeated supports.',
    'Run riffglass layout parts.json | riffglass compose - or use MCP patch mode "layout" with JSON text for the entire entry.',
    '{"parts":[{"id":"foot","shape":"box","color":"#ecbe79","proportion":"narrow","count":2,"axis":"x","on":"deck","side":"below"},{"id":"deck","shape":"box","color":"#1366bb","proportion":"flat"}]}',
    'Give each part a unique lowercase id, shape (box, cylinder, cone, sphere, torus), #RRGGBB color and proportion.',
    'Choose a proportion from ' + proportions.join(', ') + '. Optional overall height in metres (0.001–100, default 1).',
    'Omit on and side for one root piece. Each other part needs on (a single support id, even one listed later) and side (above, below, left, right, front +Z, back).',
    'For a row give count and axis x, y or z along a box face. Omit axis for single pieces. Limit 24 pieces including copies and 32768 UTF-8 bytes.',
    'Inspect Model with draft and contacts true. To apply, keep target Model or Film, expectedSha256 and text. Use the reviewed fingerprint as previewFingerprint.',
  ].join('\n') };
  if (key === 'plan') return { guide: [
    'Convert JSON to editable .rg with riffglass compose or MCP patch mode "plan" (JSON text replaces a whole module).',
    '{"parts":[{"id":"cap","shape":"cylinder","size":[0.3,0.1],"at":[0,0,0],"color":"#bc7232"}]}',
    'Exports Model to model.glb and Film to film.mp4. Give 1–24 parts unique lowercase ids. Centers [x,y,z] in meters, Y up.',
    'Instead of at use "place":{"part":"previous_id","side":"above"} with an earlier part. Sides above, below, left, right, front (+Z), back, center. Optional gap in metres, align [x,y,z] from -1 to 1 (zero on gap axis), offset [x,y,z] metres.',
    'Repeat before placing with "row":{"count":2,"gap":0.2} centered along x or "radial":{"count":4,"radius":0.3} around y from +Z. Optional axis x, y or z. At most 24 parts after copying. Keys copy1/id, copy2/id, ...',
    'size: box [width,height,depth], roundedBox adds corner radius, cylinder/cone [radius,height], sphere [radius], torus [ringRadius,tubeRadius].',
    'For assembled props, query "recipes" and use recipe and args instead of shape, size and surface fields.',
    'Optional per part rotate [x,y,z] degrees, metallic and roughness 0–1. Optional top-level height (scale everything uniformly to metres), duration seconds (2), fps (24), yaw degrees (360), elevation (12), padding (0.1), aspect and background (#RRGGBB).',
    'For 1–8 named camera orbits instead of a turntable add "shots":[{"id":"wide"},{"id":"detail","part":"cap","start":-20,"yaw":40}]. Duration, yaw, elevation and padding now go inside shots. Total ≤60s. Use exact part keys. Omit part for the whole prop.',
  ].join('\n') };
  if (['placement', 'relative placement', 'layout', 'pair', 'supports'].includes(key)) return { guide: [
    '// Query layoutModel for JSON with named supports and proportions.',
    '// Y up, X right, front +Z. place() matches bounding boxes. Run riffglass inspect Model --contacts to check.',
    'const deck = box(1.2m, 0.12m, 0.5m).paint("#1366bb").namedPart("deck")',
    '// Repeat first. One row sits below the deck. The 0.7m gap runs along X between feet.',
    'const feet = box(0.1m, 0.42m, 0.4m).paint("#ecbe79").namedPart("foot")',
    '    .row(2, 0.7m).place(deck, "below")',
    '// For opposite faces, place each part separately. Give each its own color control.',
    'const leftColor: String = control("#f59472")',
    'const rightColor: String = control("#97d5bd")',
    'const badge = box(0.04m, 0.08m, 0.1m)',
    'const left = badge.paint(leftColor).namedPart("left").place(deck, "left")',
    'const right = badge.paint(rightColor).namedPart("right").place(deck, "right")',
    'const Model = merge([deck, feet, left, right])',
    'export Model to "model.glb"',
    'video Film { sequence [Model.turntable(2s)] }',
    'export Film to "film.mp4" at 24fps',
  ].join('\n') };
  const exact = words.flatMap(token => {
    // Exact case disambiguates Scene3D (receiver) from scene3d (constructor).
    const word = lower(token);
    const group = symbols.filter(name => lower(name).startsWith(word + '.'));
    if (Object.hasOwn(methods, token)) return group;
    const full = symbols.filter(name => lower(name) === word);
    if (full.length) return full;
    if (Object.hasOwn(topics, word)) return topics[word].split(' ');
    if (group.length) return group;
    return symbols.filter(name => lower(tail(name)) === word);
  });
  const matches = [...new Set(exact.length ? exact : symbols.filter(name =>
    words.some(word => lower(name).includes(lower(word)))))];
  if (!matches.length) {
    const suggestions = symbols.filter(name => words.some(word => nearby(lower(tail(name)), lower(tail(word))))).slice(0, 6);
    return { matches: 0, suggestions, topics: Object.keys(topics) };
  }
  const signatures = [];
  let bytes = 0;
  for (const name of matches.slice(offset, offset + 16)) {
    const line = shortSignature(name, functions.get(name));
    bytes += Buffer.byteLength(line);
    if (bytes > 2400 && signatures.length) break;
    signatures.push(line);
  }
  const next = offset + signatures.length;
  const effects = matches.slice(offset, next).flatMap(name => {
    const { effect } = functions.get(name);
    if (!effect) return [];
    const where = { clock: 'prohibited in deliverables', 'audio-levels': 'video', 'sound-input': 'sound' }[effect] ?? 'input';
    return [effect === 'clock' ? name + ' is ' + where : name + ' requires ' + where];
  });
  return { matches: matches.length, signatures, ...(effects.length && { effects }),
    ...(signatures.some(line => line.includes('?')) && { optional: 'Omit parameters marked ? to use the built-in default.' }),
    ...(next < matches.length && { nextOffset: next }) };
}

export function referenceText(result) {
  if (result.guide) return result.guide;
  if (!result.matches) return [
    'No matching signatures.',
    result.suggestions.length ? 'Try ' + result.suggestions.join(', ') + '.' : '',
    'Topics include ' + result.topics.join(', ') + '.',
  ].filter(Boolean).join('\n');
  return [...result.signatures, ...(result.effects ?? []), result.optional, result.nextOffset && 'Continue with --offset ' + result.nextOffset].filter(Boolean).join('\n');
}
