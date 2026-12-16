const get = id => document.getElementById(id);
const canvas = get('stage'), video = get('video'), mode = get('mode');
const transport = get('transport'), status = get('status');
const play = get('toggle'), frame = get('frame'), smile = get('smile'), mute = get('sound');

async function start() {
  const response = await fetch('./config.json');
  if (!response.ok) throw Error('Missing performance configuration.');
  const config = await response.json();
  const { fps, count, line, proxy, performer = 'mira', voiceLabel = 'Synthetic voice' } = config;
  const displayName = config.displayName ?? (performer === 'ines' ? 'Inés' : 'Mira');
  document.title = displayName + ' • Riffglass';
  get('name').textContent = displayName;
  if (get('voice')) get('voice').textContent = voiceLabel;
  canvas.setAttribute('aria-label', displayName + ' speaking to camera');
  video.setAttribute('aria-label', displayName + ' speaking to camera, rendered video');
  const last = count - 1, duration = count / fps;
  get('line').textContent = '“' + line + '”';
  frame.max = last;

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
      get('amount').textContent = smile.value + '%';
      get('current').textContent = 'Frame ' + String(i).padStart(3, '0');
      frame.setAttribute('aria-valuetext', 'Frame ' + i + ' of ' + last);
    }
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
    get('path').textContent = 'Rendered video';
    document.querySelector('.hint').textContent = 'Changing the smile opens the live 3D portrait at this frame.';
    seek(index());
    status.hidden = true;
    transport.disabled = mode.disabled = false;
    mode.hidden = false;
  }
  function liveFailed(error) {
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
    if (transport.disabled || event.ctrlKey || event.altKey || event.metaKey || event.target.matches('input, button')) return;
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
  if (proxy && video.canPlayType('video/mp4')) {
    hasVideo = await new Promise(done => {
      video.onloadeddata = () => done(Math.abs(video.duration - duration) < .05);
      video.onerror = () => done(false);
      video.src = proxy;
    });
  }
  if (hasVideo) {
    video.onerror = () => {
      hasVideo = false;
      mode.hidden = true;
      if (usingVideo) showLive();
    };
    showVideo();
    performance.mark(performer + '-video-ready');
  } else await showLive();
}

function failure(error) {
  transport.disabled = mode.disabled = true;
  status.hidden = false;
  status.classList.add('error');
  status.textContent = 'Preview unavailable. ' + error.message;
}
start().catch(failure);
