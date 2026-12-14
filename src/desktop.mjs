import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { constants, copyFileSync, createWriteStream, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { Diagnostic } from './diagnostic.mjs';
import { fileMetadata } from './file-metadata.mjs';
import { fileInside, hash, json, parseJson, version } from './project.mjs';
import { webPackage } from './web.mjs';
import { copyrightLine, creditsFile } from './credits.mjs';

export const electronVersion = '45.5.0';
export const desktopTargets = {
  'darwin-arm64': '00d345b061064de7e6e2c02bec7ffa1adb7ef488fe4b673bd8ad3e059a182245',
  'win32-x64': '20155c8b8aa5b1f575f3757bdf21490e0bac2f19a65a26ce9ba99bcf9f2c69bd',
  'linux-x64': '36b44cd0c3d355ee74557bea2353e4539f96e1a09733a52a052bd093134a6142',
};
const runner = readFileSync(new URL('./desktop/main.cjs', import.meta.url));
const builder = readFileSync(new URL(import.meta.url));
const dependencies = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).optionalDependencies;
const packagingTools = { packager: dependencies['@electron/packager'], fuses: dependencies['@electron/fuses'] };
const archiveLimit = 256 * 1024 * 1024;

function command(executable, args) {
  const result = spawnSync(executable, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 1024 * 1024 });
  if (result.error || result.status !== 0) {
    const detail = result.error?.message ?? result.stderr.trim();
    throw new Diagnostic('RG427', `Desktop packaging could not run ${executable}.`, undefined, detail ? [detail.slice(0, 2000)] : []);
  }
}

function metadataOrMissing(filename, size) {
  try { return fileMetadata(filename, size); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

// A connection can close partway through the release download. Each
// attempt starts from byte zero. Keep one deadline for the whole transfer.
async function downloadRuntime(url, temporary) {
  const signal = AbortSignal.timeout(180_000);
  for (let attempt = 0; ; attempt++) {
    let server = false;
    try {
      const response = await fetch(url, { signal });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        server = [408, 500, 502, 503, 504].includes(response.status);
        throw new Diagnostic('RG427', `Could not fetch the pinned Electron runtime (HTTP ${response.status}).`);
      }
      let size = 0;
      const bound = new Transform({
        transform(chunk, _encoding, callback) {
          size += chunk.length;
          callback(size > archiveLimit ? new Diagnostic('RG427', 'Desktop runtime archive exceeds 256 MiB.') : null, chunk);
        },
      });
      await pipeline(response.body, bound, createWriteStream(temporary, { flags: 'wx' }));
      return;
    } catch (error) {
      const code = error.cause?.code ?? error.code;
      const network = ['EAI_AGAIN', 'ECONNRESET', 'ETIMEDOUT', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT',
        'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(code);
      if (attempt >= 2 || signal.aborted || !(network || server)) throw error;
      rmSync(temporary, { force: true });
      await delay(250 * 2 ** attempt, undefined, { signal });
    }
  }
}

export async function runtimeArchive(project, platform, pin, { runtime, offline }) {
  const name = `electron-v${electronVersion}-${platform}.zip`;
  const cached = fileInside(project.root, `build/_desktop/runtime/${name}`, { write: true });
  if (metadataOrMissing(cached)?.sha256 === pin) return cached;
  if (!runtime && offline) {
    throw new Diagnostic('RG427', `The verified desktop runtime ${name} is missing. Run package online once or pass --runtime with the official ZIP.`);
  }
  const temporary = `${cached}.${randomUUID()}.tmp`;
  try {
    if (runtime) copyFileSync(resolve(runtime), temporary, constants.COPYFILE_EXCL);
    else {
      const url = `https://github.com/electron/electron/releases/download/v${electronVersion}/${name}`;
      await downloadRuntime(url, temporary);
    }
    const info = fileMetadata(temporary);
    if (info?.sha256 !== pin) throw new Diagnostic('RG427', `The supplied runtime does not match the published SHA-256 for ${name}.`);
    renameSync(temporary, cached);
    return cached;
  } catch (error) {
    if (error.code === 'RG427') throw error;
    throw new Diagnostic('RG427', `Could not prepare ${name}.`, undefined, [error.message]);
  } finally { rmSync(temporary, { force: true }); }
}

function identity(manifest, item) {
  if (manifest.desktop !== undefined && (!manifest.desktop || typeof manifest.desktop !== 'object' || Array.isArray(manifest.desktop))) {
    throw new Diagnostic('RG427', 'desktop in riffglass.json needs an object with optional id and version fields.');
  }
  const { id, version: appVersion = version } = manifest.desktop ?? {};
  const namespace = id ?? `dev.riffglass.p${hash(String(manifest.name ?? manifest.entry)).slice(0, 16)}`;
  if (typeof namespace !== 'string' || namespace.length > 120 ||
      !/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*){2,}$/.test(namespace)) {
    throw new Diagnostic('RG427', 'desktop.id in riffglass.json needs a lowercase reverse-DNS name such as studio.example.arcade.');
  }
  if (typeof appVersion !== 'string' || !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(appVersion) ||
      appVersion.split('.').some(part => Number(part) > 65535 || String(Number(part)) !== part)) {
    throw new Diagnostic('RG427', 'desktop.version in riffglass.json needs three decimal components from 0 to 65535.');
  }
  return { appId: `${namespace}.g${hash(item.id).slice(0, 12)}`, appVersion };
}

export async function packageDesktop(project, item, { profile = 'release', runtime, offline = false } = {}) {
  if (item.type !== 'Game') throw new Diagnostic('RG404', 'Choose a game export for desktop packaging.');
  const platform = `${process.platform}-${process.arch}`;
  const pin = desktopTargets[platform];
  if (!pin) throw new Diagnostic('RG427', 'Build macOS arm64, Windows x64 and Linux x64 desktop packages on their respective hosts.');
  if (!['release', 'debug'].includes(profile)) throw new Diagnostic('RG427', 'Choose the release or debug desktop profile.');
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || major === 22 && minor < 12) throw new Diagnostic('RG427', 'Desktop packaging needs Node.js 22.12 or later.');

  const plan = project.game(item.name);
  const { appId, appVersion } = identity(project.manifest, item);
  const companyName = (typeof project.manifest.name === 'string' && project.manifest.name.trim()) || 'Riffglass';
  const stem = item.name.slice(0, 64);
  const name = /^(?:aux|con|nul|prn|com[1-9]|lpt[1-9])$/i.test(stem) ? `Riffglass-${stem}` : stem;
  const title = profile === 'debug' ? `${item.name} Debug` : item.name;
  const folder = `${name}-${platform}`;
  const linux = process.platform === 'linux';
  const executable = process.platform === 'darwin' ? `${name}.app/Contents/MacOS/${name}` : `${folder}/${name}${linux ? '' : '.exe'}`;
  const destination = `build/desktop/${item.path.slice(0, -5)}.${platform}.${profile}`;
  // A Linux package is a gzipped tar, which keeps the executable bits a ZIP written by tar would drop.
  const output = `${destination}.${linux ? 'tar.gz' : 'zip'}`;
  const manifest = `${destination}.manifest.json`;
  const credits = creditsFile(item.name, plan.legal, project.packages.map(({ name, version, license }) => ({ name, version, license })));
  const fingerprint = hash(JSON.stringify([plan.fingerprint, appId, appVersion, companyName, profile, pin, hash(runner), hash(builder), packagingTools, ...(credits ? [hash(credits)] : [])]));
  const result = { target: item.name, platform, profile, electron: electronVersion, appId, appVersion, output, manifest, executable, fingerprint };
  try {
    const saved = parseJson(project.read(manifest, 64_000), manifest);
    if (saved.fingerprint === fingerprint && Number.isSafeInteger(saved.archive?.size)) {
      const actual = fileMetadata(fileInside(project.root, output), saved.archive.size);
      if (actual?.sha256 === saved.archive.sha256) return { ...result, sha256: actual.sha256, bytes: actual.size, cached: true };
    }
  } catch (error) {
    if (!['RG401', 'RG402', 'RG403', 'ENOENT'].includes(error.code)) throw error;
  }

  let packager;
  let fuses;
  try {
    ({ packager } = await import('@electron/packager'));
    fuses = await import('@electron/fuses');
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    throw new Diagnostic('RG427', 'Install Riffglass with its optional Electron packaging dependencies to use package.');
  }
  const zip = await runtimeArchive(project, platform, pin, { runtime, offline });
  const work = mkdtempSync(join(tmpdir(), 'riffglass-desktop-'));
  const filename = fileInside(project.root, output, { write: true });
  const temporary = `${filename}.${randomUUID()}.tmp.${linux ? 'tar.gz' : 'zip'}`;
  try {
    const source = join(work, 'game');
    mkdirSync(source);
    const html = webPackage(plan, copyrightLine(plan.legal)).replaceAll('\r\n', '\n');
    const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1];
    if (!script) throw new Diagnostic('RG427', 'The packaged player is missing its boot script.');
    const scriptHash = 'sha256-' + createHash('sha256').update(script).digest('base64');
    writeFileSync(join(source, 'game.html'), html);
    writeFileSync(join(source, 'main.cjs'), runner);
    writeFileSync(join(source, 'desktop.json'), json({ appId, profile, scriptHash, title }));
    writeFileSync(join(source, 'package.json'), json({ name: name.toLowerCase(), productName: name, version: appVersion, main: 'main.cjs' }));
    const [built] = await packager({
      dir: source, out: join(work, 'out'), tmpdir: work, name, platform: process.platform, arch: process.arch,
      electronVersion, electronZipDir: dirname(zip), asar: true, prune: false, quiet: true, appBundleId: appId,
      appVersion, executableName: name,
      ...(process.platform === 'win32' && { win32metadata: { CompanyName: companyName, ProductName: title } }),
    });
    const mac = process.platform === 'darwin';
    const native = mac ? join(built, `${name}.app`) : join(built, linux ? name : `${name}.exe`);
    const { flipFuses, FuseVersion, FuseV1Options: fuse } = fuses;
    await flipFuses(native, {
      version: FuseVersion.V1,
      resetAdHocDarwinSignature: mac,
      [fuse.RunAsNode]: false,
      [fuse.EnableNodeOptionsEnvironmentVariable]: false,
      [fuse.EnableNodeCliInspectArguments]: profile === 'debug',
      [fuse.OnlyLoadAppFromAsar]: true,
      [fuse.EnableEmbeddedAsarIntegrityValidation]: true,
      [fuse.GrantFileProtocolExtraPrivileges]: false,
    });
    if (credits) writeFileSync(join(built, 'CREDITS.txt'), credits);
    if (mac) {
      for (const license of ['LICENSE', 'LICENSES.chromium.html', ...(credits ? ['CREDITS.txt'] : [])]) {
        copyFileSync(join(built, license), join(native, 'Contents', 'Resources', license));
      }
      command('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', '--timestamp=none', native]);
      command('/usr/bin/codesign', ['--verify', '--deep', '--strict', native]);
      command('/usr/bin/ditto', ['-c', '-k', '--keepParent', native, temporary]);
    } else if (linux) command('tar', ['-czf', temporary, '-C', dirname(built), basename(built)]);
    else command('tar.exe', ['-a', '-cf', temporary, '-C', dirname(built), basename(built)]);
    const archive = fileMetadata(temporary);
    if (!archive?.size) throw new Diagnostic('RG427', 'Desktop packaging produced an empty archive.');
    renameSync(temporary, filename);
    project.write(manifest, json({
      format: 'riffglass.desktop/1', ...result, game: plan.fingerprint, runtimeSha256: pin, packagingTools, archive,
      signing: mac ? 'ad-hoc' : 'unsigned', inputs: plan.inputs,
    }));
    return { ...result, sha256: archive.sha256, bytes: archive.size, cached: false };
  } catch (error) {
    if (error.code === 'RG427') throw error;
    throw new Diagnostic('RG427', 'Desktop packaging failed.', undefined, [error.message]);
  } finally {
    rmSync(temporary, { force: true });
    rmSync(work, { recursive: true, force: true, maxRetries: 4 });
  }
}
