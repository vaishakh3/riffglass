export declare const version: string;
export declare const language: string;

export interface Location { file: string; line: number; column: number; length: number }
export interface DiagnosticJSON { code: string; message: string; location?: Location; notes: string[] }
export declare class Diagnostic extends Error {
  code: string;
  location?: Location;
  notes: string[];
  toJSON(): DiagnosticJSON;
}

export interface Target { name: string; kind: 'model' | 'game' | 'film'; path: string }
export interface SurfaceGroup {
  /** sRGB hex, such as "#4da98d". */
  color: string;
  /** The part key given with namedPart(), or null. */
  part: string | null;
  /** True where the source gave no material(); metallic and roughness are then the values a GLB export writes. */
  plain: boolean;
  metallic: number;
  roughness: number;
  /** sRGB hex of the glow color. */
  emissive: string;
  opacity: number;
  /** Three indices into positions for each triangle. */
  indices: Uint16Array | Uint32Array;
}
export interface Mesh {
  /** x, y, z of each point, in meters, +y up. */
  positions: Float32Array;
  normals: Float32Array;
  uvs?: Float32Array;
  bounds: { min: [number, number, number]; max: [number, number, number] };
  groups: SurfaceGroup[];
}
export interface DeliverOptions {
  /** Picture size such as "1280x720": two even sides from 64 to 3840. */
  size?: string;
  portrait?: boolean;
  /** One named shot of the film. */
  shot?: string;
  /** Integrated loudness to bring the sound to, in LUFS. */
  loudness?: number;
  /** Write the sound alone; FFmpeg is not needed. */
  audioOnly?: boolean;
  /** Also write one WAV for each audio bus. */
  stems?: boolean;
}
/** Paths are relative to the project. `output` is absent only where a delivery has no single file. */
export interface Delivery { target: string; frames: number; output: string; audio?: string; manifest: string; reusedDelivery: boolean; [detail: string]: unknown }
export interface BuildResult { target: string; output: string; manifest: string; fingerprint: string; cached: boolean }
export interface Film {
  frames: number;
  fps: number;
  seconds: number;
  /** One frame drawn by the software renderer: straight RGBA, 8 bits a channel, rows from the top. No sound. */
  frame(index: number, width: number, height: number): { width: number; height: number; pixels: Uint8ClampedArray };
  framePng(index: number, width: number, height: number): Uint8Array;
  /** The whole film's mixed sound, each channel from -1 to 1, as the WAV delivery holds it (16 bits a sample). */
  sound(sampleRate?: number): { sampleRate: number; left: Float32Array; right: Float32Array };
  /** Writes the film (MP4 and WAV; needs FFmpeg) or only its sound into the project's build folder, as `riffglass render` does. */
  deliver(options?: DeliverOptions): Delivery;
}
export interface Project {
  root: string;
  name: string | null;
  targets(): Target[];
  mesh(name: string): Mesh;
  film(name: string): Film;
  build(name: string): BuildResult;
}

export declare function openProject(directory: string): Project;
export declare function checkSource(text: string, file?: string): DiagnosticJSON[];
export declare function formatSource(text: string, file?: string): string;
