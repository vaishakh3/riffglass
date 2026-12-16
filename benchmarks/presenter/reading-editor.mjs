// Called only on a newly constructed, private project. The editor and player
// consume the same captioned source. Only the original seed is embedded in HTML.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepare, verify, editor } from './web/words.mjs';
import { wordModel } from './web/words/model.mjs';

const [folder, captionMode] = process.argv.slice(2);
if (process.argv.length !== 4 || !['on', 'off'].includes(captionMode)) {
  throw Error('Pass the new reading folder and on or off.');
}
const project = join(folder, 'project');
const data = prepare(project);
const model = wordModel(data.seed);
const start = model.initial();
start.captions = captionMode === 'on';
const { source } = model.edit(start);
const report = verify(data.seed, source);
if (Boolean(report.captions) !== start.captions) throw Error('Caption plan did not round trip.');
writeFileSync(join(folder, 'words.html'), editor(data, start), { flag: 'wx' });
writeFileSync(join(project, 'main.rg'), source);
console.log(JSON.stringify(report));
