// A shared motion graph. Coordinates, lens distances and angles use their
// own vertical ranges. The legend reports each range and the current value.
const hues = ['#ff9db0', '#def878', '#7bdcc1', '#c3b5fa', '#8ab4ff', '#ffb774'];
const svgElement = tag => document.createElementNS('http://www.w3.org/2000/svg', tag);
export function make(tag, value, className) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined) element.textContent = value;
  return element;
}

export function motionPlot(label, { firstFrame, lastFrame, samples }, channels, constants = false) {
  const across = value => lastFrame === firstFrame ? 0 : (value - firstFrame) / (lastFrame - firstFrame) * 100;
  const shown = value => Number(value.toFixed(constants ? 3 : 2));
  const legend = make('ul', undefined, 'motion-legend');
  const svg = svgElement('svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  const moving = [];
  const meters = [];
  channels.forEach(([name, unit, read], index) => {
    const values = samples.map(read);
    const finite = values.filter(Number.isFinite);
    if (!finite.length) return;
    const low = Math.min(...finite);
    const high = Math.max(...finite);
    const varies = high - low >= 1e-9;
    if (!varies && !constants) return;
    const suffix = unit === '×' ? '' : ' ' + unit;
    const swatch = make('span', '', 'motion-swatch');
    if (varies) {
      moving.push(`${name} ${shown(low)} to ${shown(high)}${suffix}`);
      // Split the line at a wrap through 360° or a change of projection.
      let path = '';
      values.forEach((value, step) => {
        if (!Number.isFinite(value)) return;
        const line = Number.isFinite(values[step - 1]) &&
          !(unit === '°' && name !== 'Shutter' && Math.abs(value - values[step - 1]) > 180);
        path += `${line ? 'L' : 'M'}${across(samples[step].frame).toFixed(2)} ${(96 - (value - low) / (high - low) * 92).toFixed(2)}`;
      });
      const line = svgElement('path');
      line.setAttribute('d', path);
      line.setAttribute('stroke', hues[index]);
      svg.append(line);
      swatch.style.background = hues[index];
    }
    const entry = make('li');
    const now = make('span', '', 'motion-now');
    now.dataset.channel = String(index);
    entry.append(swatch, make('span', varies ? `${name} ${shown(low)} – ${shown(high)}` : name), now);
    legend.append(entry);
    meters.push(pose => {
      const value = read(pose);
      now.textContent = Number.isFinite(value) ? shown(value) + suffix : '—';
    });
  });
  svg.setAttribute('aria-label', moving.length ? `${label} over this clip: ${moving.join('; ')}` : `${label} does not move in this clip`);
  const plot = make('div', undefined, 'motion-plot');
  const playhead = make('div', undefined, 'motion-playhead');
  plot.append(svg, playhead);
  function place(frame, pose) {
    playhead.style.insetInlineStart = Math.min(100, Math.max(0, across(frame))) + '%';
    pose ??= samples.reduce((best, sample) => Math.abs(sample.frame - frame) < Math.abs(best.frame - frame) ? sample : best);
    for (const meter of meters) meter(pose);
  }
  return { across, plot, legend, moving, place };
}

const positions = field => ['X', 'Y', 'Z'].map((label, i) => [label, 'm', pose => pose[field][i]]);
const tracks = {
  Lens: [['Focus', 'm', p => p.focus], ['FOV', '°', p => p.fov], ['Roll', '°', p => p.roll],
    ['Height', 'm', p => p.height], ['Aperture', 'm', p => p.aperture], ['Shutter', '°', p => p.shutter]],
  Eye: positions('eye'), Aim: positions('aim'),
};

export function cameraPanel({ read, jump, state, frame }) {
  const section = make('details', undefined, 'inspect-section camera-curves');
  section.append(make('summary', 'Camera path'));
  section.open = state.open;
  const status = make('p', '', 'muted');
  const select = make('select');
  select.setAttribute('aria-label', 'Camera curves');
  for (const name of Object.keys(tracks)) select.add(new Option(name, name));
  select.value = state.track;
  const plot = make('div');
  const keys = make('div', undefined, 'camera-keys');
  const header = make('div', undefined, 'camera-header');
  header.append(select, status);
  section.append(header, plot, keys);
  let curve, chart, pending, index = frame;
  function draw() {
    chart = motionPlot('Camera ' + state.track.toLowerCase(), curve, tracks[state.track], true);
    plot.replaceChildren(...(chart.moving.length ? [chart.plot] : []), chart.legend);
    chart.place(index, curve.current);
  }
  function install(info) {
    curve = info;
    const labels = [info.rail ? 'Eye rail ' + info.rail.distance + ' m · ' + info.rail.easing : info.path === 'recorded' ? 'Recorded view' : info.path === 'fixed' ? 'Fixed view' :
      info.path === 'orbit' ? 'Camera orbit' : info.path === 'curved' ? 'Curved path' : 'Straight path'];
    if (info.aimRail) labels.push('Aim rail ' + info.aimRail.distance + ' m · ' + info.aimRail.easing);
    if (info.travel) labels.push('Travels with ' + info.travel);
    if (info.aim) labels.push('Aims at ' + info.aim.object);
    if (info.focus) labels.push('Focus on ' + info.focus.object);
    status.textContent = labels.join(' · ');
    draw();
    for (const key of info.keys) {
      if (key.frame === undefined) continue;
      const label = key.track === 'focus' ? 'Focus' : key.track === 'shutter' ? 'Shutter' : 'View';
      const button = make('button', `${label} ${key.number} · ${key.frame}`);
      button.type = 'button';
      button.title = `Frame ${key.frame} · ${key.easing}`;
      button.setAttribute('aria-label', `Go to ${label.toLowerCase()} key ${key.number}, frame ${key.frame}`);
      button.addEventListener('click', () => jump(key.frame));
      keys.append(button);
    }
  }
  async function place(next) {
    index = next;
    if (!section.open) return;
    const sampled = curve?.samples.find(sample => sample.frame === index);
    if (sampled) {
      curve.current = sampled;
      chart.place(index, sampled);
      return;
    }
    if (pending) return;
    pending = true;
    if (!curve) status.textContent = 'Reading camera…';
    try {
      const info = await read(next, Boolean(curve));
      if (!section.isConnected) return;
      if (!curve) install(info);
      else if (index === next) {
        curve.current = info.current;
        chart.place(index, curve.current);
      }
    } catch (problem) {
      status.textContent = problem.message;
    } finally {
      pending = false;
      if (section.isConnected && index !== next) void place(index);
    }
  }
  section.addEventListener('toggle', () => {
    if (!section.isConnected) return;
    state.open = section.open;
    if (section.open) void place(index);
  });
  select.addEventListener('change', () => {
    state.track = select.value;
    if (curve) draw();
  });
  return { section, place };
}
