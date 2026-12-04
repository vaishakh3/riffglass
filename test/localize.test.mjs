import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { build } from '../src/jobs.mjs';
import { recordAuthoredGame } from '../src/game-recording.mjs';
import { parseMessage } from '../src/messages.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const source = (extra = '') => `
message Guide() = "Arrow keys move. Collect every gem."
message Gems(count: Int) = "{count, plural, =0 {No gems} one {# gem} other {# gems}}"
message Score(points: Float, who: String) = "{who}: {points:1} pts {{best}}"
record State(x: Int)
system step(s: State, keys: GridInput) -> State { return State(s.x + 1) }
fn draw(s: State) -> List<Tile> { return [tile(s.x % 4, 0, "#caff69")] }
fn hud(s: State) -> List<HudItem> {
    return [hudText(Gems(s.x), 0.02, 0.02), hudText(Score(1234.56, "Ada"), 0.02, 0.2), hudText("v1", 0.02, 0.4)]
}
${extra}
game Hoard { width = 4 height = 2 tickRate = 10 initial = State(0) step = step draw = draw hud = hud instructions = Guide() }
export Hoard to "play/hoard.html"
`;

const polish = {
  messages: {
    Guide: 'Strzałki poruszają. Zbierz wszystkie klejnoty.',
    Gems: '{count, plural, =0 {Brak klejnotów} one {# klejnot} few {# klejnoty} many {# klejnotów} other {# klejnotu}}',
    Score: '{who}: {points:1} pkt {{rekord}}',
  },
  ui: { play: 'Graj', continue: 'Dalej', settings: 'Ustawienia', paused: 'Pauza', music: 'Muzyka', done: 'Gotowe', language: 'Język' },
};

function project(t, text, locales = {}) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-localize-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'game');
  writeFileSync(join(root, 'main.rg'), text);
  if (Object.keys(locales).length) mkdirSync(join(root, 'locales'));
  for (const [name, value] of Object.entries(locales)) {
    writeFileSync(join(root, 'locales', `${name}.json`), typeof value === 'string' ? value : JSON.stringify(value));
  }
  return { root, load: () => loadProject(root) };
}

test('words messages with values, decimals and plural choices in the source language', t => {
  const plan = project(t, source()).load().game('Hoard');
  assert.equal(plan.value.instructions, 'Arrow keys move. Collect every gem.');
  const world = core.makeAuthoredGame(plan.value, plan.evaluator);
  const texts = () => world.snapshot().hud.map(item => item.text);
  assert.deepEqual(texts(), ['No gems', 'Ada: 1,234.6 pts {best}', 'v1']);
  world.step({});
  assert.equal(texts()[0], '1 gem');
  world.step({});
  assert.equal(texts()[0], '2 gems');
  assert.deepEqual(world.snapshot().hud[0].message, { message: 'main.rg#Gems', values: [2] });
  assert.equal(world.snapshot().hud[2].message, undefined, 'plain strings stay plain');
});

test('refuses malformed templates, unknown values and misuse of Text', t => {
  const numbers = new Map([['n', 'Int'], ['f', 'Float'], ['s', 'String']]);
  for (const [template, problem] of [
    ['{missing}', /Unknown value missing/], ['{n', /Unclosed/], ['a } b', /Unmatched }/], ['{s:2}', /Decimals/], ['{f:12}', /Decimals/],
    ['{f, plural, other {x}}', /Int value/], ['{n, select, other {x}}', /plural/], ['{n, plural, one {x}}', /other choice/],
    ['{n, plural, some {x} other {y}}', /Plural choices/], ['{n, plural, one {x} one {y} other {z}}', /Plural choices/], ['{}', /Expected a name/],
    ['x'.repeat(401), /400 characters/],
  ]) assert.throws(() => parseMessage(template, numbers), problem, template);
  assert.deepEqual(parseMessage('{n, plural, one {# of {s}} other {#}}', numbers), [
    { name: 'n', plural: { one: [{ name: 'n' }, { text: ' of ' }, { name: 's' }], other: [{ name: 'n' }] } },
  ]);
  const fails = (extra, code, message) => assert.throws(() => project(t, source(extra)).load().game('Hoard'), code ? { code, message } : message, extra);
  fails('message Bad(count: Int) = "{total}"', 'RG203', /Unknown value total/);
  fails('message Bad(on: Bool) = "x"', 'RG203', /Int, Float and String/);
  fails('message Bad(n: Int = 1) = "x"', 'RG203', /Defaults/);
  fails('const Joined: String = Gems(1)', 'RG204', /Expected String, found Text/);
  fails('fn joined() -> String { return "a" + Gems(1) }', undefined, /cannot combine String and Text/);
});

test('checks locale files against the messages and reports what each leaves out', t => {
  const { root, load } = project(t, source(), { pl: polish, 'pt-BR': { name: 'Português', messages: { Guide: 'Setas movem.' } } });
  const loaded = load();
  const plan = loaded.game('Hoard');
  assert.deepEqual(plan.locales.map(({ locale, name, missing }) => ({ locale, name, missing })), [
    { locale: 'pl', name: 'polski', missing: [] },
    { locale: 'pt-BR', name: 'Português', missing: ['Gems', 'Score'] },
  ]);
  const say = (locale, message, values) => {
    const { messages } = plan.locales.find(item => item.locale === locale);
    return plan.evaluator.wording({ message: `main.rg#${message}`, values }, messages, locale);
  };
  // Polish has four plural forms; each count picks the form CLDR assigns it.
  assert.deepEqual([0, 1, 2, 5, 12, 22, 25].map(count => say('pl', 'Gems', [count])),
    ['Brak klejnotów', '1 klejnot', '2 klejnoty', '5 klejnotów', '12 klejnotów', '22 klejnoty', '25 klejnotów']);
  assert.equal(say('pl', 'Score', [1234.56, 'Ada']), 'Ada: 1234,6 pkt {rekord}');
  assert.equal(say('pt-BR', 'Gems', [2]), '2 gems', 'an untranslated message keeps its source wording');
  const first = build(loaded, loaded.target('Hoard'));
  assert.deepEqual(first.locales, [{ locale: 'pl', missing: [] }, { locale: 'pt-BR', missing: ['Gems', 'Score'] }]);
  assert.equal(build(load(), load().target('Hoard')).cached, true);
  writeFileSync(join(root, 'locales', 'pt-BR.json'), JSON.stringify({ messages: { Guide: 'Setas movem!' } }));
  assert.equal(build(load(), load().target('Hoard')).cached, false, 'a changed translation rebuilds the game');

  const refused = (file, problem) => {
    const bad = project(t, source(), { xx: file });
    assert.throws(() => bad.load().game('Hoard'), { code: 'RG444', message: problem }, JSON.stringify(file));
  };
  refused('{', /not valid JSON/);
  refused([], /needs an object/);
  refused({ words: {} }, /needs an object/);
  refused({ messages: { Gone: 'x' } }, /translates Gone, which is not a message/);
  refused({ messages: { Gems: '{total}' } }, /problem in Gems: Unknown value total/);
  refused({ messages: { Gems: '{count, plural, one {#}}' } }, /other choice/);
  refused({ messages: { Gems: 7 } }, /needs text for Gems/);
  refused({ ui: { quit: 'x' } }, /ui\.quit/);
  refused({ ui: { play: '' } }, /1–40 characters/);
  const named = project(t, source(), { 'not a tag': {} });
  assert.throws(() => named.load().game('Hoard'), { code: 'RG444', message: /language tag/ });
});

test('takes and replays do not depend on the locale files present', t => {
  const plain = project(t, source());
  const translated = project(t, source(), { pl: polish });
  const take = ({ load }) => {
    const { value, evaluator, sounds } = load().game('Hoard');
    return JSON.stringify(recordAuthoredGame(value, evaluator, [{ ticks: 5, keys: [] }], sounds));
  };
  assert.equal(take(plain), take(translated));
});

test('plays in the visitor language, switches in Settings and remembers the choice', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 90_000,
}, async t => {
  const { root, load } = project(t, source(), { pl: polish, ar: { messages: { Gems: '{count, plural, other {# جواهر}}' } } });
  const loaded = load();
  const game = build(loaded, loaded.target('Hoard'));
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  try {
    const url = pathToFileURL(join(root, game.output)).href;
    const errors = [];
    const open = async locale => {
      const context = await browser.newContext({ locale });
      const page = await context.newPage();
      page.setDefaultTimeout(30_000);
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(url);
      await page.getByRole('group', { name: 'Game menu' }).waitFor();
      return page;
    };
    const hud = page => page.locator('#hud').getAttribute('data-text');

    const english = await open('en-US');
    assert.equal(await english.locator('#menu-play').textContent(), 'Play');
    assert.equal(await english.locator('#instructions').textContent(), 'Arrow keys move. Collect every gem.');
    assert.equal(await hud(english), 'No gems · Ada: 1,234.6 pts {best} · v1');
    assert.equal(await english.evaluate(() => document.documentElement.lang), 'en');

    const page = await open('pl-PL');
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'pl', 'a visitor whose browser asks for Polish gets it');
    assert.equal(await page.locator('#menu-play').textContent(), 'Graj');
    assert.equal(await page.locator('#instructions').textContent(), 'Strzałki poruszają. Zbierz wszystkie klejnoty.');
    assert.equal((await hud(page)).replace(/\u00a0/g, ' '), 'Brak klejnotów · Ada: 1234,6 pkt {rekord} · v1');
    await page.locator('#menu-play').click();
    await page.waitForFunction(() => /^[2-4] klejnoty/.test(document.querySelector('#hud').dataset.text));
    await page.locator('canvas').first().focus();
    await page.keyboard.press('Escape');
    await page.getByRole('group', { name: 'Game menu' }).waitFor();
    assert.equal(await page.locator('#menu-state').textContent(), 'Pauza');
    assert.equal(await page.locator('#menu-play').textContent(), 'Dalej');
    assert.equal(await page.locator('#menu-restart').textContent(), 'Restart', 'a word the file leaves out stays English');

    await page.getByRole('button', { name: 'Ustawienia', exact: true }).click();
    const picker = page.getByRole('combobox', { name: 'Język' });
    assert.deepEqual(await picker.locator('option').allTextContents(), ['English', 'العربية', 'polski']);
    assert.equal(await picker.inputValue(), 'pl');
    assert.equal(await page.locator('label[for="volume-music"]').textContent(), 'Muzyka');
    await page.locator('#language').selectOption('ar');
    assert.equal(await page.locator('#language-label').textContent(), 'Language');
    assert.equal(await page.evaluate(() => document.documentElement.dir), 'rtl');
    assert.match(await hud(page), /^\S+ جواهر · Ada: 1,234\.6 pts \{best\} · v1$/u);
    await page.locator('#language').selectOption('en');
    assert.equal(await page.evaluate(() => document.documentElement.dir), 'ltr');
    assert.match(await hud(page), /^\d+ gems? · /);
    assert.equal(await page.getByRole('button', { name: 'Done', exact: true }).count(), 1);
    await page.reload();
    await page.getByRole('group', { name: 'Game menu' }).waitFor();
    assert.equal(await page.locator('#menu-play').textContent(), 'Play', 'the chosen language outlasts the visit and beats the browser language');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

const rallyFrench = {
  name: 'Français',
  ui: {
    settings: 'Réglages', done: 'Terminé', language: 'Langue', chaseView: 'Vue de poursuite', courseFacts: '{1} portes sur {0} m',
    gate: 'Porte', speed: 'Vitesse', startTitle: 'Prenez le départ', startRun: 'Départ', pause: 'Pause', resume: 'Reprendre',
    pausedTitle: 'Course en pause', finishedTitle: 'Course terminée', finishTime: 'Temps final {0}.', firstRun: 'Première course terminée.',
    gateSplit: 'Porte {0} {1}', drive: 'Avancer', soundOff: 'Son coupé', finish: 'Arrivée', raceAgain: 'Rejouer',
  },
};

function rallyProject(t, locales) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-localize-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'rover-rally');
  const main = join(root, 'main.rg');
  writeFileSync(main, readFileSync(main, 'utf8').replace('[3m, 6m, 9m, 15m, 21m]', '[1m, 2m, 3m]').replace('finish = 24m', 'finish = 3.5m'));
  mkdirSync(join(root, 'locales'));
  for (const [name, value] of Object.entries(locales)) writeFileSync(join(root, 'locales', `${name}.json`), JSON.stringify(value));
  return root;
}

test('checks the Rally page words a locale file translates', t => {
  const refuses = (ui, pattern) => {
    const loaded = loadProject(rallyProject(t, { fr: { ui } }));
    assert.throws(() => loaded.game('TimeTrial3D'), error => error.code === 'RG444' && pattern.test(error.message), JSON.stringify(ui));
  };
  refuses({ finishTime: 'Temps final.' }, /same \{0\} values as "Finish time \{0\}\."/);
  refuses({ gateSplit: 'Porte {0} {0}' }, /same \{0\} values/);
  refuses({ lap: 'Tour' }, /translates ui\.lap; the player words are .*startRun/);
  refuses({ startCopy: 'x'.repeat(121) }, /1–120 characters for ui\.startCopy/);
  // Messages written for the project's other games are left alone, and Rally words do not reach a grid or 3D game's page.
  const loaded = loadProject(rallyProject(t, { fr: { ...rallyFrench, messages: { Elsewhere: 'Ailleurs' } } }));
  assert.deepEqual(loaded.game('TimeTrial3D').locales.map(({ locale, name, missing }) => ({ locale, name, missing })), [{ locale: 'fr', name: 'Français', missing: [] }]);
  const grid = project(t, source(), { fr: { ui: { startRun: 'Départ', play: 'Jouer' } } }).load();
  assert.deepEqual(grid.game('Hoard').locales[0].ui, { play: 'Jouer' });
});

test('a Rally page plays in the visitor language, switches in Settings and remembers the choice', {
  skip: !process.env.RIFFGLASS_CHROME, timeout: 90_000,
}, async t => {
  const root = rallyProject(t, { fr: rallyFrench });
  const loaded = loadProject(root);
  const game = build(loaded, loaded.target('TimeTrial3D'));
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const url = pathToFileURL(join(root, game.output)).href;
  const errors = [];
  const context = await browser.newContext({ locale: 'fr-CA' });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await page.getByRole('heading', { name: 'Prenez le départ' }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'fr');
  assert.equal(await page.locator('#course-facts').textContent(), '3 portes sur 4 m', 'a translation may reorder the values');
  assert.equal(await page.locator('#view-name').textContent(), 'Vue de poursuite');
  assert.equal(await page.locator('#speed').evaluate(output => output.value), '0,0 m/s', 'numbers follow the language');
  assert.equal(await page.locator('#mute').textContent(), 'Son coupé');
  // A word the file leaves out stays in English.
  assert.equal(await page.locator('#reset').textContent(), 'Reset');
  await page.getByRole('button', { name: 'Départ', exact: true }).click();
  assert.equal(await page.locator('[data-input="up"]').textContent(), 'Avancer');
  await page.keyboard.down('ArrowUp');
  await page.getByRole('heading', { name: 'Course terminée' }).waitFor();
  assert.match(await page.locator('#overlay-copy').textContent(), /^Temps final \d+,\d\d s\. Première course terminée\.$/);
  assert.match(await page.locator('#split').evaluate(output => output.value), /^Porte 3 \d+,\d\d s$/);
  assert.equal(await page.locator('#splits tbody tr:last-child th').textContent(), 'Arrivée');
  // Switching language rewords what is on screen, including the finished run.
  await page.getByRole('button', { name: 'Réglages' }).click();
  await page.getByLabel('Langue').selectOption('en');
  await page.getByRole('heading', { name: 'Race complete' }).waitFor();
  assert.match(await page.locator('#overlay-copy').textContent(), /^Finish time \d+\.\d\d s\. First finished run\.$/);
  assert.match(await page.locator('#split').evaluate(output => output.value), /^Gate 3 \d+\.\d\d s$/);
  assert.equal(await page.locator('#course-facts').textContent(), '4 m · 3 gates');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.reload();
  await page.getByRole('heading', { name: 'Start your run' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Start run' }).count(), 1, 'the choice outlasts a reload');
  assert.deepEqual(errors, []);
});
