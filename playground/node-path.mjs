// The compiler joins import paths with node:path's posix functions; a page maps that module to these.
const normalize = path => {
  const parts = [];
  for (const part of path.split('/')) {
    if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return (path.startsWith('/') ? '/' : '') + parts.join('/') || '.';
};
export const posix = {
  normalize,
  join: (...parts) => normalize(parts.filter(Boolean).join('/')),
  dirname: path => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) || '/' : '.',
};
export default { posix };
