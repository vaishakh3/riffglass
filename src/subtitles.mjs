import { Diagnostic } from './diagnostic.mjs';

export const subtitleInputLimit = 1024 * 1024;
export const subtitleObjectLimit = 3 * subtitleInputLimit;
export const subtitlePath = /^subtitles\/objects\/([a-f0-9]{64})\.rgsub$/;
export const subtitleFormat = 'riffglass.subtitles/1';
const dayMs = 86_400_000;

const escapes = new Map([
  ['amp', '&'], ['lt', '<'], ['gt', '>'], ['nbsp', '\u00a0'], ['lrm', '\u200e'], ['rlm', '\u200f'],
]);
const vttTimestamp = /^(?:(\d{2,3}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/;
const srtTimestamp = /^(\d{2,3}):([0-5]\d):([0-5]\d),(\d{3})$/;

function clock(text, format, fail) {
  const parts = (format === 'vtt' ? vttTimestamp : srtTimestamp).exec(text);
  if (!parts) fail(`Invalid ${format.toUpperCase()} timestamp ${JSON.stringify(text.slice(0, 48))}.`);
  const [, hours = '0', minutes, seconds, millis] = parts;
  const time = ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + Number(millis);
  if (time > dayMs) fail('Subtitle timestamps must fit within 24 hours.');
  return time;
}

function readText(text, format, fail) {
  if (text.includes('<') || /\{\\an\d\}/i.test(text)) {
    fail('The subtitle profile supports plain text. Remove inline tags or escape literal angle brackets.');
  }
  return text.replace(/&(?:([a-zA-Z]+|#\d+|#x[\da-fA-F]+);)?/g, (literal, name) => {
    if (escapes.has(name)) return escapes.get(name);
    if (name?.startsWith('#')) {
      const hex = name.startsWith('#x');
      const value = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff)) return String.fromCodePoint(value);
    }
    if (format === 'srt' && !name) return literal;
    fail(`Unsupported subtitle escape ${JSON.stringify(literal.slice(0, 48))}.`);
  });
}

export function parseSubtitleSource(bytes, format, file, core) {
  let source;
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r\n?/g, '\n');
  } catch {
    throw new Diagnostic('RG439', 'Subtitle files must be valid UTF-8.', { file, line: 1, column: 1, length: 1 });
  }
  const lines = source.split('\n');
  const cues = [];
  const ids = new Set();
  let line = 0;
  const blank = text => !text?.trim();
  const location = () => ({ file, line: line + 1, column: 1, length: 1 });
  const fail = message => { throw new Diagnostic('RG439', message, location()); };
  if (format === 'vtt') {
    if (!/^WEBVTT(?:[ \t]+[^\n]*)?$/.test(lines[0]) || lines[0].includes('-->') || !blank(lines[1])) {
      fail('A WebVTT file needs a WEBVTT header followed by a blank line.');
    }
    line++;
  }
  while (line < lines.length) {
    if (blank(lines[line])) { line++; continue; }
    if (format === 'vtt' && /^NOTE(?:[ \t]|$)/.test(lines[line])) {
      while (line < lines.length && !blank(lines[line])) line++;
      continue;
    }
    if (format === 'vtt' && /^(STYLE|REGION)(?:[ \t]|$)/.test(lines[line])) {
      fail('The WebVTT profile supports timed cue blocks and NOTE comments.');
    }
    if (format === 'srt' || !lines[line].includes('-->')) {
      const id = lines[line].trim();
      if (format === 'srt' && !/^[1-9]\d{0,8}$/.test(id)) fail('An SRT cue needs a positive numeric identifier.');
      if (ids.has(id)) fail('Subtitle cue identifiers must be unique.');
      ids.add(id);
      line++;
    }
    const timing = /^(\S+)[ \t]+-->[ \t]+(\S+)[ \t]*$/.exec(lines[line] ?? '');
    if (!timing) fail('Expected a start and end timestamp separated by -->. Cue positioning is outside this subtitle profile.');
    const start = clock(timing[1], format, fail);
    const end = clock(timing[2], format, fail);
    const loc = location();
    if (cues.length === core.maxSubtitleCues) fail('A subtitle file supports at most 4096 cues.');
    if (cues.length && cues.at(-1).end > start) fail('Subtitle cues must be in time order without overlaps.');
    const payload = [];
    while (++line < lines.length && !blank(lines[line])) payload.push(lines[line]);
    const text = readText(payload.join('\n'), format, message => { throw new Diagnostic('RG439', message, loc); });
    core.subtitleCue(core.tickTime(start, 1000), core.tickTime(end, 1000), text, loc);
    cues.push({ start, end, text });
  }
  return { format: subtitleFormat, cues };
}

export function decodeSubtitleObject(object, core, location) {
  if (object?.format !== subtitleFormat || !Array.isArray(object.cues) || object.cues.length > core.maxSubtitleCues) {
    throw new Diagnostic('RG439', 'Invalid pinned subtitle track.', location);
  }
  return core.subtitleTrack(object.cues.map(cue => {
    if (!Number.isSafeInteger(cue?.start) || !Number.isSafeInteger(cue?.end) || typeof cue?.text !== 'string') {
      throw new Diagnostic('RG439', 'Invalid pinned subtitle cue.', location);
    }
    return core.subtitleCue(core.tickTime(cue.start, 1000), core.tickTime(cue.end, 1000), cue.text, location);
  }), location);
}

function timestamp(millis, separator) {
  const hours = String(Math.floor(millis / 3_600_000)).padStart(2, '0');
  const minutes = String(Math.floor(millis / 60_000) % 60).padStart(2, '0');
  const seconds = String(Math.floor(millis / 1000) % 60).padStart(2, '0');
  return hours + ':' + minutes + ':' + seconds + separator + String(millis % 1000).padStart(3, '0');
}

export function encodeSubtitleSidecars(cues) {
  const millis = ({ n, d }) => Number((n * 2000n + d) / (2n * d));
  let payloadBytes = 8;
  const windows = cues.map(({ start, end, text }) => {
    const from = millis(start);
    const until = millis(end);
    if (until <= from) throw new Diagnostic('RG439', 'A retimed subtitle collapses at millisecond precision.');
    const payload = text.replace(/[&<>{]/g, glyph => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '{': '&#123;' })[glyph]);
    if ((payloadBytes += Buffer.byteLength(payload) + 72) > subtitleInputLimit) {
      throw new Diagnostic('RG439', 'An exported subtitle track supports up to 1 MiB.');
    }
    return { from, until, text: payload };
  });
  const vtt = windows.map(({ from, until, text }) =>
    `${timestamp(from, '.')} --> ${timestamp(until, '.')}\n${text}\n\n`).join('');
  const srt = windows.map(({ from, until, text }, index) =>
    `${index + 1}\n${timestamp(from, ',')} --> ${timestamp(until, ',')}\n${text}\n\n`).join('');
  return { vtt: Buffer.from('WEBVTT\n\n' + vtt), srt: Buffer.from(srt) };
}
