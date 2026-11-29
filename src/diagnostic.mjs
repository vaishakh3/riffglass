export class Diagnostic extends Error {
  constructor(code, message, location, notes = []) {
    super(message);
    this.code = code;
    this.location = location;
    this.notes = notes;
  }

  toJSON() {
    return { code: this.code, message: this.message, location: this.location, notes: this.notes };
  }

  format(sources) {
    const { file, line, column, length } = this.location ?? {};
    const heading = `${file ? `${file}:${line}:${column}: ` : ''}${this.code}: ${this.message}`;
    const source = sources?.get(file)?.split(/\r?\n/)[line - 1];
    const excerpt = source === undefined ? [] : [
      `  ${source}`,
      `  ${' '.repeat(column - 1)}${'^'.repeat(Math.max(1, Math.min(length, source.length - column + 1)))}`,
    ];
    return [heading, ...excerpt, ...this.notes.map(note => `  ${note}`)].join('\n');
  }
}
