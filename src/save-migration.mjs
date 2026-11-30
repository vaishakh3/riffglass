import { Diagnostic } from './diagnostic.mjs';
import { createGameSaveCodec } from './game-saves.mjs';
import { atomic, core, fileInside, hash, readProjectFile, relativePath } from './project.mjs';

export const saveExtension = /\.rgsave$/i;

export function migrateSave(project, target, input, output) {
  for (const path of [input, output].filter(path => path !== undefined)) {
    if (!relativePath(path) || !saveExtension.test(path)) {
      throw new Diagnostic('RG401', 'Use a portable project-relative .rgsave file path.');
    }
  }
  const { value, language, evaluator } = project.game(target);
  if (value.saveVersion === undefined) throw new Diagnostic('RG423', `${target} does not enable portable saves.`);
  if (!saveExtension.test(fileInside(project.root, input))) throw new Diagnostic('RG401', 'The input must resolve to a .rgsave file.');
  const codec = createGameSaveCodec(JSON.parse(language), value, core, evaluator);
  const bytes = readProjectFile(project.root, input, codec.maxBytes);
  const { snapshot, fromVersion, previousState, previousSchema } = codec.read(bytes.toString('utf8'));
  if (fromVersion === value.saveVersion) core.makeAuthoredGame(value, evaluator, snapshot);
  const text = codec.encode(snapshot);
  const next = JSON.parse(text);
  const keys = new Set([...Object.keys(previousState), ...Object.keys(next.state)]);
  const stateChanges = [...keys].sort().flatMap(field => {
    const before = Object.hasOwn(previousState, field) ? previousState[field] : undefined;
    const after = Object.hasOwn(next.state, field) ? next.state[field] : undefined;
    return JSON.stringify(before) !== JSON.stringify(after) ? [{
      field, ...(before === undefined ? {} : { before }), ...(after === undefined ? {} : { after }),
    }] : [];
  });
  if (output !== undefined) {
    const filename = fileInside(project.root, output, { write: true });
    try { atomic(filename, text, undefined, { exclusive: true }); } catch (error) {
      if (error.code === 'EEXIST') throw new Diagnostic('RG423', 'The save output already exists. Choose a new .rgsave path.');
      throw error;
    }
  }
  return { target, input, sha256: hash(bytes), tick: snapshot.tick, fromVersion, toVersion: next.version,
    schemaChanged: previousSchema !== next.schema, stateChanges, ...(output === undefined ? {} : { output }) };
}
