import { readFileSync } from 'node:fs';
import { core } from './project.mjs';
import { createWebPackage } from './web-package.mjs';

export const webPackage = createWebPackage(path => readFileSync(new URL(path, import.meta.url), 'utf8'), core);
