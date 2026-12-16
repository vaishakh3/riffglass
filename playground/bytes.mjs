// The engine writes files through a few of Node's Buffer functions; this is those, over a Uint8Array.
export class Bytes extends Uint8Array {
  static alloc(size, fill = 0) { return new Bytes(size).fill(fill); }
  static allocUnsafe(size) { return new Bytes(size); }
  static from(value, offset, length) {
    if (typeof value === 'string' && offset === 'base64') {
      // The GLB reader edits a fresh copy of an embedded normal or occlusion map.
      if (Uint8Array.fromBase64) {
        const pixels = Uint8Array.fromBase64(value);
        return new Bytes(pixels.buffer, pixels.byteOffset, pixels.length);
      }
      const data = atob(value);
      const pixels = new Bytes(data.length);
      for (let i = 0; i < data.length; i++) pixels[i] = data.charCodeAt(i);
      return pixels;
    }
    if (typeof value === 'string') return Bytes.from(new TextEncoder().encode(value));
    if (value instanceof ArrayBuffer) return new Bytes(value, offset, length);
    const copy = new Bytes(value.length);
    copy.set(value);
    return copy;
  }
  static concat(list) {
    const joined = new Bytes(list.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of list) {
      joined.set(part, at);
      at += part.length;
    }
    return joined;
  }
  get view() { return new DataView(this.buffer, this.byteOffset, this.byteLength); }
  write(text, at = 0) { for (let index = 0; index < text.length; index++) this[at + index] = text.charCodeAt(index); }
  readUInt32LE(at = 0) { return this.view.getUint32(at, true); }
  writeUInt32BE(value, at = 0) { this.view.setUint32(at, value); }
  writeUInt32LE(value, at = 0) { this.view.setUint32(at, value, true); }
  writeInt16LE(value, at = 0) { this.view.setInt16(at, value, true); }
  copy(target, targetStart = 0, start = 0, end = this.length) { target.set(this.subarray(start, end), targetStart); }
  // Only ever asked for base64 here.
  toString() {
    let text = '';
    for (let at = 0; at < this.length; at += 0x8000) text += String.fromCharCode(...this.subarray(at, at + 0x8000));
    return btoa(text);
  }
}
