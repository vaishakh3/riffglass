// Writes a model target as Wavefront OBJ with an MTL file of its colors, through the supported JavaScript interface.
// Usage: node to-obj.mjs <project folder> <target> <output.obj>
import { writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { openProject } from 'riffglass';

export function toObj(mesh, materials) {
  const lines = [`mtllib ${materials}`];
  const { positions, normals, groups } = mesh;
  for (let index = 0; index < positions.length; index += 3) lines.push(`v ${positions[index]} ${positions[index + 1]} ${positions[index + 2]}`);
  for (let index = 0; index < normals.length; index += 3) lines.push(`vn ${normals[index]} ${normals[index + 1]} ${normals[index + 2]}`);
  const library = [];
  groups.forEach((group, number) => {
    const name = `surface${number}`;
    const [r, g, b] = [1, 3, 5].map(at => (parseInt(group.color.slice(at, at + 2), 16) / 255).toFixed(4));
    library.push(`newmtl ${name}`, `Kd ${r} ${g} ${b}`, `d ${group.opacity}`, '');
    lines.push(`g ${group.part ?? name}`, `usemtl ${name}`);
    for (let index = 0; index < group.indices.length; index += 3) {
      const [a, b2, c] = [0, 1, 2].map(corner => group.indices[index + corner] + 1);
      lines.push(`f ${a}//${a} ${b2}//${b2} ${c}//${c}`);
    }
  });
  return { obj: lines.join('\n') + '\n', mtl: library.join('\n') };
}

if (process.argv[1] && import.meta.url.endsWith(basename(process.argv[1]))) {
  const [directory, target, output] = process.argv.slice(2);
  const materials = basename(output).replace(/\.obj$/i, '') + '.mtl';
  const { obj, mtl } = toObj(openProject(directory).mesh(target), materials);
  writeFileSync(output, obj);
  writeFileSync(output.replace(/[^/\\]*$/, materials), mtl);
}
