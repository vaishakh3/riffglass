const get = id => document.getElementById(id);
const canvas = get('stage'), video = get('video'), mode = get('mode');
const transport = get('transport'), status = get('status');
const play = get('toggle'), frame = get('frame'), smile = get('smile'), mute = get('sound');

// Both movie editions and the live stage share this clock. Only the
// captioned editor export adds controls, a live region and a text track.
function timedCaptions(cues, line, duration) {
  if (!Array.isArray(cues) || !cues.length || cues.length > 24 || !cues.every((c, i) =>
    Number.isInteger(c?.start) && Number.isInteger(c.end) && c.start >= (i ? cues[i - 1].end : 0) &&
    c.end > c.start && c.end <= duration * 1000 && typeof c.text === 'string' && c.text.trim()) ||
    cues.map(c => c.text).join(' ').replace(/ +/g, ' ') !== line.replace(/ +/g, ' ')) {
    throw Error('Invalid captions for this line.');
  }
  const cue = document.createElement('p');
  cue.id = 'cue';
  cue.setAttribute('role', 'status');
  cue.setAttribute('aria-atomic', 'true');
  status.after(cue);
  const button = document.createElement('button');
  button.id = 'cc';
  button.textContent = 'CC';
  button.title = 'Captions';
  button.setAttribute('aria-label', 'Captions');
  button.setAttribute('aria-controls', cue.id);
  get('current').after(button);
  for (const media of [video, canvas]) media.setAttribute('aria-describedby', 'line');
  get('clock').setAttribute('aria-live', 'off');

  // Keep standard movie cues available to the browser. The shared visible
  // region also works with canvas, and avoids a second copy over the video.
  const track = typeof VTTCue === 'function'
    ? video.addTextTrack?.('captions', 'Spoken line', document.documentElement.lang) : null;
  if (track) {
    track.mode = 'hidden';
    for (const c of cues) track.addCue(new VTTCue(c.start / 1000, c.end / 1000, c.text));
    // A media cue can change before the next animation frame. Queued movie
    // events must never overwrite a live or paused seek.
    track.oncuechange = () => {
      if (!video.hidden && !video.paused && !video.seeking) update(video.currentTime);
    };
  }
  let enabled = true, cursor = 0;
  function update(time) {
    cursor = time;
    const native = !video.hidden && track?.mode === 'showing';
    const active = cues.find(c => time >= c.start / 1000 && time < c.end / 1000);
    const text = enabled && !native && active ? active.text : '';
    if (cue.textContent !== text) cue.textContent = text;
  }
  button.setAttribute('aria-pressed', 'true');
  button.onclick = () => {
    enabled = !enabled;
    button.setAttribute('aria-pressed', String(enabled));
    if (track) track.mode = enabled ? 'hidden' : 'disabled';
    update(cursor);
  };
  return update;
}

async function start() {
  const response = await fetch('./config.json');
  if (!response.ok) throw Error('Missing performance configuration.');
  const config = await response.json();
  const { fps, count, line, proxy, performer = 'mira', voiceLabel = 'Synthetic voice' } = config;
  // A fitted portrait uses Mira's rig. Keep the credited identity separate.
  const id = config.portraitId;
  const displayName = config.displayName ?? (
    typeof id === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(id)
      ? id[0].toUpperCase() + id.slice(1)
      : performer === 'ines' ? 'Inés' : 'Mira'
  );
  document.title = displayName + ' • Riffglass';
  get('name').textContent = displayName;
  if (get('voice')) get('voice').textContent = voiceLabel;
  canvas.setAttribute('aria-label', displayName + ' speaking to camera');
  video.setAttribute('aria-label', displayName + ' speaking to camera, rendered video');
  const last = count - 1, duration = count / fps;
  get('line').textContent = '“' + line + '”';
  const caption = config.captions === undefined ? null : timedCaptions(config.captions, line, duration);
  frame.max = last;

  const moments = document.querySelectorAll('[data-cue]');
  let live, usingVideo = false, hasVideo = false, playing = false, muted = false, resumeSeek = false;
  let cursor = 0, shown = -1, weight, animation, serial = 0;
  const index = () => Math.max(0, Math.min(last, Math.floor(cursor * fps + 1e-8)));
  function paint() {
    const i = index(), amplitude = smile.valueAsNumber / 100;
    if (i !== shown || amplitude !== weight) {
      if (!usingVideo) live.paint(i, amplitude);
      shown = i;
      weight = amplitude;
      frame.value = i;
      for (const button of moments) {
        button.setAttribute('aria-pressed', String(Number(button.dataset.cue) === i));
      }
      get('amount').textContent = smile.value + '%';
      get('current').textContent = 'Frame ' + String(i).padStart(3, '0');
      frame.setAttribute('aria-valuetext', 'Frame ' + i + ' of ' + last);
    }
    caption?.(cursor);
    get('clock').textContent = cursor.toFixed(2) + ' s';
    get('back').disabled = i === 0;
    get('forward').disabled = i === last;
    mode.textContent = usingVideo ? 'Open live 3D' : amplitude === 1 ? 'Use rendered video' : 'Reset smile and use rendered video';
  }
  function time() {
    return Math.min(duration, usingVideo ? video.currentTime : live.time(cursor));
  }
  function pause() {
    serial++;
    cancelAnimationFrame(animation);
    if (playing) cursor = time();
    playing = false;
    if (usingVideo) video.pause();
    else live?.pause();
    play.textContent = cursor >= duration ? 'Replay' : 'Play';
  }
  function tick() {
    if (!playing) return;
    cursor = time();
    paint();
    // A rounded media clock can reach 5.000 just before the browser ends
    // playback. Pausing there suppresses the final 'ended' event in Chromium.
    if (cursor < duration) animation = requestAnimationFrame(tick);
    else if (!usingVideo) pause();
  }
  async function begin() {
    const token = ++serial;
    if (cursor >= duration) seek(0);
    playing = true;
    play.textContent = 'Pause';
    try {
      if (usingVideo) await video.play();
      else await live.play(cursor, muted);
      if (token === serial) animation = requestAnimationFrame(tick);
    } catch (error) {
      if (token !== serial) return;
      pause();
      failure(error);
    }
  }
  function seek(i) {
    cursor = Math.min(last, Math.max(0, i)) / fps;
    // Seek just inside the frame to avoid rounding into the previous one.
    if (usingVideo) video.currentTime = cursor + .0001;
    play.textContent = 'Play';
    paint();
  }
  function step(delta) {
    pause();
    seek(shown + delta);
  }
  function showVideo() {
    pause();
    resumeSeek = false;
    usingVideo = true;
    shown = -1;
    smile.value = 100;
    video.hidden = false;
    canvas.hidden = true;
    get('path').textContent = comparing ? selected.label : 'Rendered video';
    video.setAttribute('aria-label', displayName + ' speaking to camera, ' + get('path').textContent.toLowerCase());
    document.querySelector('.hint').textContent = 'Changing the smile opens the live 3D portrait at this frame.';
    seek(index());
    status.hidden = true;
    transport.disabled = mode.disabled = false;
    mode.hidden = liveUnavailable;
    syncEdition();
  }
  function liveFailed(error) {
    liveUnavailable = true;
    if (!hasVideo) return failure(error);
    if (!usingVideo || transport.disabled) showVideo();
    smile.disabled = mode.hidden = true;
    document.querySelector('.hint').textContent = 'Smile unavailable. ' + error.message;
    if (document.activeElement === document.body) play.focus();
  }
  async function showLive() {
    pause();
    resumeSeek = false;
    const target = index(), focused = document.activeElement;
    status.textContent = 'Opening the live portrait…';
    status.hidden = false;
    transport.disabled = mode.disabled = true;
    syncEdition();
    try {
      if (!live) {
        const { openLive } = await import('./live.mjs');
        live = await openLive(canvas, config);
      }
      usingVideo = false;
      video.hidden = true;
      canvas.hidden = false;
      shown = -1;
      get('path').textContent = 'Live WebGL2 portrait';
      document.querySelector('.hint').textContent = 'Move the smile slider during the last second. The eyes and mouth change together.';
      seek(target);
      status.hidden = true;
      transport.disabled = mode.disabled = false;
      mode.hidden = !hasVideo;
      syncEdition();
      // Disabling the transport during module loading can move keyboard focus
      // to the body. Restore it only if the viewer has not moved elsewhere.
      if (document.activeElement === document.body && (focused === smile || focused === mode)) focused.focus();
      performance.mark(performer + '-ready');
    } catch (error) {
      liveFailed(error);
    }
  }
  mode.onclick = () => usingVideo ? showLive() : showVideo();
  play.onclick = () => {
    if (playing) { pause(); paint(); }
    else begin();
  };
  get('back').onclick = () => step(-1);
  get('forward').onclick = () => step(1);
  // A review button always pauses. A scrub can resume on release.
  for (const button of moments) {
    button.onclick = () => {
      resumeSeek = false;
      pause();
      seek(Number(button.dataset.cue));
    };
  }
  frame.oninput = () => {
    resumeSeek ||= playing;
    pause();
    seek(frame.valueAsNumber);
  };
  frame.onchange = () => {
    if (resumeSeek) begin();
    resumeSeek = false;
  };
  smile.oninput = () => {
    if (usingVideo) {
      pause();
      get('amount').textContent = smile.value + '%';
      document.querySelector('.hint').textContent = 'Release to open the live 3D portrait.';
    } else paint();
  };
  smile.onchange = () => {
    if (usingVideo && smile.valueAsNumber !== 100) showLive();
    else if (usingVideo) showVideo();
  };
  mute.onclick = () => {
    muted = !muted;
    mute.textContent = muted ? 'Unmute' : 'Mute';
    mute.setAttribute('aria-pressed', String(muted));
    video.muted = muted;
    live?.mute(muted);
  };
  document.addEventListener('keydown', event => {
    if (transport.disabled || event.ctrlKey || event.altKey || event.metaKey || event.target.matches('input, button, select')) return;
    if (event.code === 'Space') {
      event.preventDefault();
      if (!event.repeat) play.click();
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      step(event.key === 'ArrowRight' ? 1 : -1);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && playing) { pause(); paint(); }
  });
  canvas.addEventListener('webglcontextlost', () => {
    if (!usingVideo) pause();
    liveFailed(Error('Graphics context lost. Reload the page to continue.'));
  });
  video.onended = () => {
    // An ended event left in the queue by a previous play must not stop a seek.
    if (usingVideo && playing && video.ended) {
      pause();
      cursor = duration;
      play.textContent = 'Replay';
      paint();
    }
  };
  // The source URLs are fixed by the packer. Only load the selected movie.
  // A verified Blob keeps later range reads on the same bytes we checked.
  const edition = get('edition'), warning = get('warning');
  const versions = new Map();
  const comparing = Object.hasOwn(config, 'studio');
  let selected, objectUrl, liveUnavailable = false;
  function warn(label, message) {
    warning.textContent = label + ' unavailable. ' + message;
    warning.hidden = false;
  }
  function add(id, descriptor) {
    const label = id === 'studio' ? 'Studio render' : 'Native render';
    const { src, width, height, sha256 } = descriptor ?? {};
    const legacy = !comparing && id === 'native' && sha256 === undefined;
    if (src !== id + '.mp4' || !legacy && (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) ||
        !Number.isInteger(width) || width < 72 || width > 2160 || width % 18 || height !== width / 9 * 16) {
      warn(label, 'Invalid movie details.');
      return;
    }
    if (!video.canPlayType('video/mp4')) return warn(label, 'This browser cannot play MP4.');
    versions.set(id, { id, label, src, width, height, sha256 });
  }
  if (comparing) add('studio', config.studio);
  if (proxy !== undefined) add('native', { src: proxy, width: 432, height: 768, sha256: config.proxySha256 });

  function syncEdition() {
    edition.hidden = versions.size < 2 || !usingVideo;
    edition.disabled = transport.disabled;
    if (selected) edition.value = selected.id;
  }
  function dropMovie() {
    video.onerror = video.onloadeddata = null;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = undefined;
  }
  async function checkedMovie(movie) {
    if (!movie.sha256) return movie.src; // Legacy native-only pack
    if (!globalThis.crypto?.subtle) throw Error('Use HTTPS or localhost for movie verification.');
    const signal = AbortSignal.timeout(30000);
    const file = await fetch('./' + movie.src, { signal, redirect: 'error' });
    if (!file.ok) throw Error('Movie file missing.');
    const bytes = await file.arrayBuffer();
    const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    if (Array.from(sum, x => x.toString(16).padStart(2, '0')).join('') !== movie.sha256) {
      throw Error('Movie checksum mismatch.');
    }
    objectUrl = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
    return objectUrl;
  }
  function decode(movie, url) {
    return new Promise((resolve, reject) => {
      let timer;
      const finish = error => {
        if (timer !== undefined) clearTimeout(timer);
        video.onerror = video.onloadeddata = null;
        if (error) reject(error);
        else resolve();
      };
      video.onloadeddata = () => {
        if (!(Math.abs(video.duration - duration) < .05)) return finish(Error('Wrong running time.'));
        if (movie.sha256 && (video.videoWidth !== movie.width || video.videoHeight !== movie.height)) {
          return finish(Error('Wrong movie dimensions.'));
        }
        finish();
      };
      video.onerror = () => finish(Error('Movie could not be decoded.'));
      if (movie.sha256) timer = setTimeout(video.onerror, 30000);
      video.src = url;
    });
  }
  async function switchMovie(movie) {
    const focused = document.activeElement;
    pause();
    resumeSeek = false;
    hasVideo = false;
    edition.disabled = transport.disabled = mode.disabled = true;
    status.hidden = false;
    status.textContent = 'Opening the movie…';
    while (movie) {
      dropMovie();
      try {
        await decode(movie, await checkedMovie(movie));
        break;
      } catch (error) {
        warn(movie.label, error.message);
        versions.delete(movie.id);
        movie = versions.values().next().value;
      }
    }
    if (!movie) {
      dropMovie();
      edition.hidden = mode.hidden = true;
      if (liveUnavailable) throw Error('No working playback option.');
      return showLive();
    }
    selected = movie;
    hasVideo = true;
    video.onerror = () => {
      warn(movie.label, 'Playback stopped.');
      versions.delete(movie.id);
      if (usingVideo) switchMovie(versions.values().next().value).catch(failure);
      else {
        hasVideo = false;
        mode.hidden = true;
        dropMovie();
      }
    };
    showVideo();
    if (focused === edition && document.activeElement === document.body) {
      (edition.hidden ? play : edition).focus();
    }
    performance.mark(performer + '-video-ready');
  }
  edition.onchange = () => {
    const next = versions.get(edition.value);
    if (usingVideo && !edition.disabled && next && next !== selected) switchMovie(next).catch(failure);
  };
  if (versions.size) await switchMovie(versions.values().next().value);
  else await showLive();
}

function failure(error) {
  transport.disabled = mode.disabled = true;
  status.hidden = false;
  status.classList.add('error');
  status.textContent = 'Preview unavailable. ' + error.message;
}
start().catch(failure);
