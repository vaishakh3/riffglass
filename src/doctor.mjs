// `riffglass doctor`: what this machine can do, what is missing for the rest, and how to add it. The same findings,
// with no source, no environment variables and the home folder written as ~, make the report to attach to a bug.
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { jobHistory } from './mcp/history.mjs';
import { arch, cpus, homedir, platform, release, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { Diagnostic } from './diagnostic.mjs';
import { ffmpegMinimum, ffmpegRelease } from './render-quality.mjs';
import { desktopTargets, electronVersion } from './desktop.mjs';
import { language, loadProject, version } from './project.mjs';

const tidy = text => String(text).split(homedir()).join('~');
const run = (command, flags) => spawnSync(command, flags, { encoding: 'utf8', timeout: 15_000, windowsHide: true });
const least = (found, [major, minor]) => {
  const [a, b] = found.split('.').map(Number);
  return a > major || (a === major && b >= minor);
};

export async function doctor(directory = '.', { chrome, node = process.versions.node, tool = run, browser = true } = {}) {
  const checks = [];
  const add = (name, status, detail, more = {}) => checks.push({ name, status, detail: tidy(detail), ...more });

  add('Node.js', least(node, [22, 0]) ? 'ok' : 'fail', node,
    { needed: 'everything', ...(!least(node, [22, 0]) && { fix: 'Install Node.js 22 or later.' }) });

  // Films: ffmpeg encodes H.264 with AAC sound, ffprobe checks imported media.
  const ffmpeg = tool('ffmpeg', ['-hide_banner', '-version']);
  const needed = 'MP4 films, and importing video, sound and model images. PNG frames and WAV sound work without it.';
  if (ffmpeg.error || ffmpeg.status !== 0) add('ffmpeg', 'missing', 'not on PATH', { needed, fix: `Install FFmpeg ${ffmpegMinimum.join('.')} or later with libx264 and put it on PATH.` });
  else {
    const encoders = tool('ffmpeg', ['-hide_banner', '-encoders']).stdout ?? '';
    const lacking = [['libx264', /\blibx264\b/], ['aac', /^\s*A\S*\s+aac\s/m]].filter(([, pattern]) => !pattern.test(encoders)).map(([name]) => name);
    const muxers = tool('ffmpeg', ['-hide_banner', '-muxers']).stdout ?? '';
    if (!/\bframehash\b/.test(muxers)) lacking.push('the framehash muxer');
    const release = ffmpegRelease(ffmpeg.stdout);
    const old = release !== undefined && !least(release, ffmpegMinimum);
    const wanted = ffmpegMinimum.join('.');
    add('ffmpeg', lacking.length || old ? 'missing' : 'ok',
      (ffmpeg.stdout.split('\n')[0] ?? '').replace(/ Copyright.*/, '') + (old ? `, older than ${wanted}` : '') + (lacking.length ? `, without ${lacking.join(' and ')}` : ''),
      { needed, ...(old ? { fix: `Install FFmpeg ${wanted} or later with libx264 and AAC.` } : lacking.length && { fix: `Install an FFmpeg build that has ${lacking.join(' and ')}.` }) });
  }
  const ffprobe = tool('ffprobe', ['-hide_banner', '-version']);
  add('ffprobe', ffprobe.error || ffprobe.status !== 0 ? 'missing' : 'ok', ffprobe.error || ffprobe.status !== 0 ? 'not on PATH' : (ffprobe.stdout.split('\n')[0] ?? '').replace(/ Copyright.*/, ''),
    { needed: 'Importing video, sound and images.', ...((ffprobe.error || ffprobe.status !== 0) && { fix: 'It ships with FFmpeg; put it on PATH.' }) });

  // WebGL films are drawn by Chrome through Playwright.
  const gpu = 'Films drawn with --renderer webgl. The default software renderer works without it.';
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    add('Chrome for WebGL films', 'missing', 'Playwright is not installed', { needed: gpu, fix: 'Run npm install playwright where Riffglass is installed.' });
  }
  if (chromium) {
    const path = chrome ? resolve(chrome) : chromium.executablePath();
    if (!existsSync(path)) {
      add('Chrome for WebGL films', 'missing', `no browser at ${path}`, { needed: gpu, fix: 'Run npx playwright install chromium, or pass --chrome with the path of an installed Chrome.' });
    } else if (!browser) add('Chrome for WebGL films', 'ok', path, { needed: gpu });
    else {
      let opened;
      try {
        opened = await chromium.launch({ headless: true, executablePath: path, timeout: 30_000 });
        const page = await opened.newPage();
        const card = await page.evaluate(() => {
          const gl = document.createElement('canvas').getContext('webgl2');
          const names = gl?.getExtension('WEBGL_debug_renderer_info');
          return gl ? (names ? gl.getParameter(names.UNMASKED_RENDERER_WEBGL) : 'WebGL2') : null;
        });
        if (card) add('Chrome for WebGL films', 'ok', `Chrome ${opened.version()}, drawing with ${card}`, { needed: gpu });
        else add('Chrome for WebGL films', 'missing', `Chrome ${opened.version()} has no WebGL2`, { needed: gpu, fix: 'Update Chrome or its graphics driver.' });
      } catch (error) {
        add('Chrome for WebGL films', 'missing', `Chrome did not start: ${String(error.message).split('\n')[0]}`,
          { needed: gpu, fix: 'Run npx playwright install --with-deps chromium.' });
      } finally {
        await opened?.close().catch(() => {});
      }
    }
  }

  // Desktop games are packaged around a pinned Electron for this host only.
  const host = `${platform()}-${arch()}`;
  const desktop = 'riffglass package (a desktop game). Web games need nothing more.';
  let packager = true;
  try {
    await import('@electron/packager');
    await import('@electron/fuses');
  } catch { packager = false; }
  if (!desktopTargets[host]) add('Desktop packaging', 'missing', `${host} is not offered (${Object.keys(desktopTargets).join(', ')} are)`, { needed: desktop });
  else if (!least(node, [22, 12])) add('Desktop packaging', 'missing', `needs Node.js 22.12 or later, this is ${node}`, { needed: desktop, fix: 'Update Node.js.' });
  else if (!packager) add('Desktop packaging', 'missing', 'the Electron packager is not installed', { needed: desktop, fix: 'Run npm install @electron/packager @electron/fuses where Riffglass is installed.' });
  else add('Desktop packaging', 'ok', `${host}, Electron ${electronVersion} (downloaded on first use)`, { needed: desktop });

  // The project in this folder, when there is one.
  const root = resolve(directory);
  if (!existsSync(join(root, 'riffglass.json'))) add('Project', 'none', 'no riffglass.json in this folder', { fix: 'Run riffglass init to start one.' });
  else {
    try {
      const project = loadProject(root);
      const kinds = {};
      for (const item of project.program.exports.values()) kinds[item.type] = (kinds[item.type] ?? 0) + 1;
      add('Project', 'ok', `compiles; ${Object.entries(kinds).map(([kind, count]) => `${count} ${kind}`).join(', ') || 'no exports'}`);
    } catch (error) {
      const found = error instanceof Diagnostic ? `${error.code}: ${error.message}` : String(error.message);
      add('Project', 'fail', found.split('\n')[0], { fix: 'Run riffglass check for the full message.' });
    }
  }

  // The last few jobs that did not finish, as Studio and MCP recorded them: what was asked and the error, not the files.
  let jobs = [];
  try {
    // The history is read under the folder's real path, as Studio and MCP wrote it; on macOS a temporary folder is reached through a link.
    jobs = jobHistory(realpathSync(root)).list().filter(job => ['failed', 'interrupted'].includes(job.status)).slice(0, 5)
      .map(({ kind, target, status, createdAt, finishedAt, diagnostic }) => ({ kind, ...(target && { target }), status, createdAt, ...(finishedAt && { finishedAt }),
        ...(diagnostic && { diagnostic: { code: diagnostic.code, message: tidy(diagnostic.message).slice(0, 2000),
          ...(diagnostic.location && { location: { file: diagnostic.location.file, line: diagnostic.location.line, column: diagnostic.location.column } }) } }) }));
  } catch {
    // A job folder that cannot be read leaves the list empty.
  }

  return {
    format: 'riffglass.doctor/1', riffglass: version, language, ...(jobs.length && { jobs }),
    host: { platform: platform(), arch: arch(), release: release(), cpu: cpus()[0]?.model, cores: cpus().length, memoryGiB: Math.round(totalmem() / 2 ** 30) },
    ok: checks.every(check => check.status !== 'fail'), checks,
  };
}

export function doctorText(report) {
  const mark = { ok: 'ok     ', missing: 'missing', fail: 'FAILED ', none: '—      ' };
  const lines = [`Riffglass ${report.riffglass} on ${report.host.platform} ${report.host.arch} (${report.host.release})`, ''];
  for (const check of report.checks) {
    lines.push(`${mark[check.status]}  ${check.name}: ${check.detail}`);
    if (check.status !== 'ok' && check.needed) lines.push(`         Needed for: ${check.needed}`);
    if (check.fix) lines.push(`         ${check.fix}`);
  }
  if (report.jobs) {
    lines.push('', 'Recent jobs that did not finish:');
    for (const { kind, target, status, finishedAt, createdAt, diagnostic } of report.jobs) {
      lines.push(`  ${finishedAt ?? createdAt}  ${kind}${target ? ` ${target}` : ''}  ${status}${diagnostic ? `  ${diagnostic.code}: ${diagnostic.message.split('\n')[0]}` : ''}`);
    }
  }
  const missing = report.checks.filter(check => check.status === 'missing').length;
  lines.push('', !report.ok ? 'Something Riffglass needs is broken; see FAILED above.' :
    missing ? `Riffglass works here. ${missing} optional ${missing === 1 ? 'part is' : 'parts are'} missing.` : 'Everything Riffglass can use is here.');
  return lines.join('\n');
}
