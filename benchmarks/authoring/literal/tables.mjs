// Render only public data. Both publication and --check use this function.
import { tools } from './asset.mjs';
import { arms } from './protocol.mjs';

const names = { riffglass: 'Riffglass', three: 'Three.js', blender: 'Blender', unread: 'No source' };
const label = model => model.name.split('-')[2];
const sum = numbers => numbers.reduce((a, b) => a + (b ?? 0), 0);
const measured = (items, key) => items.some(t => t[key] != null) ? sum(items.map(t => t[key])) : null;
const number = n => n ?? '—';
const seconds = ms => ms == null ? '—' : (ms / 1000).toFixed(3);
const pair = (x, y) => number(x) + ' / ' + number(y);
const fmt = ([slot, value]) => slot === '?' ? 'refuse' : slot + ' ' + (typeof value === 'string' ? value : value.toFixed(2));
const supported = r => r.expected[0] !== '?';

function table(head, rows) {
  const line = cells => '| ' + cells.map(number).join(' | ') + ' |';
  return [line(head), line(head.map(() => '---')), ...rows.map(line)].join('\n');
}

function choice(row) {
  const value = row.decision.value ? fmt(row.decision.value) : row.decision.status;
  const mark = row.strictPass === false ? ' †' : '';
  return (row.correct ? '**' + value + '**' : value) + mark;
}

// Compare successes on the same requests. A false acceptance and an
// invalid reply both fail refusal, but are separate in the safety table.
export function pairs(records) {
  return arms.flatMap((a, index) => arms.slice(index + 1).map(b => {
    const left = records.filter(r => r.arm === a);
    const right = new Map(records.filter(r => r.arm === b).map(r => [r.task, r]));
    function compare(edits, field) {
      const only = [[], []];
      for (const row of left.filter(r => supported(r) === edits)) {
        const other = right.get(row.task);
        if (row[field] !== other[field]) only[row[field] ? 0 : 1].push(row.task);
      }
      return only.map(tasks => tasks.join(' ') || '–').join(' / ');
    }
    return [names[a] + ' / ' + names[b], compare(true, 'correct'),
      b === 'unread' ? null : compare(true, 'delivered'), compare(false, 'correct')];
  }));
}

function responses(records) {
  const kinds = ['invalid', 'budget', 'error', 'interrupted', 'unattempted'];
  if (!records.some(r => kinds.includes(r.decision.status))) {
    return 'No invalid replies, budget stops, errors, interruptions or unattempted requests.';
  }
  return table(['Arm', ...kinds], arms.map(arm => [names[arm],
    ...kinds.map(k => records.filter(r => r.arm === arm && r.decision.status === k).length)]));
}

function results(run, summary) {
  const { scores, cold, records, model } = summary;
  const supplied = records.filter(r => r.arm === arms[0]);
  const status = run.complete ? '' : ' · incomplete schedule';
  const sessions = run.sessions.map((s, i) => [
    i + 1, s.to - s.from, seconds(s.preflightMs), seconds(s.startupMs), seconds(s.runtime?.loadMs),
    seconds(s.firstTurnMs), seconds(s.wallMs),
  ]);
  const answers = run.turns.map(t => t.answer);
  const meters = (list, total, supportedCost, price) => {
    const runtime = list.map(t => t.runtime ?? {});
    return [total.meters.calls.observed, measured(list, 'promptTokens'),
      pair(measured(runtime, 'usedInputTokens'), measured(runtime, 'usedOutputTokens')),
      pair(total.meters.input.observed, total.meters.output.observed), measured(list, 'responseTokens'),
      seconds(total.wallMs), seconds(measured(list, 'inferenceMs')),
      supportedCost && pair(supportedCost.meters.input.observed, supportedCost.meters.output.observed), price];
  };
  const grouped = scores.map(s => [names[s.arm], ...meters(answers.filter((_, i) => records[i].arm === s.arm),
    s.meters, s.editCost, s.tokensPerDeliveredEdit)]);
  const counters = table(['Scope', 'Calls', 'Wrapped', 'Runtime I / O', 'Metered I / O', 'Reply', 'Wall s',
    'Inference s', 'Edit I / O', 'Tokens / delivery'], [...grouped, ['Session total', ...meters(answers, cold)]]);
  const machine = run.sessions[0].machine;
  const rate = cold.combinedTokensPerSecond;
  const throughput = rate == null ? 'Cold rate unavailable.' :
    `Cold rate **${rate} tokens/s** (${cold.meters.input.perSecond} in, ${cold.meters.output.perSecond} out, ` +
    `${cold.meters.calls.perSecond} calls/s).`;
  const lower = !run.complete || cold.incomplete || run.sessions.length > 1
    ? ' Observed values only. Interrupted meters and resumed wall times are lower bounds.' : '';
  return [
    '## ' + model.name + status,
    table(['Arm', 'Legal /6', 'Exact /6', 'Export /6', 'Viewer /6', '**Delivered /6**', 'Refused edits /6',
      'Correct refusals /2', 'False accepts /2', 'Other blocked failures /2'], scores.map(s => [
      names[s.arm], s.edits.legal, s.edits.correct, s.edits.exported, s.edits.viewerPassed,
      s.edits.delivered == null ? null : '**' + s.edits.delivered + '**', s.edits.refused, s.abstentions.correct,
      s.abstentions.falseAccepts, s.abstentions.malformedOrMissing,
    ])),
    table(['Request', 'Key', ...arms.map(a => names[a])], supplied.map(q => [
      q.task + ' ' + q.kind, fmt(q.expected), ...arms.map(a => choice(records.find(r => r.task === q.task && r.arm === a))),
    ])),
    table(['First / second', 'Exact edit only', 'Delivery only', 'Correct refusal only'], pairs(records)),
    responses(records),
    counters,
    table(['Session', 'Turns', 'Preflight s', 'Startup s', 'Load s', 'First turn s', 'Wall s'], sessions),
    `${throughput} Peak reported RSS ${number(cold.peakRssKiB)} KiB on ${machine.cpu} (${machine.platform}, ${machine.arch}).${lower}`,
  ].join('\n\n');
}

function physical(data, summaries) {
  const batches = [['Parents', data.parents], ['Revisions', data.edits]];
  const selected = summaries.flatMap(s => s.records.filter(r => r.trial));
  const n = new Set(selected.map(r => r.trial)).size;
  const jobs = data.edits.trials.length;
  const references = summaries[0].reference.map(r => names[r.tool] + ' ' + r.cases.filter(c => c.passed).length + '/6');
  const all = batches.flatMap(([, batch]) => batch.trials);
  const warnings = all.flatMap(t => [t.rest, t.turn]).flatMap(f => f?.warningCodes ?? []);
  const failures = all.filter(t => !t.passed).map(t => t.name + ' (' + t.failure.stage + ')');
  const rows = batches.flatMap(([name, batch]) => tools.map(tool => {
    const trials = batch.trials.filter(t => t.tool === tool);
    const ms = trials.map(t => t.ms);
    const films = trials.filter(t => t.verified).map(t => t.mp4);
    const quality = films.length ? pair(Math.min(...films.map(f => f.minSSIM)).toFixed(5),
      (sum(films.map(f => f.meanSSIM)) / films.length).toFixed(5)) : null;
    return [name, names[tool], trials.filter(t => t.passed).length + '/' + trials.length,
      ...['build', 'glb', 'preview', 'encode', 'decode', 'total'].map(key => seconds(measured(ms, key))),
      ['rest', 'turn', 'mp4'].map(key => number(measured(trials.map(t => t[key] ?? {}), 'bytes'))).join(' / '),
      measured(trials.flatMap(t => [t.rest ?? {}, t.turn ?? {}]), 'warnings'), quality];
  }));
  return [
    '## Native files and movies',
    `Without model calls, the independent key yielded ${references.join(', ')}. Its two refusals need no export. ` +
      `The 18 reference builds and ${selected.length} legal model selections (${n} distinct) required ${jobs} unique revisions. ` +
      `Exact repeats within each tool saved ${18 + selected.length - jobs} builds. All generations still count.`,
    table(['Batch', 'Tool', 'Passed', 'Build', 'GLB', 'Viewer', 'Encode', 'Decode', 'Total',
      'Rest / turn / movie bytes', 'Warnings', 'Min / mean SSIM'], rows),
    batches.map(([name, b]) => `${name} took ${seconds(b.elapsedMs)} s including ${seconds(b.readbackMs)} s in the shared Blender check.`).join(' ') +
      ' Stage sums above are seconds for unique jobs, excluding that batch check. File sizes are sums. ' +
      'SSIM gives the lowest frame and mean over verified movies, measuring encoding fidelity. ' +
      (warnings.length ? 'Warning codes include ' + [...new Set(warnings)].join(', ') + '. ' : '') +
      (failures.length ? 'Failed jobs were ' + failures.join(', ') + '.' : 'All jobs passed.'),
  ].join('\n\n');
}

export function report(data, summaries, digest) {
  const { identity, versions, viewer } = data;
  const lead = summaries.map(s => {
    const native = s.scores.filter(r => r.arm !== 'unread');
    const delivered = native.map(r => r.edits.delivered);
    const delta = delivered[0] - delivered[1];
    const difference = delta > 0 ? '+' + delta : String(delta);
    const results = native.map(r => {
      const tokens = r.editCost.meters.input.observed + r.editCost.meters.output.observed;
      const lower = r.editCost.incomplete || r.editCost.turns < 6;
      return `${names[r.arm]} ${r.edits.delivered}/6 (${lower ? '≥' : ''}${tokens} tokens)`;
    });
    return `- **${label(s.model)}** · ${results.join(', ')}. Delivery difference (Riffglass − Three.js) **${difference}**.`;
  });
  const source = table(['Tool', 'Shown bytes', 'Card bytes', 'Reusable file bytes', 'Separate launcher bytes'],
    tools.map(t => {
      const s = identity.source[t];
      return [names[t], s.shown.bytes, s.documentation.bytes, s.file.bytes, t === 'riffglass' ? identity.launcher.bytes : null];
    }));
  const path = '../../../../benchmarks/authoring/literal/';
  return [
    '# One-literal edits to a tabletop synthesizer',
    '## First-attempt deliveries and total tokens for six supported edits',
    lead.join('\n'),
    'Each model was scheduled for one attempt per [request](' + path + 'requests.json) and arm at seed 17. ' +
      'Six edits need the exact slot and value plus a reusable source, two checked GLBs, a 48-frame movie and both importers. ' +
      'Export and viewer counts include legal mistakes. Two blocked requests need an explicit refusal. ' +
      'A legal patch on either is a false acceptance. The no-source control sees the same facts and slot table, with no exporter.',
    '**Bold answers** match the key. A † marks a failed physical job. In the paired tables, ' +
      'each side lists requests passed only by that arm, in header order. An en dash (–) means none. An em dash (—) means unavailable or inapplicable.',
    ...summaries.map((s, i) => results(data.models[i], s)),
    '## Reading the counters',
    'All eight requests count, including failures. I / O means input / output. Wrapped prompts and replies are separately tokenized. ' +
      'Metered input adds one to runtime input when output is positive. Output is unchanged. ' +
      'Tokens per strict delivery divide all six supported requests’ metered input plus output by strict successes. ' +
      'The ratio is unavailable with zero successes or incomplete accounting. Model tool calls were zero. Cached use and price are unavailable.',
    'Arm wall time sums measured turns. Session time includes preflight, load and shutdown after Node imports and option parsing. ' +
      'Load is part of startup. First turn runs from session start through the first recorded result. ' +
      'Per-turn context, first text when observed, inference, CPU and memory counters are in [the receipts](evidence.json). ' +
      'No separate generation-only clock was recorded. Delayed shared builds prevent per-edit end-to-end timing.',
    physical(data, summaries),
    '## What this comparison covers',
    source,
    'The Riffglass file uses the built-in compiler. JavaScript and Python include export and invocation code. ' +
      'Only the shown construction and card enter each source prompt alongside common text. ' +
      'The caller supplies the code and renderer. No implementation labor was measured.',
    'One asset, one parameter mapping, two sizes in one model family and one seed cannot establish general productivity, ' +
      'speed or a universal token advantage. Familiarity, API style and prompt lengths differ. ' +
      'Every arm uses the same Three.js viewer. There was no human preference test.',
    '## Provenance and replay',
    'The [protocol](' + path + 'PROTOCOL.md) and implementation were frozen at ' +
      '`ae2c7b75bb62ad4dd7ceb0c9592257e09cde47b5` on 2026-12-15 before opening the independently AI-authored ' +
      '[requests and semantic key](' + path + 'requests.json) that day. The writer received the [brief](' + path +
      'author-brief.md). Separation was procedural on one machine. The combined commit was `' + identity.freeze.revision +
      '`, tree `deef3ecd80a6fed3275982033b23412812b7ddd2`. Request SHA-256 was `' + identity.requests + '`.',
    `Node ${identity.freeze.node}, node-llama-cpp 3.22.4, Q4_K_M, two CPU threads, one fresh context per call. ` +
      `${versions.blender}, Three.js ${versions.three}, validator ${versions.validator}, Chromium ${viewer.chromium}, ${versions.ffmpeg}.`,
    'Run `node benchmarks/authoring/literal/report.mjs --check docs/release/agent-proof/literal` from the repository root. ' +
      'This recomputes the tables from audited decisions, counters and file receipts. ' +
      'It does not reconstruct private journals or reimport media. The public receipt SHA-256 is `' + digest + '`.',
    'To regenerate from a new private run, follow the protocol on the trusted frozen checkout with dependencies installed. ' +
      'Then use the reporting checkout and a new output folder.',
    ['```sh', 'node benchmarks/authoring/literal/report.mjs --engine "$ENGINE" --revision ' + identity.freeze.revision + ' \\',
      '  --parents "$ROOT/parents" --results "$ROOT/small" --results "$ROOT/large" \\',
      '  --edits "$ROOT/edits" --out "$OUT"', '```'].join('\n'),
  ].join('\n\n') + '\n';
}
