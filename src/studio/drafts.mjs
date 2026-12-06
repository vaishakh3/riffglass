import { readdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { atomic, fileInside, hash, json, parseJson, readProjectFile } from '../project.mjs';

// Unsaved Studio edits, kept beside the job records so they outlive the browser tab and the Studio process.
const storage = 'build/_studio-drafts';
const limit = 64;
const controlLimit = 256;
const name = /^[\da-f]{64}\.json$/;
const digest = /^[\da-f]{64}$/;

export function studioDrafts(root) {
  const file = path => `${storage}/${hash(path)}.json`;
  const inside = (path, write) => {
    const found = fileInside(root, path, { write });
    // A link in the way would put the draft outside the project.
    if (found !== resolve(root, path)) throw Object.assign(new Error('linked'), { code: 'RG401' });
    return found;
  };
  function names() {
    try {
      return readdirSync(inside(storage)).filter(entry => name.test(entry));
    } catch (error) {
      if (['RG401', 'RG402', 'ENOENT', 'ENOTDIR'].includes(error.code)) return [];
      throw error;
    }
  }
  function list() {
    const drafts = [];
    for (const entry of names()) {
      try {
        const path = `${storage}/${entry}`;
        inside(path);
        const draft = parseJson(readProjectFile(root, path, 400_000), path);
        if (draft?.format !== 'riffglass.draft/1' || typeof draft.path !== 'string' || `${hash(draft.path)}.json` !== entry ||
            typeof draft.text !== 'string' || typeof draft.base !== 'string' || !digest.test(draft.base) ||
            typeof draft.savedAt !== 'string') continue;
        drafts.push({ path: draft.path, text: draft.text, base: draft.base, savedAt: draft.savedAt });
      } catch { /* An unreadable draft is left out; the others are still offered. */ }
    }
    return drafts.sort((a, b) => b.savedAt.localeCompare(a.savedAt)).slice(0, limit);
  }
  // Control values typed but not applied: one small file, each value beside the source value it was typed over.
  const controlFile = `${storage}/controls.json`;
  const scalar = value => ['number', 'boolean'].includes(typeof value) || (typeof value === 'string' && value.length <= 4096);
  function controls() {
    try {
      inside(controlFile);
      const kept = parseJson(readProjectFile(root, controlFile, 2_000_000), controlFile);
      if (kept?.format !== 'riffglass.control-drafts/1' || !Array.isArray(kept.controls)) return [];
      return kept.controls.filter(entry => typeof entry?.target === 'string' && typeof entry.id === 'string' &&
        scalar(entry.value) && scalar(entry.from)).slice(0, controlLimit);
    } catch {
      return [];
    }
  }
  function keepControl(target, id, value, from) {
    const others = controls().filter(entry => entry.target !== target || entry.id !== id);
    if (value !== undefined && others.length >= controlLimit) return { kept: false };
    const next = value === undefined ? others : [...others, { target, id, value, from }];
    try {
      if (next.length) atomic(inside(controlFile, true), json({ format: 'riffglass.control-drafts/1', controls: next }));
      else rmSync(inside(controlFile, true), { force: true });
    } catch (error) {
      if (error.code !== 'RG401') throw error;
      return { kept: false };
    }
    return { kept: value !== undefined };
  }
  return {
    list,
    controls,
    keepControl,
    keep(path, text, base) {
      const target = file(path);
      if (!names().includes(target.slice(storage.length + 1)) && names().length >= limit) return { kept: false };
      atomic(inside(target, true), json({ format: 'riffglass.draft/1', path, text, base, savedAt: new Date().toISOString() }));
      return { kept: true };
    },
    drop(path) {
      try {
        rmSync(inside(file(path), true), { force: true });
      } catch (error) {
        if (error.code !== 'RG401') throw error;
      }
      return { kept: false };
    },
  };
}
