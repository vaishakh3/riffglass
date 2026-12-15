// Invoked only by the trusted delivery runner in a new project directory.
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { openProject } from '../../../src/api.mjs';
import { initializeProject } from '../../../src/templates.mjs';

const source = readFileSync('synth.rg', 'utf8');
initializeProject('.', 'asset');
writeFileSync('main.rg', source);
const project = openProject('.');
copyFileSync(project.build('Model').output, 'model.glb');
writeFileSync('turn.glb', project.film('Film').animationGlb(0, 48, 320, 180));
