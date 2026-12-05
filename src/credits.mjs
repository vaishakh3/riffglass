// What a project is made from that its author did not write: outside files and packages, with the license each is used under.
// A take is the project's own recording, and a package archive carries its license in the lockfile.
const own = path => path.endsWith('.take') || path.startsWith('packages/objects/');

export function creditReport(project) {
  const files = new Map();
  for (const item of project.program.exports.values()) {
    for (const path of Object.keys(project.plan(item).inputs)) {
      if (own(path)) continue;
      if (!files.has(path)) files.set(path, []);
      files.get(path).push(item.name);
    }
  }
  const declared = project.manifest.credits ?? {};
  const list = [...files].sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, targets]) => ({ path, targets, ...(declared[path] && { credit: declared[path] }) }));
  return {
    ...(project.manifest.license && { license: project.manifest.license }), ...(project.manifest.author && { author: project.manifest.author }),
    packages: project.packages.map(({ name, version, license }) => ({ name, version, license })),
    files: list,
    uncredited: list.filter(file => !file.credit).map(file => file.path),
    // A credit for a file no target uses is most often a path that was mistyped or has since changed.
    unused: Object.keys(declared).filter(path => !files.has(path)).sort(),
  };
}

export function creditText({ license, author, packages, files, uncredited, unused }) {
  const lines = [`Project: ${[author, license].filter(Boolean).join(', ') || 'no license or author in riffglass.json'}`];
  for (const { name, version, license: terms } of packages) lines.push(`package ${name} ${version}  ${terms}`);
  for (const { path, targets, credit } of files) {
    lines.push(`${path}  (${targets.join(', ')})`, credit
      ? `  ${[credit.title, credit.author && `by ${credit.author}`, credit.license, credit.source].filter(Boolean).join(', ')}`
      : '  no credit: add this path under "credits" in riffglass.json with its license');
  }
  for (const path of unused) lines.push(`${path}  credited in riffglass.json but used by no target`);
  lines.push(uncredited.length || unused.length
    ? `${uncredited.length} file(s) without a credit, ${unused.length} credit(s) for files not used.`
    : `Every outside file (${files.length}) has a credit.`);
  return lines.join('\n');
}

// The one line a GLB has room for: the project's author and license, then each credited file it was built from.
export function copyrightLine(legal) {
  if (!legal) return undefined;
  const own = [legal.author, legal.license].filter(Boolean).join(', ');
  const others = (legal.credits ?? []).map(({ title, path, author, license }) => `${title ?? path}${author ? ` by ${author}` : ''} (${license})`);
  return [own, others.length && `Uses ${others.join('; ')}`].filter(Boolean).join('. ').slice(0, 2000);
}

// The credits file placed beside a packaged game: the project's own terms, then each outside file and package it was built from.
export function creditsFile(title, legal, packages = []) {
  if (!legal && !packages.length) return undefined;
  const lines = [title, ''];
  const own = [legal?.author, legal?.license].filter(Boolean).join(', ');
  if (own) lines.push(own, '');
  for (const { path, title: name, author, license, source } of legal?.credits ?? []) {
    lines.push(`${name ?? path}${author ? ` by ${author}` : ''}`, `  License: ${license}`, ...(source ? [`  Source: ${source}`] : []), '');
  }
  for (const { name, version, license } of packages) lines.push(`Package ${name} ${version}`, `  License: ${license}`, '');
  return lines.join('\n');
}
