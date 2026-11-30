const { app, BrowserWindow, Menu, dialog, protocol, session } = require('electron');
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { isAbsolute, join } = require('node:path');
const bundled = require('./desktop.json');

const scheme = 'riffglass-game';
const page = `${scheme}://local/index.html`;
const privateOrigin = `${scheme}://local`;
const debug = bundled.profile === 'debug';
const smoke = app.commandLine.hasSwitch('smoke-test');
const reportPath = app.commandLine.getSwitchValue('smoke-test');
const override = app.commandLine.getSwitchValue('user-data-dir');
const profileDirectory = override && (debug || smoke) ? override :
  join(app.getPath('appData'), bundled.appId + (debug ? '.debug' : ''));
if (!isAbsolute(profileDirectory) || reportPath && !isAbsolute(reportPath)) app.exit(2);
mkdirSync(profileDirectory, { recursive: true });
app.setPath('userData', profileDirectory);
app.setName(bundled.title);
app.setAppUserModelId(bundled.appId);
app.enableSandbox();
if (!debug) {
  for (const flag of ['remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address']) app.commandLine.removeSwitch(flag);
}
protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true } }]);

let gameWindow;

async function open() {
  const gameSession = smoke ? session.fromPartition('smoke') : session.defaultSession;
  gameSession.setPermissionCheckHandler(() => false);
  gameSession.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  gameSession.webRequest.onBeforeRequest((details, answer) => answer({
    cancel: details.url !== page && !details.url.startsWith(`blob:${privateOrigin}/`),
  }));
  gameSession.on('will-download', (event, item) => {
    const filename = item.getFilename();
    const gameFile = /\.(?:rgsave|take)$/.test(filename) || filename === 'session.inputs.json' || filename === 'run.replay.json';
    if (!gameFile || !item.getURL().startsWith(`blob:${privateOrigin}/`)) {
      event.preventDefault();
    }
  });
  const html = readFileSync(join(__dirname, 'game.html'));
  gameSession.protocol.handle(scheme, request => {
    if (request.url !== page || request.method !== 'GET') return new Response(null, { status: 404 });
    return new Response(html, { headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; script-src '${bundled.scriptHash}'; style-src 'unsafe-inline'; img-src data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      'X-Content-Type-Options': 'nosniff',
    } });
  });
  const view = [
    ...(debug ? [{ role: 'reload' }, { role: 'toggleDevTools' }] : []),
    { role: 'togglefullscreen' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : [{ label: 'Game', submenu: [{ role: 'quit' }] }]),
    { label: 'View', submenu: view },
  ]));
  gameWindow = new BrowserWindow({
    title: bundled.title, width: 1120, height: 860, minWidth: 360, minHeight: 510, show: false,
    backgroundColor: '#151223',
    webPreferences: {
      session: gameSession, sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: debug,
      spellcheck: false,
    },
  });
  const contents = gameWindow.webContents;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', event => event.preventDefault());
  contents.on('will-frame-navigate', event => event.preventDefault());
  contents.on('will-attach-webview', event => event.preventDefault());
  await gameWindow.loadURL(page);
  if (!smoke) {
    gameWindow.show();
    return;
  }
  const observed = await contents.executeJavaScript(`({
    origin: location.origin,
    renderer: document.querySelector('canvas[data-renderer]')?.dataset.renderer,
    nodeExposed: typeof process !== 'undefined' || typeof require !== 'undefined'
  })`);
  const ok = observed.origin === privateOrigin && ['software', 'webgl2'].includes(observed.renderer) && !observed.nodeExposed;
  const result = JSON.stringify({ ok, target: bundled.title, profile: bundled.profile, electron: process.versions.electron, ...observed }) + '\n';
  if (reportPath) {
    writeFileSync(reportPath, result, { flag: 'wx' });
    app.exit(ok ? 0 : 1);
  } else process.stdout.write(result, () => app.exit(ok ? 0 : 1));
}

if (smoke || app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (gameWindow?.isMinimized()) gameWindow.restore();
    gameWindow?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(open).catch(error => {
    if (!smoke) dialog.showErrorBox('Riffglass game could not start', error.message);
    else process.stderr.write(error.message + '\n');
    app.exit(1);
  });
} else app.exit(0);
