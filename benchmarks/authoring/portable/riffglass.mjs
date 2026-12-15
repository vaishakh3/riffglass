import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { composeModel, openProject } from 'riffglass';
import { initializeProject } from '../../../src/templates.mjs';

const input = JSON.parse(readFileSync('input.json'));
initializeProject('.', 'asset');
writeFileSync('main.rg', composeModel(input));
const project = openProject('.');
copyFileSync(project.build('Model').output, 'model.glb');
writeFileSync('turn.glb', project.film('Film').animationGlb(0, 48, 320, 180));
