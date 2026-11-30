import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';

export function fileMetadata(filename, expectedSize) {
  const stat = statSync(filename);
  if (!stat.isFile() || expectedSize !== undefined && stat.size !== expectedSize) return undefined;
  const descriptor = openSync(filename, 'r');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const digest = createHash('sha256');
  try {
    let offset = 0;
    while (offset < stat.size) {
      const bytes = readSync(descriptor, buffer, 0, Math.min(buffer.length, stat.size - offset), offset);
      if (!bytes) return undefined;
      digest.update(buffer.subarray(0, bytes));
      offset += bytes;
    }
    return { size: stat.size, sha256: digest.digest('hex') };
  } finally { closeSync(descriptor); }
}
