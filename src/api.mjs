// The supported JavaScript interface for tools built on Riffglass: exporters to other formats, build scripts and
// checks in CI. What this module exports follows the package version; every other file in src/ may change without notice.
import { meshBuffers } from './artifacts.mjs';
import { compile } from './compiler.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { formatModule } from './format.mjs';
import { build as buildTarget } from './jobs.mjs';
import { language, loadProject, version } from './project.mjs';

export { Diagnostic, language, version };

const kinds = { Mesh: 'model', Game: 'game', Video: 'film' };

// Reads the project in a folder. A source error is thrown as a Diagnostic, with code, message, location and notes.
export function openProject(directory) {
  const project = loadProject(directory);
  const item = name => project.target(name);
  return {
    root: project.root,
    name: project.manifest.name ?? null,
    targets: () => [...project.program.exports.values()].map(({ name, type, path }) => ({ name, kind: kinds[type] ?? type, path })),
    // The finished model of a model target, as triangles grouped by surface, in meters with +y up.
    mesh(name) {
      const target = item(name);
      if (target.type !== 'Mesh') throw new Diagnostic('RG404', `${name} is not a model target.`);
      const { positions, normals, uvs, min, max, groups } = meshBuffers(project.plan(target).value);
      return {
        positions, normals, ...(uvs && { uvs }), bounds: { min, max },
        groups: groups.map(({ color, key, material, opacity, indices }) => ({
          color, part: key ?? null, metallic: material?.metallic ?? 0, roughness: material?.roughness ?? 1,
          emissive: material?.emissive ?? 0, opacity: opacity ?? 1, indices,
        })),
      };
    },
    // Writes a model or game target under build/, as `riffglass build` does, and returns what was written.
    build: name => buildTarget(project, item(name)),
  };
}

// Checks one module's text without a project folder. Returns the diagnostics found, the first error only.
export function checkSource(text, file = 'main.rg') {
  try {
    compile(file, path => {
      if (path === file) return text;
      throw new Diagnostic('RG402', `checkSource reads one module; ${path} is not available.`);
    });
    return [];
  } catch (error) {
    if (!(error instanceof Diagnostic)) throw error;
    return [error.toJSON()];
  }
}

// Formats one module's text as `riffglass format` does.
export const formatSource = (text, file = 'main.rg') => formatModule(file, text).text;
