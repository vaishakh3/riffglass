// Message templates: "{name}" places a value, "{name:2}" fixes a number's decimals, and
// "{count, plural, one {# gem} other {# gems}}" chooses wording by the locale's plural rule. "{{" and "}}" are braces.
// This module also runs in the standalone browser package.

const categories = ['zero', 'one', 'two', 'few', 'many', 'other'];

export function parseMessage(template, params) {
  let at = 0;
  const problem = text => new Error(`${text} in message "${template}".`);
  const space = () => { while (template[at] === ' ') at++; };
  const word = () => {
    const [found] = /^[A-Za-z_]\w*/.exec(template.slice(at)) ?? [];
    if (!found) throw problem('Expected a name inside braces');
    at += found.length;
    return found;
  };
  function parts(nested, counted) {
    const list = [];
    let text = '';
    const flush = () => { if (text) list.push({ text }); text = ''; };
    while (at < template.length) {
      const char = template[at];
      // Inside a plural choice "}}" closes two groups, so a doubled closing brace is literal only at the top level.
      if ((char === '{' || (char === '}' && !nested)) && template[at + 1] === char) { text += char; at += 2; continue; }
      if (char === '}') {
        if (!nested) throw problem('Unmatched }');
        break;
      }
      if (char === '#' && counted) { flush(); list.push({ name: counted }); at++; continue; }
      if (char !== '{') { text += char; at++; continue; }
      flush();
      at++;
      space();
      const name = word();
      const type = params.get(name);
      if (!type) throw problem(`Unknown value ${name}`);
      space();
      if (template[at] === ':') {
        const [digits] = /^:(\d)(?=\s*})/.exec(template.slice(at)) ?? [];
        if (!digits || type === 'String') throw problem(`Decimals such as {${name}:2} need a number and one digit`);
        at += 2;
        space();
        list.push({ name, digits: Number(digits[1]) });
      } else if (template[at] === ',') {
        at++;
        space();
        if (word() !== 'plural' || type !== 'Int') throw problem(`Only {${name}, plural, ...} with an Int value is supported`);
        space();
        if (template[at++] !== ',') throw problem('Expected a comma after plural');
        const plural = {};
        for (space(); template[at] !== '}' && at < template.length; space()) {
          const [key] = /^(=\d+|[a-z]+)/.exec(template.slice(at)) ?? [];
          if (!key || (!key.startsWith('=') && !categories.includes(key)) || plural[key]) throw problem('Plural choices are zero, one, two, few, many, other or =N, each once');
          at += key.length;
          space();
          if (template[at++] !== '{') throw problem(`Expected {...} after ${key}`);
          plural[key] = parts(true, name);
          if (template[at++] !== '}') throw problem('Unclosed {');
        }
        if (!plural.other) throw problem('A plural needs an other choice');
        list.push({ name, plural });
      } else list.push({ name });
      if (template[at++] !== '}') throw problem('Unclosed {');
    }
    flush();
    return list;
  }
  const list = parts(false);
  if (template.length > 400) throw problem('A message holds up to 400 characters');
  return list;
}

// The values a template uses, so a translation can be checked against the source message.
export function messageNames(parts, into = new Set()) {
  for (const part of parts) {
    if (part.name) into.add(part.name);
    for (const choice of Object.values(part.plural ?? {})) messageNames(choice, into);
  }
  return into;
}

// The player's own wording that a locale file may translate under "ui". Anything left out stays in English.
export const uiWords = {
  play: 'Play', continue: 'Continue', restart: 'Restart', settings: 'Settings', paused: 'Paused', volume: 'Volume',
  effects: 'Effects', music: 'Music', voice: 'Voice', fullScreen: 'Full screen', controls: 'Controls', done: 'Done',
  language: 'Language',
};

// The Rally page's wording, translated under "ui" as well. {0} and {1} stand for the values the page fills in.
export const rallyWords = {
  topView: 'Top-down view', chaseView: 'Chase view', courseFacts: '{0} m · {1} gates', gate: 'Gate', speed: 'Speed', time: 'Time',
  best: 'Best', split: 'Split', take: 'Take', ready: 'Ready', recording: 'REC', kept: 'Saved in memory',
  startTitle: 'Start your run', startCopy: 'Clear every checkpoint to finish the race.',
  pausedTitle: 'Run paused', pausedCopy: 'Resume driving or download the recording so far.',
  finishedTitle: 'Race complete', finishTime: 'Finish time {0}.', firstRun: 'First finished run.', newBest: 'New best, {0}.',
  againstBest: '{0} against your best.', gateTimes: 'Gate times', againstBestHeading: 'Against best', finish: 'Finish',
  gateSplit: 'Gate {0} {1}', startRun: 'Start run', pause: 'Pause', resume: 'Resume', raceAgain: 'Race again', reset: 'Reset',
  soundOn: 'Sound on', soundOff: 'Sound off', engine: 'Engine', downloadTake: 'Download take', downloadReplay: 'Download replay',
  left: 'Left', drive: 'Drive', reverse: 'Reverse', right: 'Right', boost: 'Boost',
};

// Checks one locale file against the messages a target can reach. `fail` reports a problem and does not return.
export function readLocale(locale, bytes, declarations, entry, fail, rally = false) {
  let object;
  try { object = JSON.parse(bytes.toString('utf8')); } catch { fail('is not valid JSON'); }
  const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (!plain(object) || Object.keys(object).some(key => !['name', 'messages', 'ui'].includes(key)) ||
      !plain(object.messages ?? {}) || !plain(object.ui ?? {}) ||
      (object.name !== undefined && (typeof object.name !== 'string' || !object.name.trim() || object.name.length > 40))) {
    fail('needs an object with an optional "name", "messages" and "ui"');
  }
  const sources = new Map(declarations.filter(([, decl]) => decl.kind === 'message'));
  const messages = {};
  // A Rally game shows no authored messages, so the ones a file holds for the project's other games are left alone.
  for (const [key, template] of Object.entries(rally ? {} : object.messages ?? {})) {
    const id = key.includes('#') ? key : `${entry}#${key}`;
    const source = sources.get(id);
    if (!source) fail(`translates ${key}, which is not a message this target uses`);
    if (typeof template !== 'string') fail(`needs text for ${key}`);
    try {
      messages[id] = parseMessage(template, new Map(source.params.map(({ name, annotation }) => [name, annotation])));
    } catch (error) {
      fail(`has a problem in ${key}: ${error.message}`);
    }
  }
  const ui = {};
  for (const [key, words] of Object.entries(object.ui ?? {})) {
    if (!Object.hasOwn(uiWords, key) && !Object.hasOwn(rallyWords, key)) {
      fail(`translates ui.${key}; the player words are ${Object.keys({ ...uiWords, ...rallyWords }).join(', ')}`);
    }
    const limit = Object.hasOwn(uiWords, key) ? 40 : 120;
    if (typeof words !== 'string' || !words.trim() || words.length > limit) fail(`needs 1–${limit} characters for ui.${key}`);
    // A translation may reorder the values a Rally phrase fills in, but not invent or lose one.
    const slots = text => [...text.matchAll(/\{\d\}/g)].map(([slot]) => slot).sort().join();
    if (Object.hasOwn(rallyWords, key) && slots(words) !== slots(rallyWords[key])) fail(`needs the same {0} values as "${rallyWords[key]}" for ui.${key}`);
    // One project's locale files serve every game in it, so each page keeps only its own words.
    if (Object.hasOwn(rallyWords, key) && !Object.hasOwn(uiWords, key) && !rally) continue;
    ui[key] = words;
  }
  let name = object.name;
  if (name === undefined) {
    try { name = new Intl.DisplayNames([locale], { type: 'language' }).of(locale); } catch { name = locale; }
  }
  return { locale, name, messages, ui, missing: (rally ? [] : [...sources.keys()]).filter(id => !messages[id]).map(id => id.startsWith(`${entry}#`) ? id.slice(entry.length + 1) : id) };
}
