#!/usr/bin/env node
import { isUtf8 } from 'node:buffer';
import { realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Diagnostic } from '../src/diagnostic.mjs';
import { core, loadProject, parseJson, readProjectFile, version } from '../src/project.mjs';
import { build, capture, estimateRender, exportSubtitles, prepareRender, prepareTimeline, render, renderBrowser, replay } from '../src/jobs.mjs';
import { describeAsset } from '../src/artifacts.mjs';
import { creditReport, creditText } from '../src/credits.mjs';
import { warnings, warningText } from '../src/lint.mjs';
import { initializeProject, templateDirectory, templateNames } from '../src/templates.mjs';
import { bindJobProject } from '../src/mcp/job-plan.mjs';

const template = templateDirectory('rover-rally');
const help = `Riffglass ${version}

Usage: riffglass <command> [target] [options]

  draft <brief>          Print a model plan from a local .txt parts list or -
  layout <file>          Print a model plan from named parts in local JSON or -
  repaint <plan>         Print a recolored plan from local JSON and --input edit.txt (one may be -)
  propose <target>       Print a read-only control proposal from --input direction.txt, request.json or -
  preview-orbit <video>  Try start angles to reveal an exact part in a detail shot
                         Use --shot, --part, --control, --sheet-revision, --limit and --size
                         A proposal saves two PNG sheets in build/_inspection
  compose <plan>         Print editable model and turntable source from local JSON or -
  reference [query]      Show a complete scene or look up function signatures
  init [directory]       Create a project from a template
  check                 Compile the project
  check <target>         Compile and resolve inputs for one target
  fmt [file]             Format one source file or the project's local modules
  build [target]         Build assets and standalone web games
  play <game>            Build the game and print its standalone HTML path
  package <game>         Build a desktop game ZIP for this host
  capture <game>         Drive a scripted run and write a take and input replay
  pack-take <file.take>  Archive a stage recording with --out <file.rgta>
  unpack-take <file.rgta>  Restore the original bytes with --out <file.take>
  replay <game> <path>   Verify a saved input replay
  trace <game>           Play an --input script and print each tick's state changes, events and step time
  migrate               Upgrade the manifest, lock and source to this toolchain; preview with --dry-run
  migrate-save <game> <path>  Preview a portable save upgrade or write a new save with --out
  inspect <target>       Inspect model views or film frames. Add --input direction.txt or request.json for an unsaved change
  framing <video>        Find camera obstructions and measure subject visibility
  render <video>         Render PNG frames, a WAV master and an MP4
  verify-film <manifest> Check the files, picture timestamps and decoded AAC of an MP4 delivery
  render-batch <spec>    Deliver variants from local JSON (use - for stdin)
  ingest <file>          Materialize project-relative H.264 MP4, WAV, PNG or JPEG
  ingest-sequence <pattern>  Materialize a consecutive range of PNG or JPEG frames
  ingest-font <file>    Validate and pin a local TrueType or OpenType font
  ingest-subtitles <file>  Validate and pin a project WebVTT or SRT track
  export-subtitles <video>  Export WebVTT and SRT without rendering pictures
  bundle                Bundle a reusable package from riffglass.package.json
  deps                  Verify and install manifest dependencies from local archives
  credits               List the outside files and packages the project uses with their licenses; --check fails on a file with no credit
  demo                  Build, capture and render the bundled Rover Rally sample
  mcp                   Serve MCP for a local project over stdio or Streamable HTTP
  lsp                   Serve the source editor protocol for a local project over stdio
  studio                Open the local authoring workspace in a browser
  doctor                Check what this machine can do; --out writes a report to attach to a bug

Options:
  --project <directory>  Use this project (working directory by default)
  --template <name>      Select ${templateNames.join(', ')} for init
  --json                 Print machine-readable results or diagnostics
  --dry-run              Print what migrate would change, as a diff, without writing
  --check                Check formatting, render settings, framing or credits without writes
  --out <path>           Capture alias, new .take, .rgta or .rgsave, build/_inspection/name.png or doctor report
  --ticks <number>       Limit a scripted capture
  --compact              Store a 3D game's take with shared poses and lossless asset compression
  --editable             Build model GLBs with one mesh node per named part
  --input <path>         Local .txt or - for propose, inspect or repaint, .json for sheet requests, capture or trace (optional for a rally game)
  --first <number>       Set the first image number for ingest-sequence (default 0)
  --count <number>       Number of images to import or automatic inspection tiles (2–8)
  --frames <indices>     Inspect these absolute film frames in order, such as 0,12,24
  --event-fraction <key> Use this inspection event field as time within a tick, from 0 to 1
  --views <angles>       Inspect these mesh views, such as front,quarter,right,back
  --contacts             Measure gaps and intersections between mesh parts
  --pair <partA,partB>   Measure two mesh parts by exact key or piece number
  --rate <fps>           Set the exact sequence rate, such as 24 or 30000/1001
  --frame <index>        Sample one zero-based video frame
  --range <start:end>    Sample a half-open frame range as PNG; for trace, print ticks start to end, counted from 1
  --shot <name>          Inspect one named shot or deliver its own MP4 and WAV
  --portrait             Use the portrait preset and output suffix
  --size <WxH>           Override the even-numbered output dimensions
  --preset <name>        Select proxy, 1080p, or 4k dimensions
  --spatial <1|2>        Use a supersampling grid per axis
  --temporal <1–32>      Take multiple shutter samples per frame
  --budget <limits>      Cap delivery work, e.g. frames=24,samplePixels=3200000
  --shutter <degrees>    Set the fallback exposure angle, 1–360 (default 180 with temporal sampling)
  --subject <id>         Check this object in framing or film inspection
  --part <key>           Check visibility of a named mesh part or part of a film --subject
  --margin <fraction>    Check the entire subject against the frame edges (0 to less than 0.5)
  --clearance <metres>   Flag geometry closer than this camera depth (default 0.25)
  --stride <frames>      Sample every Nth frame in framing (default 1)
  --compare              Check decoded frames in verify-film or pair saved and draft sheets in inspect --input
  --png-only             Save PNGs and WAV without encoding MP4
  --glb                  Export an editable 3D frame, range or shot to binary glTF
  --glb-instances        Group repeated opaque meshes in a single --glb --frame export
  --glb-loop             Close an animated GLB on its first pose for repeat playback
  --glb-subdivisions <1–8>  Split each interval between animated GLB poses (default 1)
  --exr                  Write scene-linear, full-float OpenEXR frames from traced 3D shots
  --passes               Include Z, normals, albedo and six Cryptomatte IDs with --exr
  --audio-only           Write the 48 kHz stereo WAV master or a frame-bounded WAV range
  --stems                Include one sample-aligned WAV for each audio bus
  --loudness <LUFS>      Bring the film's sound to a programme loudness, -40 to -5 (for example -14)
  --profile <profile>    Package a release (default) or debug desktop game
  --runtime <zip>        Use a local copy of the pinned Electron desktop runtime
  --offline              Package with a verified runtime already on disk
  --renderer <profile>   Select software (default), webgl or webgpu for video
  --chrome <path>        Use this Chrome executable for browser delivery
  --allow-write          Enable checked source writes through MCP or Studio
  --authoring            Focus MCP tools on editing, previews, builds and film verification
  --layout               Return named proportions from draft when the plan fits the layout format
  --sheet <kind>         Print parts, spatial, controls or placements as JSON with check <target>
                         Preview placements with inspect <mesh> --input request.json
  --preserve <export>    Show locked fields on a parts or spatial sheet. Repeat for up to 32 exports
  --control <id>         Exact orbit start control ID from check <video> --sheet controls
  --sheet-revision <hex> Use that sheet's SHA-256 revision with preview-orbit
  --limit <degrees>      Orbit offset bound (integer 0–180). Try bearings at 30° steps
                         Match the shot aspect with --size and even 64–320 pixel dimensions
  --orbit-preview        Enable the MCP orbit preview tool and control sheets
  --control-sheet        Enable compact control sheets and typed requests for MCP previews
  --allow-jobs           Enable local build, capture and render jobs through MCP or Studio
  --allow-gpu            Enable WebGL and WebGPU jobs with --allow-jobs
  --offset <number>      Continue a reference query at a result index
  --transport <type>     Use stdio (default) or http for MCP
  --port <number>        Bind Studio or HTTP MCP to this loopback port (random by default)
  --version              Print the toolchain version
  --help                 Show this guide

Compiled examples and language reference: https://github.com/vaishakh3/riffglass
`;

const sources = new Map();
let structured = process.argv.includes('--json');
function report(value, note) {
  console.log(structured ? JSON.stringify(value) : note);
}
function closeOnSignal(close) {
  const stop = () => { void close(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

async function standardInput(limit, code = 'RG436', subject = 'A batch spec') {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > limit) throw new Diagnostic(code, `${subject} can use up to ${limit} bytes.`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function readModelBrief(path, project) {
  const limit = 8192;
  if (path !== '-' && !path.endsWith('.txt')) throw new Diagnostic('RG448', 'Use a local .txt brief or - for standard input.');
  const bytes = path === '-' ? await standardInput(limit, 'RG448', 'A model brief') :
    readProjectFile(realpathSync(project ?? '.'), path, limit);
  if (!isUtf8(bytes)) throw new Diagnostic('RG448', 'Use valid UTF-8 for a model brief.');
  return bytes.toString('utf8');
}

function isPlacement(request) {
  return typeof request === 'object' && request !== null && (Object.hasOwn(request, 'child') || Object.hasOwn(request, 'move'));
}

async function readControlRequest(path, root) {
  if (path.endsWith('.json')) {
    const request = await readModelJson(path, root, 'control request');
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      throw new Diagnostic('RG429', 'Give a sheet request as a JSON object.');
    }
    return request;
  }
  const limit = 2048; // Up to four UTF-8 bytes per character. The SDK checks the 512-character limit.
  if (path !== '-' && !path.endsWith('.txt')) throw new Diagnostic('RG429', 'Use a local .txt or .json request, or - for a text request.');
  const bytes = path === '-' ? await standardInput(limit, 'RG429', 'A control request') : readProjectFile(root, path, limit);
  if (!isUtf8(bytes)) throw new Diagnostic('RG429', 'Use valid UTF-8 for a control request.');
  return bytes.toString('utf8');
}

async function readModelJson(path, project, kind = 'plan') {
  const limit = 32 * 1024;
  if (path !== '-' && !path.endsWith('.json')) throw new Diagnostic('RG446', `Use a local .json ${kind} or - for standard input.`);
  const bytes = path === '-' ? await standardInput(limit, 'RG446', `A model ${kind}`) :
    readProjectFile(realpathSync(project ?? '.'), path, limit);
  if (!isUtf8(bytes)) throw new Diagnostic('RG403', `Use valid UTF-8 for a JSON ${kind}.`);
  return parseJson(bytes, path);
}

try {
  // A loudness is a negative number, which the option parser would take for another option.
  const words = process.argv.slice(2);
  const level = words.indexOf('--loudness');
  if (level >= 0 && /^-\d/.test(words[level + 1] ?? '')) words.splice(level, 2, `--loudness=${words[level + 1]}`);
  const { values, positionals, tokens } = parseArgs({
    args: words, tokens: true,
    allowPositionals: true,
    options: {
      project: { type: 'string', short: 'p' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' }, out: { type: 'string' }, ticks: { type: 'string' }, compact: { type: 'boolean' },
      frame: { type: 'string' }, range: { type: 'string' }, shot: { type: 'string' }, portrait: { type: 'boolean' },
      size: { type: 'string' }, preset: { type: 'string' }, spatial: { type: 'string' }, temporal: { type: 'string' }, shutter: { type: 'string' },
      glb: { type: 'boolean' }, 'glb-instances': { type: 'boolean' }, 'glb-loop': { type: 'boolean' }, 'glb-subdivisions': { type: 'string' },
      exr: { type: 'boolean' }, passes: { type: 'boolean' }, editable: { type: 'boolean' },
      'png-only': { type: 'boolean' }, renderer: { type: 'string' }, chrome: { type: 'string' },
      'audio-only': { type: 'boolean' }, stems: { type: 'boolean' }, loudness: { type: 'string' },
      profile: { type: 'string' }, runtime: { type: 'string' }, offline: { type: 'boolean' },
      contacts: { type: 'boolean' }, pair: { type: 'string' },
      frames: { type: 'string' }, views: { type: 'string' }, 'event-fraction': { type: 'string' }, first: { type: 'string' }, count: { type: 'string' }, rate: { type: 'string' },
      authoring: { type: 'boolean' }, 'control-sheet': { type: 'boolean' }, 'allow-write': { type: 'boolean' }, 'allow-jobs': { type: 'boolean' }, 'allow-gpu': { type: 'boolean' },
      control: { type: 'string' }, 'sheet-revision': { type: 'string' }, limit: { type: 'string' }, 'orbit-preview': { type: 'boolean' },
      template: { type: 'string' }, sheet: { type: 'string' }, preserve: { type: 'string', multiple: true }, layout: { type: 'boolean' }, offset: { type: 'string' }, 'dry-run': { type: 'boolean' },
      subject: { type: 'string' }, part: { type: 'string' }, margin: { type: 'string' }, clearance: { type: 'string' }, stride: { type: 'string' },
      check: { type: 'boolean' }, compare: { type: 'boolean' }, budget: { type: 'string', multiple: true },
      input: { type: 'string' },
      port: { type: 'string' },
      transport: { type: 'string' },
    },
  });
  structured = values.json;
  const [command, name, path] = positionals;
  const arity = { draft: [1, 1], layout: [1, 1], repaint: [1, 1], propose: [1, 1], 'preview-orbit': [1, 1], compose: [1, 1], reference: [0, 1], init: [0, 1], check: [0, 1], fmt: [0, 1], build: [0, 1], play: [1, 1], package: [1, 1], capture: [1, 1], 'pack-take': [1, 1], 'unpack-take': [1, 1], replay: [2, 2], trace: [1, 1], migrate: [0, 0], 'migrate-save': [2, 2], render: [1, 1], inspect: [1, 1], framing: [1, 1], 'render-batch': [1, 1], 'verify-film': [1, 1], ingest: [1, 1], 'ingest-sequence': [1, 1], 'ingest-font': [1, 1], 'ingest-subtitles': [1, 1], 'export-subtitles': [1, 1], bundle: [0, 0], deps: [0, 0], credits: [0, 0], demo: [0, 0], mcp: [0, 0], lsp: [0, 0], studio: [0, 0], doctor: [0, 0] };
  const settings = {
    glb: values.glb, exr: values.exr, passes: values.passes, frame: values.frame, range: values.range, shot: values.shot, portrait: values.portrait, size: values.size, pngOnly: values['png-only'],
    chrome: values.chrome, audioOnly: values['audio-only'], stems: values.stems, renderer: values.renderer, preset: values.preset,
  };
  if (values.version) console.log(version);
  else if (values.help || !command) console.log(help);
  else if (!Object.hasOwn(arity, command)) throw new Diagnostic('RG000', `Unknown command ${command}. Run riffglass --help.`);
  else {
    const [min, max] = arity[command];
    const localHost = ['mcp', 'studio'].includes(command);
    const mcpHttp = command === 'mcp' && values.transport === 'http';
    if (positionals.length - 1 < min || positionals.length - 1 > max) throw new Diagnostic('RG000', `Wrong number of arguments for ${command}. Run riffglass --help.`);
    if (values.offset !== undefined && (command !== 'reference' || !name?.trim() || !/^\d{1,4}$/.test(values.offset) || Number(values.offset) > 1000)) {
      throw new Diagnostic('RG000', '--offset takes a result index from 0 to 1000 after a reference query.');
    }
    if (values.compact && command !== 'capture') throw new Diagnostic('RG000', '--compact is only available for capture.');
    if (values.editable && command !== 'build') throw new Diagnostic('RG000', '--editable is only available for build.');
    for (const option of ['out', 'ticks', 'input', 'budget', 'frame', 'range', 'shot', 'portrait', 'size', 'preset', 'spatial', 'temporal', 'shutter', 'glb', 'glb-instances', 'glb-loop', 'glb-subdivisions', 'exr', 'passes', 'png-only', 'audio-only', 'stems', 'loudness', 'renderer', 'chrome']) {
      if (values[option] === undefined) continue;
      const supported = ['out', 'ticks', 'input'].includes(option) ? command === 'capture' || (['migrate-save', 'doctor', 'inspect', 'pack-take', 'unpack-take'].includes(command) && option === 'out') || (['trace', 'repaint', 'propose', 'inspect'].includes(command) && option === 'input') :
        command === 'render' || (['inspect', 'preview-orbit'].includes(command) && ['shot', 'size'].includes(option)) || (command === 'framing' && ['frame', 'range', 'shot', 'portrait', 'size', 'preset'].includes(option)) ||
        (command === 'trace' && option === 'range') || (command === 'render-batch' && ['renderer', 'chrome'].includes(option)) ||
        (command === 'demo' && ['size', 'png-only'].includes(option)) || ((localHost || command === 'doctor') && option === 'chrome');
      if (!supported) throw new Diagnostic('RG000', `--${option} is unavailable for ${command}.`);
    }
    if (values.authoring && command !== 'mcp') throw new Diagnostic('RG000', '--authoring is only available for mcp.');
    if (values.layout && (command !== 'draft' || tokens.filter(t => t.kind === 'option' && t.name === 'layout').length !== 1)) {
      throw new Diagnostic('RG000', 'Use --layout once with draft <brief>.');
    }
    if (values.sheet !== undefined && (command !== 'check' || !name || !['parts', 'spatial', 'controls', 'placements'].includes(values.sheet) ||
        values['dry-run'] || tokens.filter(t => t.kind === 'option' && t.name === 'sheet').length !== 1)) {
      throw new Diagnostic('RG000', 'Use check <target> with one --sheet parts, --sheet spatial, --sheet controls or --sheet placements.');
    }
    if (values.preserve && !['parts', 'spatial'].includes(values.sheet)) {
      throw new Diagnostic('RG000', 'Use --preserve with check <target> --sheet parts or --sheet spatial.');
    }
    if (values['control-sheet'] && (command !== 'mcp' || tokens.filter(t => t.kind === 'option' && t.name === 'control-sheet').length !== 1)) {
      throw new Diagnostic('RG000', 'Use --control-sheet once with mcp.');
    }
    if (values['orbit-preview'] && (command !== 'mcp' || tokens.filter(t => t.kind === 'option' && t.name === 'orbit-preview').length !== 1)) {
      throw new Diagnostic('RG000', 'Use --orbit-preview once with mcp.');
    }
    for (const option of ['control', 'sheet-revision', 'limit']) {
      if (command !== 'preview-orbit' && values[option] !== undefined) {
        throw new Diagnostic('RG000', '--' + option + ' is only available for preview-orbit.');
      }
    }
    for (const option of ['allow-write', 'allow-jobs', 'allow-gpu']) {
      if (!localHost && values[option] !== undefined) throw new Diagnostic('RG000', `--${option} is only available for mcp and studio.`);
    }
    if (values.transport !== undefined && (command !== 'mcp' || !['stdio', 'http'].includes(values.transport))) {
      throw new Diagnostic('RG000', '--transport is available for mcp and accepts stdio or http.');
    }
    if (values.port !== undefined && ((!mcpHttp && command !== 'studio') || !/^\d{1,5}$/.test(values.port) || Number(values.port) > 65_535)) {
      throw new Diagnostic('RG000', '--port is available for studio and mcp --transport http and accepts 0–65535.');
    }
    if (command !== 'init' && values.template !== undefined) throw new Diagnostic('RG000', '--template is only available for init.');
    if ((values.contacts || values.pair !== undefined) && command !== 'inspect') {
      throw new Diagnostic('RG000', '--contacts and --pair are only available for inspect.');
    }
    if (values.contacts && values.pair !== undefined) throw new Diagnostic('RG000', 'Choose --contacts or --pair.');
    if ((values.frames !== undefined || values.views !== undefined || values['event-fraction'] !== undefined) && command !== 'inspect') {
      throw new Diagnostic('RG000', '--frames, --views and --event-fraction are only available for inspect.');
    }
    for (const option of ['subject', 'part', 'clearance', 'stride', 'margin']) {
      if (command === 'framing' || values[option] === undefined) continue;
      if (command === 'preview-orbit' && option === 'part') continue;
      const shared = ['subject', 'part', 'margin'].includes(option);
      if (command !== 'inspect' || !shared) throw new Diagnostic('RG000', `--${option} is only available for framing${shared ? ' and inspect' : ''}.`);
    }
    if (!['fmt', 'render', 'render-batch', 'framing', 'credits'].includes(command) && values.check !== undefined) {
      throw new Diagnostic('RG000', '--check is only available for fmt, render, render-batch, framing and credits.');
    }
    for (const option of ['profile', 'runtime', 'offline']) {
      if (command !== 'package' && values[option] !== undefined) throw new Diagnostic('RG000', `--${option} is only available for package.`);
    }
    for (const option of ['first', 'count', 'rate']) {
      if (command === 'inspect' && option === 'count') continue;
      if (command !== 'ingest-sequence' && values[option] !== undefined) throw new Diagnostic('RG000', `--${option} is only available for ingest-sequence.`);
    }
    if (command === 'ingest-sequence' && (!/^\d{1,5}$/.test(values.count ?? '') || !values.rate ||
        values.first !== undefined && !/^\d{1,9}$/.test(values.first))) {
      throw new Diagnostic('RG000', 'Use ingest-sequence <pattern> --count <frames> --rate <fps> and an optional --first <number>.');
    }
    if (values.profile !== undefined && !['debug', 'release'].includes(values.profile)) {
      throw new Diagnostic('RG000', 'Choose --profile debug or --profile release.');
    }
    if (values.frame !== undefined && values.range !== undefined) throw new Diagnostic('RG000', 'Choose either --frame or --range.');
    for (const option of ['spatial', 'temporal', 'shutter']) {
      if (values[option] === undefined) continue;
      if (!/^\d{1,3}$/.test(values[option])) throw new Diagnostic('RG000', `--${option} takes an integer.`);
      settings[option] = Number(values[option]);
    }
    if (values['glb-instances']) {
      if (tokens.filter(t => t.kind === 'option' && t.name === 'glb-instances').length !== 1) {
        throw new Diagnostic('RG000', 'Give --glb-instances once.');
      }
      settings.glbInstances = true;
    }
    if (values['glb-loop']) {
      if (tokens.filter(t => t.kind === 'option' && t.name === 'glb-loop').length !== 1) {
        throw new Diagnostic('RG000', 'Give --glb-loop once.');
      }
      settings.glbLoop = true;
    }
    if (values['glb-subdivisions'] !== undefined) {
      if (!/^[1-8]$/.test(values['glb-subdivisions']) ||
          tokens.filter(t => t.kind === 'option' && t.name === 'glb-subdivisions').length !== 1) {
        throw new Diagnostic('RG000', 'Give --glb-subdivisions once with an integer from 1 to 8.');
      }
      settings.glbSubdivisions = Number(values['glb-subdivisions']);
    }
    if (values.budget !== undefined) {
      const raw = values.budget.join(',');
      const entries = raw.split(',');
      if (raw.length > 512 || entries.some(entry => !/^[a-zA-Z]+=\d+$/.test(entry))) {
        throw new Diagnostic('RG000', 'Use --budget with integer limits such as frames=24,samplePixels=3200000.');
      }
      settings.budget = {};
      for (const entry of entries) {
        const [name, value] = entry.split('=');
        if (Object.hasOwn(settings.budget, name)) throw new Diagnostic('RG000', 'Give each render budget limit once.');
        settings.budget[name] = Number(value);
      }
    }
    if (values.loudness !== undefined) {
      if (!/^-\d{1,2}(\.\d)?$/.test(values.loudness) || Number(values.loudness) < -40 || Number(values.loudness) > -5) {
        throw new Diagnostic('RG000', '--loudness takes a level from -40 to -5 LUFS, such as -14 or -23.');
      }
      settings.loudness = Number(values.loudness);
    }
    if (values['audio-only'] && (values.portrait || values['png-only'] ||
        ['size', 'preset', 'spatial', 'temporal', 'shutter', 'renderer', 'chrome'].some(option => values[option] !== undefined))) {
      throw new Diagnostic('RG000', 'Use --audio-only without picture sizing, renderer, or PNG options.');
    }
    if (values.renderer !== undefined && !['software', 'webgl', 'webgpu'].includes(values.renderer)) {
      throw new Diagnostic('RG000', 'Choose --renderer software, --renderer webgl or --renderer webgpu.');
    }
    if (values.chrome !== undefined && !localHost && command !== 'doctor' && !['webgl', 'webgpu'].includes(values.renderer)) {
      throw new Diagnostic('RG000', 'Use --chrome with --renderer webgl or --renderer webgpu.');
    }
    const draftInspection = command === 'inspect' && values.input !== undefined;
    if (draftInspection && (!values.input || tokens.filter(t => t.kind === 'option' && t.name === 'input').length !== 1)) {
      throw new Diagnostic('RG000', 'Give one --input direction.txt, request.json or - for a draft inspection.');
    }
    if (values.compare && command !== 'verify-film' && !draftInspection) {
      throw new Diagnostic('RG000', 'Use --compare with verify-film or inspect --input.');
    }
    if (command === 'draft' && values.layout) {
      const { draftLayout } = await import('../src/model-plan.mjs');
      const layout = draftLayout(await readModelBrief(name, values.project));
      report({ layout }, JSON.stringify(layout, null, 2));
    } else if (command === 'draft') {
      const { draftModel } = await import('../src/brief.mjs');
      const draft = draftModel(await readModelBrief(name, values.project));
      report(draft, JSON.stringify(draft.plan, null, 2));
    } else if (command === 'layout') {
      const { layoutModel } = await import('../src/model-plan.mjs');
      const plan = layoutModel(await readModelJson(name, values.project, 'layout'));
      report({ plan }, JSON.stringify(plan, null, 2));
    } else if (command === 'repaint') {
      if (!values.input || tokens.filter(t => t.kind === 'option' && t.name === 'input').length !== 1) {
        throw new Diagnostic('RG000', 'Give one --input edit.txt or --input - for repaint.');
      }
      if (name === '-' && values.input === '-') throw new Diagnostic('RG000', 'Only one of the plan and --input can use standard input.');
      const { repaintModel } = await import('../src/repaint.mjs');
      // Fail a bad local path before waiting on the other input from a pipe.
      const request = name === '-' ? await readModelBrief(values.input, values.project) : undefined;
      const plan = await readModelJson(name, values.project);
      const edit = repaintModel(plan, request ?? await readModelBrief(values.input, values.project));
      report(edit, JSON.stringify(edit.plan, null, 2));
    } else if (command === 'preview-orbit') {
      const fields = ['shot', 'part', 'control', 'sheet-revision', 'size', 'limit'];
      if (values['dry-run'] || fields.some(key => tokens.filter(t => t.kind === 'option' && t.name === key).length !== 1)) {
        throw new Diagnostic('RG000', 'Give one --shot, --part, --control, --sheet-revision, --size and --limit. Omit --dry-run.');
      }
      const { shot, part, control, size, limit } = values;
      const { orbitInput } = await import('../src/workspace-input.mjs');
      const input = orbitInput.safeParse({ target: name, shot, part, control, size,
        sheetRevision: values['sheet-revision'], limit: /^\d{1,3}$/.test(limit) ? Number(limit) : NaN });
      if (!input.success) throw new Diagnostic('RG000',
        'Choose an exact shot, part and control, a SHA-256 sheet revision, an integer limit of 0–180 degrees and even WIDTHxHEIGHT from 64 to 320.');
      const { orbitCommand } = await import('../src/orbit-report.mjs');
      const { data, text } = orbitCommand(values.project ?? '.', input.data, sources);
      report(data, text);
    } else if (command === 'propose') {
      if (!values.input || tokens.filter(t => t.kind === 'option' && t.name === 'input').length !== 1) {
        throw new Diagnostic('RG000', 'Give one --input direction.txt, request.json or - for propose.');
      }
      if (values['dry-run']) throw new Diagnostic('RG000', 'Proposals are read-only. Omit --dry-run.');
      const { openProject } = await import('../src/api.mjs');
      const project = openProject(values.project ?? '.');
      const request = await readControlRequest(values.input, project.root);
      if (isPlacement(request)) throw new Diagnostic('RG429', 'Use inspect <mesh> --input request.json to audit a placement.');
      const proposal = project.proposeControl(name, request);
      report(proposal, JSON.stringify(proposal, null, 2));
    } else if (command === 'compose') {
      const { composeModel } = await import('../src/model-plan.mjs');
      const source = composeModel(await readModelJson(name, values.project));
      if (structured) report({ source });
      else process.stdout.write(source);
    } else if (command === 'reference') {
      const { compactReference, referenceText } = await import('../src/reference.mjs');
      const result = compactReference(name, Number(values.offset ?? 0));
      report(result, referenceText(result));
    } else if (command === 'pack-take' || command === 'unpack-take') {
      const { storeTakeFile } = await import('../src/take-storage.mjs');
      const result = storeTakeFile(realpathSync(values.project ?? '.'), name, values.out, command === 'pack-take');
      report(result, `${result.output}  ${result.inputBytes} → ${result.bytes} bytes  sha256 ${result.sha256}`);
    } else if (command === 'verify-film') {
      const { verifyFilm, verificationText } = await import('../src/verify-film.mjs');
      const result = await verifyFilm(values.project ?? '.', name, { compare: values.compare });
      report(result, verificationText(result));
    } else if (command === 'doctor') {
      const { doctor, doctorText } = await import('../src/doctor.mjs');
      const found = await doctor(values.project ?? '.', { chrome: values.chrome });
      if (values.out) writeFileSync(resolve(values.out), `${JSON.stringify(found, null, 2)}\n`);
      report(found, doctorText(found) + (values.out ? `\n\nReport written to ${values.out}. It holds no source and no environment variables.` : ''));
      if (!found.ok) process.exitCode = 1;
    } else if (command === 'init') {
      const created = initializeProject(name ?? values.project ?? '.', values.template);
      report(created, `Created ${created.template} project in ${created.output}`);
    } else if (command === 'fmt') {
      const { formatProject } = await import('../src/project-format.mjs');
      const result = formatProject(values.project ?? '.', name, values.check, sources);
      const action = values.check ? 'Needs formatting' : 'Formatted';
      report(result, result.changed.length ? result.changed.map(file => `${action} ${file}`).join('\n') : 'Source formatting is up to date.');
      if (values.check && result.changed.length) process.exitCode = 1;
    } else if (localHost) {
      if (values['allow-gpu'] && !values['allow-jobs']) throw new Diagnostic('RG000', 'GPU jobs require --allow-jobs.');
      if (values.chrome && !values['allow-gpu']) throw new Diagnostic('RG000', '--chrome requires --allow-gpu for mcp and studio.');
      const permissions = {
        authoring: values.authoring, controlSheet: values['control-sheet'], orbitPreview: values['orbit-preview'],
        allowJobs: values['allow-jobs'], allowWrite: values['allow-write'], allowGPU: values['allow-gpu'], chrome: values.chrome,
      };
      if (mcpHttp) {
        const { serveAgentHttp } = await import('../src/mcp/http.mjs');
        const { close, ...endpoint } = await serveAgentHttp(values.project ?? '.', {
          ...permissions, port: Number(values.port ?? 0), token: process.env.RIFFGLASS_MCP_TOKEN,
        });
        const credential = endpoint.headers ? `Authorization: ${endpoint.headers.Authorization}` : `Bearer token from ${endpoint.tokenEnv}`;
        report(endpoint, `Riffglass MCP → ${endpoint.url}\n${credential}`);
        closeOnSignal(close);
      } else if (command === 'mcp') {
        const { serveAgent } = await import('../src/mcp/server.mjs');
        serveAgent(values.project ?? '.', permissions);
      } else {
        const { serveStudio } = await import('../src/studio/server.mjs');
        const studio = await serveStudio(values.project ?? '.', { ...permissions, port: Number(values.port ?? 0) });
        report({ url: studio.url }, `Riffglass Studio → ${studio.url}`);
        closeOnSignal(studio.close);
      }
    } else if (command === 'lsp') {
      const { serveLanguage } = await import('../src/lsp/server.mjs');
      serveLanguage(values.project ?? '.');
    } else if (command === 'ingest' || command === 'ingest-sequence') {
      const { ingest, ingestSequence } = await import('../src/ingest.mjs');
      const root = values.project ?? '.';
      const materialized = command === 'ingest' ? ingest(root, name) :
        ingestSequence(root, name, { first: Number(values.first ?? 0), count: Number(values.count), rate: values.rate });
      report(materialized, `input source: Media = mediaFile("${materialized.output}")`);
    } else if (command === 'ingest-font') {
      const { ingestFont } = await import('../src/font-import.mjs');
      const font = ingestFont(values.project ?? '.', name);
      report(font, `input face: Font = fontFile("${font.output}")`);
    } else if (command === 'ingest-subtitles') {
      const { ingestSubtitles } = await import('../src/subtitle-import.mjs');
      const track = ingestSubtitles(values.project ?? '.', name);
      report(track, `input track: SubtitleTrack = subtitleFile("${track.output}")`);
    } else if (command === 'bundle') {
      const { bundle } = await import('../src/packages.mjs');
      const packed = bundle(values.project ?? '.');
      report(packed, `Bundled ${packed.name}@${packed.version} → ${packed.output}`);
    } else if (command === 'migrate') {
      const { migrateProject } = await import('../src/migrate.mjs');
      const result = migrateProject(values.project ?? '.', { dryRun: Boolean(values['dry-run']) });
      const notes = result.findings.map(({ file, line, column, message }) => `${file}:${line}:${column} ${message}`);
      report(result, result.compatible
        ? `The project is current for language ${result.language} and toolchain ${result.toolchain}.`
        : [...notes, ...result.changes.map(change => change.diff), result.dryRun
          ? `${result.changes.length} file(s) would change. Run riffglass migrate to apply.`
          : `Migrated ${result.changes.length} file(s). Run riffglass check.`].join('\n'));
      if (result.dryRun && !result.compatible) process.exitCode = 1;
    } else if (command === 'deps') {
      const { installPackages } = await import('../src/packages.mjs');
      const resolved = installPackages(values.project ?? '.');
      report(resolved, `Installed ${resolved.dependencies.length} package(s) and wrote ${resolved.output}`);
    } else if (command === 'render-batch') {
      const { batchSpecLimit, preflightBatch, renderBatch } = await import('../src/batch.mjs');
      const spec = name === '-' ? await standardInput(batchSpecLimit) : name;
      const options = { renderer: values.renderer, chrome: values.chrome };
      const result = values.check ? preflightBatch(values.project ?? '.', spec, options) :
        await renderBatch(values.project ?? '.', spec, options);
      const summary = result.variants.flatMap(variant => [
        `${variant.id} · ${variant.status}${variant.delivery ? ' → ' + variant.delivery.output : ''}`,
        ...variant.diagnostics.flatMap(({ code, message, notes }) => [`  ${code}: ${message}`, ...notes.map(note => '    ' + note)]),
      ]);
      if (result.report) summary.push(`Report → ${result.report}`);
      report(result, summary.join('\n'));
      if (!['ready', 'succeeded'].includes(result.status)) process.exitCode = 1;
    } else {
      const directory = values.project ?? (command === 'demo' ? fileURLToPath(template) : '.');
      const { project, previewControl, previewPlacement } = draftInspection
        ? (await import('../src/control-preview.mjs')).openForPreview(directory, sources)
        : { project: bindJobProject(loadProject(directory, sources)) };
      const buildables = [...project.program.exports.values()].filter(item => item.type !== 'Video');
      switch (command) {
        case 'credits': {
          const found = creditReport(project);
          report(found, creditText(found));
          if (values.check && (found.uncredited.length || found.unused.length)) process.exitCode = 1;
          break;
        }
        case 'check': {
          if (values.sheet) {
            const { controlSheet, partSheet } = await import('../src/project-controls.mjs');
            const sheet = values.sheet === 'placements'
              ? (await import('../src/part-placement.mjs')).placementSheet(project, sources, name)
              : values.sheet === 'controls' ? controlSheet(project, sources, name)
              : partSheet(project, sources, name, Infinity, {
                spatial: values.sheet === 'spatial', ...(values.preserve && { preserveTargets: values.preserve }),
              });
            report(sheet, JSON.stringify(sheet, null, 2));
            break;
          }
          const item = name && project.target(name);
          const plan = item && project.plan(item);
          let shots;
          if (item && item.type === 'Video') {
            // Resolve event windows and reject empty cuts before starting a render.
            shots = core.timeline(plan.value).shots.map(({ name, start, end }) => ({ name, start: core.show(start), end: core.show(end) }));
          }
          const exports = name ? [name] : [...project.program.exports.keys()];
          const unused = warnings(project.root);
          report({ exports, ...(unused.length ? { warnings: unused } : {}), ...(plan ? { inputs: plan.inputs, fingerprint: plan.fingerprint } : {}),
            ...(plan?.meshImports && { meshImports: plan.meshImports }),
            ...(item?.type === 'Mesh' ? { asset: describeAsset(plan.value), parameters: plan.parameters } : {}),
            ...(shots?.length ? { shots } : {}),
          }, [...(unused.length ? [warningText(unused)] : []), `Checked ${exports.join(', ')}`, ...(shots ?? []).map(({ name, start, end }) => `shot ${name}  ${start}s–${end}s`)].join('\n'));
          break;
        }
        case 'build': {
          const targets = name ? [project.target(name)] : buildables;
          if (values.editable && !targets.some(item => item.type === 'Mesh')) {
            throw new Diagnostic('RG405', '--editable needs a model target.');
          }
          const result = targets.map(item => build(project, item, { editable: values.editable && item.type === 'Mesh' }));
          report(result, result.map(item => `${item.target} → ${item.output}`).join('\n'));
          break;
        }
        case 'play': {
          const item = project.target(name);
          if (item.type !== 'Game') throw new Diagnostic('RG404', `${name} is not a game target.`);
          const result = build(project, item);
          const file = resolve(project.root, result.output);
          report({ ...result, file }, `Open in a browser\n${file}`);
          break;
        }
        case 'package': {
          const { packageDesktop } = await import('../src/desktop.mjs');
          const result = await packageDesktop(project, project.target(name), {
            profile: values.profile, runtime: values.runtime, offline: values.offline,
          });
          report(result, `${result.output}\nDesktop launch path after extraction\n${result.executable}`);
          break;
        }
        case 'capture': {
          const result = capture(project, name, values.out ?? 'takes/final.take',
            values.ticks === undefined ? undefined : Number(values.ticks), values.input, { compact: values.compact });
          report(result, `${result.output} · ${result.events} events · ${result.ticks} ticks\nReplay ${result.replay}\nImmutable take ${result.object}`);
          break;
        }
        case 'replay': {
          const result = replay(project, name, path);
          report(result, `Verified ${result.ticks} input ticks (digest ${result.digest})`);
          break;
        }
        case 'trace': {
          const { trace, traceText } = await import('../src/trace.mjs');
          const span = values.range === undefined ? [] : /^(\d{1,7}):(\d{1,7})$/.exec(values.range)?.slice(1).map(Number);
          if (!span) throw new Diagnostic('RG000', 'For trace, --range is first:last, two ticks counted from 1.');
          const result = trace(project, name, values.input, { first: span[0], last: span[1] });
          report(result, traceText(result));
          if (result.failed) process.exitCode = 1;
          break;
        }
        case 'migrate-save': {
          const { migrateSave } = await import('../src/save-migration.mjs');
          const result = migrateSave(project, name, path, values.out);
          const mode = result.output ? `Wrote ${result.output}` : 'Dry run';
          report(result, [
            `${mode} · ${name} save v${result.fromVersion} → v${result.toVersion} · tick ${result.tick}`,
            ...(result.schemaChanged ? ['State schema changed.'] : []),
            ...result.stateChanges.map(({ field, before, after }) =>
              `${field}  ${JSON.stringify(before) ?? '(absent)'} → ${JSON.stringify(after) ?? '(absent)'}`),
          ].join('\n'));
          break;
        }
        case 'inspect': {
          const { inspectTarget } = await import('../src/inspection.mjs');
          const { frames, views, count, subject, part, shot, size, margin } = values;
          if (frames !== undefined && !/^\d{1,6}(,\d{1,6}){0,7}$/.test(frames)) {
            throw new Diagnostic('RG000', 'Use --frames with 1 to 8 comma-separated frame indices.');
          }
          if (count !== undefined && !/^[2-8]$/.test(count)) throw new Diagnostic('RG000', 'Use --count from 2 to 8.');
          if (margin !== undefined && !/^(?:\d+\.?\d*|\.\d+)$/.test(margin)) throw new Diagnostic('RG000', 'Use a fractional --margin.');
          const output = values.out ?? `build/_inspection/${name}${draftInspection ? '.draft' : ''}.png`;
          if (!/^build\/_inspection\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.png$/.test(output)) throw new Diagnostic('RG401', 'Choose a project-relative build/_inspection/name.png output.');
          const opts = Object.fromEntries(Object.entries({
            contacts: values.pair?.split(',') ?? values.contacts,
            size, subject, part, shot, eventFraction: values['event-fraction'], frames: frames?.split(',').map(Number), views: views?.split(','),
            count: count === undefined ? undefined : Number(count), margin: margin === undefined ? undefined : Number(margin),
          }).filter(([, v]) => v !== undefined));
          let inspection, proposal, comparison;
          if (draftInspection) {
            const request = await readControlRequest(values.input, project.root);
            const preview = isPlacement(request) ? previewPlacement : previewControl;
            const result = preview(name, request, { ...opts, compare: values.compare });
            if (result.status === 'declined') {
              report(result, `Declined · ${result.reason}`);
              break;
            }
            ({ inspection, comparison, ...proposal } = result);
          } else inspection = inspectTarget(project, project.target(name), opts);
          const { png, report: data } = inspection;
          const lines = [`${output} · ${data.tiles.length} tiles · ${data.distinctImages} distinct · ${data.flagged} flagged`];
          if (proposal) {
            const change = isPlacement(proposal) ? `${proposal.child} → ${proposal.support} (${proposal.side})` : proposal.id;
            if (proposal.fit) {
              const { axis, before, after } = proposal.fit;
              lines.unshift(`Fitted ${axis} · ${before}m → ${after}m · part sizes fixed`);
            }
            lines.unshift(`Draft · ${change} · affects ${proposal.affectedTargets.join(', ')}`);
            if (comparison) {
              const { saved, changedPixels } = comparison;
              const path = output.slice(0, -4) + '.saved.png';
              project.write(path, saved.png);
              proposal.comparison = { saved: { ...saved.report, output: path }, changedPixels };
              lines.push(`${path} · changed pixels per picture · ${changedPixels.join(', ')}`);
            }
          }
          project.write(output, png);
          if (data.type === 'Mesh' && data.part) {
            for (const { view, subject, flags } of data.tiles) {
              const blocker = subject?.blockers[0];
              lines.push([data.part, view, ...flags, subject?.potential && `${subject.visible}/${subject.potential} rays clear`,
                blocker && `behind ${blocker.part ?? 'unnamed part'} (${blocker.count})`].filter(Boolean).join(' · '));
            }
          }
          if (data.contacts) {
            const { checked, total, separatedByBounds, unchecked, shown, limited } = data.contacts;
            const note = limited ? ' · limited by ' + limited.join(', ') : '';
            lines.push(`Surface checks · ${checked}/${total} pairs measured · ${shown.length} shown${note}`);
            if (separatedByBounds || unchecked) lines.push(`${separatedByBounds} separated by bounds · ${unchecked} unchecked`);
            for (const { parts, kind, distance } of shown) lines.push(`${parts.join(' ↔ ')} · ${kind} · ${distance} m`);
          }
          report(proposal ? { ...proposal, inspection: { ...data, output } } : { ...data, output }, lines.join('\n'));
          break;
        }
        case 'framing': {
          const { framing, framingText } = await import('../src/framing.mjs');
          const { subject, part, stride, clearance, margin } = values;
          if (stride !== undefined && !/^\d+$/.test(stride)) throw new Diagnostic('RG000', '--stride takes a whole number of frames.');
          if (clearance !== undefined && !/^(?:\d+\.?\d*|\.\d+)$/.test(clearance)) {
            throw new Diagnostic('RG000', '--clearance takes a nonnegative distance in metres, such as 0.25.');
          }
          if (margin !== undefined && !/^(?:\d+\.?\d*|\.\d+)$/.test(margin)) {
            throw new Diagnostic('RG000', '--margin takes a fraction of the picture, such as 0.05.');
          }
          const result = framing(prepareTimeline(project, project.target(name), settings), {
            subject, part, margin: margin === undefined ? undefined : Number(margin),
            stride: stride === undefined ? undefined : Number(stride), clearance: clearance === undefined ? undefined : Number(clearance),
          });
          report(result, framingText(result));
          if (values.check && result.flagged) process.exitCode = 1;
          break;
        }
        case 'render': {
          const target = project.target(name);
          const loopNote = settings.glbLoop ? ['GLB closes on the first pose. Match motion across the seam before repeating.'] : [];
          if (values.check) {
            const result = estimateRender(prepareRender(project, target, settings), settings);
            const count = (value, label) => `${value} ${label}${value === 1 ? '' : 's'}`;
            const work = result.scene ? [
              ...(result.scene.animation ? [count(result.usage.subframes, 'scene sample'),
                count(result.scene.animation.channels, 'animation channel')] : []),
              ...loopNote,
              ...(result.scene.animation?.pointers ? ['needs KHR_animation_pointer for lens or light curves'] : []),
              'GLB', count(result.scene.objects, 'object'), `${result.scene.meshes} ${result.scene.meshes === 1 ? 'mesh' : 'meshes'}`, count(result.scene.lights, 'light'),
              count(result.scene.triangles, 'triangle'), `omits ${result.scene.omitted.join(', ')}`,
            ].join(' · ') : result.work ? [
              `${result.width}×${result.height}`, count(result.work.frames, 'frame'), count(result.work.subframes, 'scene sample'),
              count(result.work.rasterPixels, 'raster pixel'), ...(result.work.lensViews ? [count(result.work.lensViews, 'lens view')] : []),
              ...(result.work.channelBytes ? [count(result.work.channelBytes, 'uncompressed channel byte')] : []),
              ...(result.work.primaryRays ? [count(result.work.primaryRays, 'primary ray')] : []),
              ...(result.work.causticPhotons ? [count(result.work.causticPhotons, 'caustic photon')] : []),
            ].join(' · ') : `${count(result.tracks, 'WAV track')} · ${count(result.sampleRange[1] - result.sampleRange[0], 'sample frame')}`;
            report(result, [result.target, `${result.selectedDuration}s`, work,
              ...(result.work && result.usage.samplePixels !== result.work.rasterPixels ?
                [`${result.usage.samplePixels} sample pixels including layers`] : []),
              ...(result.usage.audioFrames ? [`up to ${result.usage.audioFrames} stereo sample frames mixed`] : []),
            ].join(' · '));
            break;
          }
          const result = ['webgl', 'webgpu'].includes(values.renderer) ? await renderBrowser(project, target, settings) : render(project, target, settings);
          const info = result.sampleFrames !== undefined ? `${result.sampleFrames} stereo samples at ${result.sampleRate} Hz` :
            result.frame !== undefined ? `frame ${result.frame} at ${result.time}s` :
            result.shot !== undefined ? `shot ${result.shot} · frames ${result.range[0]}–${result.range[1] - 1} at ${result.rate} fps` : `${result.frames} timeline frames at ${result.rate} fps`;
          const heard = result.meters?.master;
          const peak = heard && Math.max(...heard.peakDbfs.filter(value => value !== null));
          const set = result.meters?.loudness;
          const change = !set || set.measuredLufs === null ? '' : ` (${set.gainDb >= 0 ? 'raised' : 'lowered'} ${Math.abs(set.gainDb).toFixed(1)} dB`
            + `${set.limiterDb ? `, peaks limited by up to ${set.limiterDb.toFixed(1)} dB` : ''}`
            + `${set.limited ? `, short of ${set.targetLufs} LUFS to keep peaks under -1 dBTP` : ''})`;
          const sound = heard?.loudnessLufs == null ? [] : [`sound · ${heard.loudnessLufs.toFixed(1)} LUFS, peak ${peak.toFixed(1)} dBFS${change}`
            + (heard.clippedSamples.some(Boolean) ? `, ${Math.max(...heard.clippedSamples)} samples clipped` : '')];
          report(result, [`${result.output ?? result.sequence} · ${info}`, ...sound,
            ...loopNote,
            ...(result.scene?.animation?.pointers ? ['Lens or light curves require KHR_animation_pointer support.'] : []),
            ...(result.scene ? [`GLB omits ${result.scene.omitted.join(', ')}`] : []),
            ...Object.values(result.subtitles ?? {}), ...Object.values(result.stems ?? {})].join('\n'));
          break;
        }
        case 'export-subtitles': {
          const result = exportSubtitles(project, project.target(name));
          report(result, Object.values(result.subtitles).join('\n'));
          break;
        }
        case 'demo': {
          const artifacts = buildables.map(item => build(project, item));
          const take = capture(project, 'TimeTrial3D', 'takes/final.take', undefined, 'drive.json');
          const edit = render(project, project.target('CheckpointShot'), settings);
          report({ project: project.root, artifacts, take, edit }, [
            `Rover Rally in ${project.root}`, ...artifacts.map(item => item.output),
            `${take.output} · ${take.events} typed events`, `${edit.output ?? edit.sequence} · ${edit.frames} frames`,
          ].join('\n'));
          break;
        }
      }
    }
  }
} catch (error) {
  const diagnostic = error instanceof Diagnostic ? error :
    new Diagnostic(error.code?.startsWith('RG') ? error.code : error.code?.startsWith('ERR_PARSE_ARGS') ? 'RG000' : 'RG499',
      error.message, error.location, error.notes);
  console.error(structured ? JSON.stringify(diagnostic) : diagnostic.format(sources));
  process.exitCode = diagnostic.code === 'RG000' ? 2 : 1;
}
