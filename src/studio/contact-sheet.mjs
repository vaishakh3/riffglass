import { make } from './curves.mjs';
import { formatTimecode } from './timing.mjs';

const get = key => document.getElementById('sheet-' + key);
const rounded = n => Number(n.toFixed(3));
const percent = n => (n * 100).toFixed(1) + '%';
const plural = (n, noun) => `${n.toLocaleString('en')} ${noun}${n === 1 ? '' : 's'}`;
const angles = ['front', 'quarter', 'right', 'back', 'left', 'high', 'low', 'rear'];
const names = { quarter: 'Three-quarter', high: 'High angle', low: 'Low angle', rear: 'Rear quarter' };
const flagLabels = {
  'no-camera': 'No 3D camera', missing: 'Subject missing', unsampled: 'Subject not sampled',
  'missing-part': 'Part missing', sparse: 'Too few rays',
  margin: 'Outside margin', blocked: 'Blocked', 'mostly-blocked': 'Mostly blocked', clearance: 'Camera too close',
};
const warnings = (report, tile) => tile.flags.map(flag =>
  report.part && flag === 'unsampled' ? 'Part not sampled' : flagLabels[flag] ?? flag).join(' · ');
const label = tile => tile.view ? names[tile.view] ?? tile.view[0].toUpperCase() + tile.view.slice(1) : `Frame ${tile.frame}`;
const count = (object, key) => object[key + 'Total'] ?? object[key]?.length ?? 0;

function list(object, key, format = value => value) {
  const entries = object[key] ?? [];
  const omitted = count(object, key) - entries.length;
  return entries.map(format).join(', ') + (omitted ? ` (+${omitted} more)` : '');
}

function describe(report, tile) {
  const dl = make('dl');
  const add = (key, value) => {
    if (value !== '' && value !== undefined) dl.append(make('dt', key), make('dd', value));
  };
  const heading = make('p', warnings(report, tile), 'sheet-warning');
  const vector = v => v.map(rounded).join(', ') + ' m';
  if (report.type === 'Mesh') {
    const part = i => report.parts[i] ?? `Part index ${i}`;
    add('Frame filled', percent(tile.coverage));
    add('Parts hit', list(tile, 'partIndices', part) || 'None');
    add('Missed in all views', list(report, 'unsampledParts', part) || 'None');
    add('Size', report.bounds.map(([lo, hi]) => rounded(hi - lo)).join(' × ') + ' m');
  } else {
    add('Time', formatTimecode(tile.time));
    add('Shot', tile.shot);
    add('Selection', tile.reasons.map(reason => reason.replace('-', ' ')).join(' · '));
    if (tile.event) {
      const { id, tick, fraction } = tile.event;
      add('Event', `${id} · tick ${tick}` + (fraction === undefined ? '' : ` · fraction ${fraction}`));
    }
    const { subject, pose, camera } = tile;
    if (report.subject) add('Subject', report.subject);
    add('Part', report.part);
    if (subject) {
      add('Frame filled', percent(subject.coverage));
      const unknown = subject.potential ? 'Unknown' : 'No rays hit';
      add('Visible', subject.visibility === null ? unknown : percent(subject.visibility));
      if (report.part && subject.potential) add('Clear rays', `${subject.visible} of ${subject.potential}`);
      add('Blocked by', list(subject, 'blockers', ({ object, part, count }) =>
        `${part ? object + '/' + part : object} (${count})`));
      add('Outside', subject.extent?.outside.join(', '));
    }
    if (pose) {
      add(report.part ? 'Object position' : 'Position', vector(pose.position));
      add('Turn / scale', `${rounded(pose.yaw)}° / ${rounded(pose.scale)}×`);
    }
    if (camera) {
      add('Camera', camera.mode);
      add('Eye', vector(camera.eye));
      add('Aim', vector(camera.target));
      add('Objects hit', list(tile, 'visible') || 'None');
      add('Missed', list(tile, 'unsampled'));
      add('Parts missed across frames', list(report, 'unsampledKeys'));
    }
  }
  return [heading, dl];
}

function summary(report) {
  if (report.type === 'Mesh') {
    const total = count(report, 'parts');
    return [plural(report.triangles, 'triangle'), plural(report.pieces, 'piece'),
      `${total - count(report, 'unsampledParts')} of ${total} parts sampled`].join(' · ');
  }
  return [
    `Frames ${report.range[0]}–${report.range[1] - 1}`, `${report.fps} fps`,
    plural(report.distinctImages, 'distinct picture'), plural(report.cameraStates, 'camera state'),
    ...(report.subject ? [plural(report.subjectPoses, 'subject pose')] : []),
    ...(report.part ? [`Part ${report.part}`] : []), `${report.flagged} flagged`,
  ].join(' · ');
}

// Each tile lists at most 64 sampled part indices. A truncated list can
// confirm a hit, but an absent index there does not establish a miss.
function findPart(report, choices, choose) {
  const field = get('part');
  const result = get('found');
  const previous = field.value;
  field.replaceChildren(new Option('All parts', ''), ...report.parts.map(name => new Option(name, name)));
  if (report.parts.includes(previous)) field.value = previous;
  function highlight() {
    const part = report.parts.indexOf(field.value);
    let hits = 0, unknown = 0, first;
    report.tiles.forEach((tile, i) => {
      const hit = tile.partIndices.includes(part);
      const truncated = !hit && tile.partIndicesTotal > tile.partIndices.length;
      const detail = choices[i].querySelector('.sheet-caption span');
      detail.textContent = part < 0 ? plural(count(tile, 'partIndices'), 'part') :
        hit ? 'Hit' : truncated ? 'Unknown' : 'No hit';
      detail.classList.toggle('part-hit', hit);
      if (hit) {
        hits++;
        first ??= tile;
      }
      if (truncated) unknown++;
    });
    result.textContent = part < 0 ? '' : `Hit in ${hits} of ${choices.length} views` + (unknown ? ` · ${unknown} incomplete` : '');
    if (first) choose(first);
  }
  field.onchange = highlight;
  highlight();
}

// The worker already labels the PNG for download. Use its crop coordinates to
// attach accessible captions and controls without modifying the saved image.
function drawGrid(report, image, currentFrame, seek) {
  const grid = get('grid');
  const jump = get('jump');
  const { width, height } = report.tile;
  const choices = report.tiles.map((tile, i) => {
    const button = make('button');
    button.type = 'button';
    const canvas = make('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.setAttribute('aria-hidden', 'true');
    canvas.getContext('2d').drawImage(image, tile.x, tile.y, width, height, 0, 0, width, height);
    const detail = tile.view ? plural(count(tile, 'partIndices'), 'part') : formatTimecode(tile.time);
    const caption = make('span', undefined, 'sheet-caption');
    caption.append(make('strong', label(tile)), make('span', detail));
    const picture = make('span', undefined, 'sheet-crop');
    picture.append(canvas);
    button.append(picture, caption);
    if (tile.flags.length) button.append(make('span', warnings(report, tile), 'sheet-warning'));
    button.addEventListener('click', () => choose(tile));
    button.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const next = { Home: report.tiles[0], End: report.tiles.at(-1),
        ArrowLeft: report.tiles[i - 1], ArrowRight: report.tiles[i + 1] }[event.key];
      if (!next) return;
      event.preventDefault();
      choose(next);
      choices[report.tiles.indexOf(next)].focus();
    });
    return button;
  });
  function choose(tile) {
    for (const [index, button] of choices.entries()) {
      const active = report.tiles[index] === tile;
      button.setAttribute('aria-pressed', String(active));
      button.tabIndex = active ? 0 : -1;
    }
    get('choice').textContent = label(tile);
    get('facts').replaceChildren(...describe(report, tile));
    jump.hidden = !seek;
    if (seek) {
      jump.textContent = `Go to frame ${tile.frame}`;
      jump.onclick = () => seek(tile.frame);
    }
  }
  grid.style.setProperty('--columns', report.columns);
  grid.replaceChildren(...choices);
  choose(report.tiles.find(tile => tile.frame === currentFrame) ?? report.tiles[0]);
  if (report.type === 'Mesh') {
    findPart(report, choices, choose);
    get('part-label').hidden = false;
  }
}

// Align comparisons by exact view or absolute frame. A new automatic pass can
// choose different moments after an edit, making a pixel comparison misleading.
function compareImages(report, saved) {
  const { width, height } = report.tile;
  const choices = [...get('grid').children];
  const split = get('split');
  const changed = report.tiles.map(({ x, y }, i) => {
    const canvas = choices[i].querySelector('canvas');
    const context = canvas.getContext('2d');
    const after = context.getImageData(0, 0, width, height);
    context.clearRect(0, 0, width, height);
    context.drawImage(saved, x, y, width, height, 0, 0, width, height);
    const before = context.getImageData(0, 0, width, height);
    const a = new Uint32Array(after.data.buffer), b = new Uint32Array(before.data.buffer);
    let different = 0;
    for (let j = 0; j < a.length; j++) if (a[j] !== b[j]) different++;
    const change = different / a.length;
    const caption = !different ? 'Identical pixels' :
      (change < 0.001 ? '<0.1%' : percent(change)) + ' of pixels changed';
    choices[i].append(make('span', caption, 'sheet-delta'));
    return { context, after, before, different };
  });
  const total = changed.filter(tile => tile.different).length;
  get('compared').textContent = `${total} of ${changed.length} pictures changed`;
  split.value = 50;
  split.oninput = () => {
    const stop = Math.round(Number(split.value) * width / 100);
    for (const { context, after, before } of changed) {
      if (stop) context.putImageData(before, 0, 0, 0, 0, stop, height);
      if (stop < width) context.putImageData(after, 0, 0, stop, 0, width - stop, height);
    }
    split.setAttribute('aria-valuetext', `${split.value}% saved, ${100 - split.value}% proposed`);
    get('grid').style.setProperty('--boundary', split.value + '%');
  };
  split.oninput();
  get('grid').classList.add('comparing');
  get('comparison').hidden = false;
  split.focus();
}

function pngUrl(png) {
  const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
}

function syncFields() {
  const pick = get('mode').value === 'pick';
  get('frames-label').hidden = get('frames').disabled = !pick;
  get('count-label').hidden = get('count').disabled = pick;
  get('margin').disabled = get('key').disabled = !get('subject').value.trim();
}

function sampling(film) {
  if (!film) {
    const views = { all: angles, extra: angles.slice(-2), front: ['front'] };
    return get('views').value === 'six' ? {} : { views: views[get('views').value] };
  }
  const subject = get('subject').value.trim();
  const part = get('key').value.trim();
  const shot = get('shot').value.trim();
  const eventFraction = get('event').value.trim();
  const selection = {
    ...(subject && { subject, margin: Number(get('margin').value) / 100 }),
    ...(subject && part && { part }),
    ...(shot && { shot }), ...(eventFraction && { eventFraction }),
  };
  if (get('mode').value === 'auto') return { ...selection, count: Number(get('count').value) };
  const parts = get('frames').value.split(',').map(item => item.trim());
  const frames = parts.map(Number);
  if (parts.length > 8 || parts.some(item => !/^\d+$/.test(item)) || !frames.every(Number.isSafeInteger) ||
      new Set(frames).size !== frames.length) {
    throw new Error('Enter 1 to 8 different frame numbers, separated by commas. The first frame is 0.');
  }
  return { ...selection, frames };
}

function note(report) {
  const notes = report.type === 'Mesh' ? ['Studio lighting.'] : ['Layout preview. Measurements use the base scene.'];
  notes.push(`${report.grid.join(' × ')} rays treat glass as opaque and can miss thin parts.`);
  if (report.part) notes.push('Coverage and visibility apply to the part. Fewer than four rays leave visibility unknown.');
  if (report.visibleKeysTotal || report.unsampledKeysTotal) notes.push('Key suggestions are incomplete. You can enter an exact key.');
  if (report.markerLimit) notes.push(`Landmarks limited to ${report.markerLimit} entries.`);
  if (report.partsTotal) notes.push(`The part finder lists the first ${report.parts.length} of ${report.partsTotal} parts.`);
  if (report.draft && report.type === 'Video') notes.push('A preview does not change the saved timeline.');
  return notes.join(' ');
}

export function contactSheet({ api, seek, reveal }) {
  const dialog = document.getElementById('sheet');
  const form = get('options');
  const download = get('download');
  const status = get('summary');
  const revision = get('revision');
  let session, controller, imageUrl;

  const compare = get('compare');
  async function compareSaved(report, options) {
    const { info } = session;
    const request = controller;
    const active = () => dialog.open && controller === request;
    compare.disabled = get('apply').disabled = true;
    status.classList.remove('error');
    status.textContent = 'Comparing saved pictures…';
    let savedUrl;
    try {
      const selection = report.type === 'Video'
        ? { frames: report.tiles.map(t => t.frame), subject: options.subject, part: options.part,
          margin: options.margin, eventFraction: options.eventFraction }
        : { views: report.tiles.map(t => t.view) };
      const { png } = await api('contact_sheet', { target: info.target, fingerprint: info.fingerprint, ...selection }, request.signal);
      if (!active()) return;
      const saved = new Image();
      savedUrl = pngUrl(png);
      saved.src = savedUrl;
      await saved.decode();
      if (!active()) return;
      compareImages(report, saved);
      compare.hidden = true;
      status.textContent = summary(report);
      download.textContent = 'Save proposed PNG';
    } catch (problem) {
      if (!active()) return;
      status.classList.add('error');
      status.textContent = `Cannot compare these pictures. ${problem.message}`;
    } finally {
      if (savedUrl) URL.revokeObjectURL(savedUrl);
      if (active()) compare.disabled = get('apply').disabled = false;
    }
  }

  function clear() {
    controller?.abort();
    controller = undefined;
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = undefined;
    get('body').hidden = get('fix').hidden = download.hidden = true;
    get('part-label').hidden = true;
    get('part').onchange = null;
    get('grid').classList.remove('comparing');
    get('comparison').hidden = get('apply').hidden = compare.hidden = true;
    compare.onclick = get('apply').onclick = get('split').oninput = null;
    download.textContent = 'Save PNG';
    get('found').textContent = '';
    get('grid').replaceChildren();
    get('facts').replaceChildren();
    get('jump').onclick = get('pin').onclick = get('fix').onclick = null;
    download.removeAttribute('href');
  }

  async function update() {
    clear();
    const { info, currentFrame, proposal, draft } = session;
    const film = info.type === 'Video';
    const useDraft = revision.value === 'draft';
    const request = new AbortController();
    controller = request;
    const active = () => dialog.open && controller === request;
    status.classList.remove('error');
    status.textContent = film ? 'Sampling frames…' : 'Rendering angles…';
    get('source').textContent = useDraft ? draft.label : 'Saved project';
    get('update').disabled = revision.disabled = true;
    form.setAttribute('aria-busy', 'true');
    try {
      const options = sampling(film);
      if (useDraft) {
        options.draft = await draft.read(request.signal);
        if (!active()) return;
      }
      const fingerprint = useDraft ? draft.fingerprint : info.fingerprint;
      const { report, png } = await api('contact_sheet', { target: info.target, fingerprint, ...options }, request.signal);
      if (!active()) return;
      if (report.type !== info.type) throw new Error('The output type changed. Save the change and reopen the output.');
      if (useDraft) draft.fingerprint = report.fingerprint;
      const image = new Image();
      imageUrl = pngUrl(png);
      image.src = imageUrl;
      await image.decode();
      if (!active()) return;
      const jump = film && !useDraft && !proposal ? frame => {
        dialog.close();
        seek(frame);
      } : undefined;
      drawGrid(report, image, currentFrame, jump);
      // Reuse the inspected subject's bounded key lists. A hidden part may be
      // exactly what needs reviewing. Never require a match in these lists.
      if (report.subject) {
        const keys = [...(report.visibleKeys ?? []), ...(report.unsampledKeys ?? [])];
        get('keys').replaceChildren(...keys.sort().map(key => new Option(key, key)));
      }
      get('note').textContent = note(report);
      if (useDraft) {
        get('after').textContent = proposal ? 'Proposed' : 'Draft';
        compare.hidden = compare.disabled = false;
        compare.onclick = () => void compareSaved(report, options);
        if (draft.apply) {
          get('apply').hidden = get('apply').disabled = false;
          get('apply').onclick = () => {
            dialog.close();
            draft.apply(report.fingerprint);
          };
        }
      }
      const pin = get('pin');
      pin.hidden = !film || Boolean(options.frames);
      pin.onclick = () => {
        get('frames').value = report.tiles.map(t => t.frame).join(', ');
        get('mode').value = 'pick';
        syncFields();
        pin.hidden = true;
        get('frames').focus();
      };
      status.textContent = summary(report);
      get('source').textContent += ' · ' + report.fingerprint.slice(0, 10);
      download.href = imageUrl;
      download.download = report.target + (useDraft ? '-draft' : '') + '-sheet.png';
      get('body').hidden = download.hidden = false;
    } catch (problem) {
      if (!active()) return;
      const { code, location, message } = problem;
      status.classList.add('error');
      status.textContent = [code, location && `${location.file}:${location.line}`, message].filter(Boolean).join(' · ');
      if (location && !proposal) {
        get('fix').hidden = false;
        get('fix').onclick = () => {
          dialog.close();
          reveal(location);
        };
      }
    } finally {
      if (active()) {
        form.setAttribute('aria-busy', 'false');
        get('update').disabled = revision.disabled = false;
      }
    }
  }

  get('mode').addEventListener('change', syncFields);
  get('subject').addEventListener('input', () => {
    get('key').value = '';
    get('keys').replaceChildren();
    syncFields();
  });
  form.addEventListener('input', event => {
    if ([revision, get('part')].includes(event.target)) return;
    clear();
    status.classList.remove('error');
    status.textContent = 'Settings changed. Choose Update to inspect this selection.';
    get('update').disabled = revision.disabled = false;
    form.setAttribute('aria-busy', 'false');
  });
  revision.addEventListener('change', () => {
    get('keys').replaceChildren();
    if (form.reportValidity()) void update();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    void update();
  });
  document.getElementById('close-sheet').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    clear();
    session = undefined;
  });

  return options => {
    const { info, draft, proposal, subject, currentFrame, startOnDraft } = options;
    session = options;
    const film = info.type === 'Video';
    form.reset();
    get('part').replaceChildren();
    get('keys').replaceChildren();
    get('title').textContent = 'Contact sheet · ' + info.target;
    get('revision-label').hidden = !draft;
    revision.options[1].textContent = proposal ? 'Proposed' : 'Draft';
    revision.value = startOnDraft ? 'draft' : 'saved';
    get('views-label').hidden = film;
    get('film').hidden = !film;
    get('event-label').hidden = !info.segments?.some(clip => clip.kind === 'take');
    const objects = new Set(info.segments?.flatMap(clip => clip.nodes?.map(node => node.id) ?? []));
    get('subject').value = objects.has(subject) ? subject : '';
    get('objects').replaceChildren(...Array.from(objects, id => new Option(id, id)));
    get('shots').replaceChildren(...(info.shots ?? []).map(shot => new Option(`Frames ${shot.range[0]}–${shot.range[1] - 1}`, shot.name)));
    get('frames').value = String(currentFrame);
    syncFields();
    dialog.showModal();
    void update();
  };
}
