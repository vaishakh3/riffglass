export declare const version: string;
export declare const language: string;

export interface Location { file: string; line: number; column: number; length: number }
export interface DiagnosticContext {
  kind: string;
  expected?: string;
  actual?: string;
  call?: string;
  parameter?: string;
  /** Named layout diagnostics. An empty axes list means omit the field. */
  part?: string;
  support?: string;
  axes?: ('x' | 'y' | 'z')[];
  cycle?: string[];
  signature?: string;
  reference?: string;
  /** A built-in that a placeholder cannot safely call in this scope. */
  shadowed?: string;
  suggestion?: string;
  path?: string;
  currentSha256?: string;
  declaration?: string;
  line?: string;
  excerpt?: string;
  /** Half-open UTF-16 offsets in a model brief, when known. */
  start?: string;
  end?: string;
}
export interface DiagnosticJSON { code: string; message: string; location?: Location; notes: string[]; context?: DiagnosticContext }
export declare class Diagnostic extends Error {
  code: string;
  location?: Location;
  notes: string[];
  context?: DiagnosticContext;
  toJSON(): DiagnosticJSON;
}

export interface AudioLevels {
  samplePeak: number[];
  peakDbfs: (number | null)[];
  /** Floating point samples over full scale, per channel, before any playback clipping. */
  clippedSamples: number[];
  truePeak: number[];
  truePeakDbtp: (number | null)[];
  loudnessLufs: number | null;
}
export interface VerifiedFilm {
  target: string;
  manifest: string;
  output: string;
  sha256: string;
  files: number;
  video: {
    frames: number; range: [number, number]; width: number; height: number; rate: string;
    codec: 'h264'; pixelFormat: 'yuv420p'; color: 'bt709'; rangeMode: 'limited';
  };
  audio: {
    rate: 48000; channels: 2; samples: number; containerSamples: number; decodedSamples: number;
    comparedSamples: number; master: AudioLevels; decoded: AudioLevels; snrDb: number | null;
  };
  comparison?: {
    frameDigest: string; digestInManifest: boolean;
    meanSSIM: number; minSSIM: number; worstSSIM: number;
    /** Null for zero measured error. Worst frame numbers are absolute in the original film. */
    psnrDb: number | null; minPsnrDb: number | null; worstPSNR: number;
  };
  warnings: string[];
}
/** Read a delivered MP4 and its siblings, without rendering or evaluating any source.
 * Set compare to measure encoding loss against the verified PNG sequence. */
export declare function verifyFilm(directory: string, manifest: string, options?: {
  compare?: boolean;
  /** A native AbortSignal. */
  signal?: { readonly aborted: boolean; throwIfAborted(): void };
}): Promise<VerifiedFilm>;

export interface Target { name: string; kind: 'model' | 'game' | 'film'; path: string }
export type MapSlot = 'texture' | 'normalMap' | 'surfaceMap' | 'glowMap' | 'shadeMap';
export interface MapImage {
  id: string;
  width: number;
  height: number;
  /** RGBA8, rows from the top. Base color and emission are sRGB. */
  pixels: Uint8Array;
}
export interface SurfaceGroup {
  /** sRGB hex, such as "#4da98d". */
  color: string;
  /** The part key given with namedPart(), or null. */
  part: string | null;
  /** True where the source gave no material(); metallic and roughness are then the values a GLB export writes. */
  plain: boolean;
  /** Display both sides of each triangle. Defaults to false. */
  doubleSided?: boolean;
  metallic: number;
  roughness: number;
  /** Directional GGX reflection. Rotation is in radians from the tangent toward the bitangent. */
  anisotropy?: { strength: number; rotation: number };
  /** Thin-film optical layer, with physical thickness in nanometers. */
  iridescence?: { thicknessNm: number; ior: number; amount: number };
  /** Strength and roughness of a dielectric top layer, when present. */
  clearcoat?: number;
  clearcoatRoughness?: number;
  /** Transmission and absorption. Lengths are in meters, tint is an sRGB hex color. */
  glass?: { thickness: number; ior: number; tint: string; distance: number; amount: number; dispersion: number };
  /** sRGB hex of the glow color. */
  emissive: string;
  /** Multiplier on linear emitted radiance. Defaults to 1. */
  emissiveStrength?: number;
  opacity: number;
  /** Image data shared by ID within this mesh. Repeat scale is already in uvs. */
  maps?: Partial<Record<MapSlot, MapImage>>;
  soft?: boolean;
  /** With soft sampling, defaults to eight taps and interpolation of sRGB codes. Data maps stay linear. */
  filter?: { taps: number; linear: boolean };
  repeat?: boolean;
  normalScale?: number;
  normalRepeat?: number;
  /** Independent texture layouts. Shift holds offset U,V, rotation in radians and scale U,V. */
  placements?: Partial<Record<MapSlot, {
    set: 0 | 1; shift: [number, number, number, number, number]; wrap: boolean;
  }>>;
  /** Three indices into positions for each triangle. */
  indices: Uint16Array | Uint32Array;
}
export interface Mesh {
  /** x, y, z of each point, in meters, +y up. */
  positions: Float32Array;
  normals: Float32Array;
  /** Linear RGBA multipliers per vertex. Divide by 65535, or use a normalized GPU attribute. */
  colors?: Uint16Array;
  uvs?: Float32Array;
  uvs1?: Float32Array;
  /** xyz unit tangent and w handedness for each vertex. */
  tangents?: Float32Array;
  bounds: { min: [number, number, number]; max: [number, number, number] };
  groups: SurfaceGroup[];
  surfaceBake?: { time: number; patterns: number; atlases: number; textures: number; bytes: number };
}
/** Coordinates in [0, 1] measured from the top left of the game picture. */
export interface GamePointer { x: number; y: number; phase: 'hover' | 'press' | 'hold' }
export type GameKey = 'up' | 'down' | 'left' | 'right' | 'action';
export interface GameSnapshot {
  tick: number;
  /** The game's state record, copied. */
  state: Record<string, unknown>;
  /** Events the last tick emitted. */
  events: { id: string; fields: Record<string, unknown> }[];
  /** HUD items as laid out for this state; positions are shares of the view. */
  hud: Record<string, unknown>[];
  /** Final score in source-language wording when the result function returns Some. */
  result?: { title: string; detail: string; score: number | null; unit: string; digits: number; lower: boolean };
  /** A grid game's drawn tiles. */
  tiles?: { x: number; y: number; color: string }[];
}
export interface FrameGlbOptions {
  /** Group repeated opaque meshes with EXT_mesh_gpu_instancing. Off by default. */
  instancing?: boolean;
}
export interface GameRun {
  snapshot(): GameSnapshot;
  /** One tick. Optional axes are [right, up] from −1 to 1. Digital directions take priority on each axis. */
  step(keys?: GameKey[], axes?: readonly [number, number], pointer?: GamePointer): GameSnapshot;
  /** A stage game's current view from the software renderer, as PNG bytes. No HUD. */
  framePng(width: number, height: number): Uint8Array;
  /** Current stage pose, camera and lights as binary glTF. Aspect defaults to 16:9. */
  frameGlb(width?: number, height?: number, options?: FrameGlbOptions): Uint8Array;
}
export interface Game { kind: 'grid' | 'stage'; tickRate: number; keys: GameKey[]; start(): GameRun }
/** Declared work for one selected delivery, before any cache reuse. */
export interface RenderUsage {
  frames: number;
  /** Selected span, rounded up to whole milliseconds. */
  durationMs: number;
  /** Output width × height, before supersampling. */
  framePixels: number;
  subframes: number;
  /** Raster grids including time samples, aperture views and visible insets. */
  samplePixels: number;
  primaryRays: number;
  causticPhotons: number;
  /** Stereo sample frames across all WAVs plus worst-case loudness analysis. */
  audioFrames: number;
}
export type RenderBudget = Partial<RenderUsage>;
export interface RenderEstimate {
  target: string; fingerprint: string; rate: string; duration: string; frames: number;
  range: [number, number]; selectedDuration: string;
  kind: 'png' | 'png-wav' | 'mp4' | 'wave-pcm-s16le';
  usage: RenderUsage; limits?: RenderBudget;
  width?: number; height?: number; renderer?: 'software' | 'webgl' | 'webgpu';
  layout?: 'landscape' | 'portrait'; preset?: PictureOptions['preset'];
  quality?: { spatial: 1 | 2; temporal: number; shutterDegrees: number; rasterSize: [number, number]; shutterTrack?: boolean };
  sampleTimes?: string[]; frameShutterDegrees?: number;
  work?: { frames: number; subframes: number; rasterPixels: number; rgbaBytes: number;
    lensViews?: number; primaryRays?: number; causticPhotons?: number };
  sampleRate?: number; sampleRange?: [number, number]; tracks?: number; pcmBytes?: number; analysisFrames?: number;
}
export interface DeliverOptions {
  /** Optional nonnegative integer ceilings. Stricter than or equal to the project caps. */
  budget?: RenderBudget;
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
export interface PictureOptions extends FrameSampling {
  preset?: 'proxy' | '1080p' | '4k';
}
export interface FrameDelivery {
  target: string; frames: number; width: number; height: number; frame: number;
  output: string; time: string; sampleTimes: string[]; reusedFrames: number;
}
export interface RangeDelivery {
  target: string; frames: number; width: number; height: number;
  range: [number, number]; sequence: string; reusedFrames: number;
}
type FilmSelection = { frame?: never; range?: never };
type OneFrame = { frame: number; range?: never; shot?: never };
type FrameRange = { range: readonly [number, number]; frame?: never; shot?: never };
type PngOptions = Pick<DeliverOptions, 'size' | 'portrait' | 'budget'> & PictureOptions & { pngOnly?: boolean };
type BrowserOptions = { renderer?: 'webgl' | 'webgpu'; chrome?: string };
export interface EstimateOptions extends DeliverOptions, PictureOptions {
  renderer?: 'software' | 'webgl' | 'webgpu'; chrome?: string; pngOnly?: boolean;
  /** Select one frame, one half-open range or one named shot. */
  frame?: number; range?: readonly [number, number];
}
/** Paths are relative to the project. */
export interface Delivery { target: string; frames: number; output: string; audio?: string; manifest: string; reusedDelivery: boolean; reusedFrames?: number; reusedFromRevision?: number; [detail: string]: unknown }
export interface BuildResult { target: string; output: string; manifest: string; fingerprint: string; cached: boolean }
export interface FrameRequest {
  /** Absolute, zero-based index in the full film, including for named shots. */
  index: number;
  width: number;
  height: number;
  /** Exact timeline position in seconds, followed by its floating-point value. */
  time: string;
  seconds: number;
}
export interface FrameProgress extends FrameRequest { completed: number; total: number; reused: boolean }
/** A non-interlaced 8-bit RGB/RGBA PNG, or straight top-down sRGB pixels. */
export type FrameInput = Uint8Array | { width: number; height: number; pixels: Uint8Array | Uint8ClampedArray };
export interface CustomRenderOptions extends Omit<DeliverOptions, 'audioOnly'> {
  /** Stable identity, including version and all settings affecting the picture. Stored in the manifest. */
  key: string;
  frame(request: FrameRequest): FrameInput | Promise<FrameInput>;
  /** Every selected frame index once. Defaults to timeline order. */
  order?: readonly number[];
  progress?(result: FrameProgress): void | Promise<void>;
  /** An AbortSignal. Checked between frames and before encoding. */
  signal?: { throwIfAborted(): void };
  /** Keep the picture sequence and WAV without writing an MP4. */
  pngOnly?: boolean;
}
export interface CustomDelivery {
  target: string; frames: number; output?: string; sequence: string; audio: string; manifest: string;
  frameDigest: string; reusedFrames: number; reusedDelivery: boolean;
  /** Frames copied from unchanged shots in a previous revision, included in reusedFrames. Omitted when zero. */
  reusedFromRevision?: number;
  [detail: string]: unknown;
}
export interface FramingOptions extends Pick<DeliverOptions, 'size' | 'portrait' | 'shot'> {
  preset?: PictureOptions['preset'];
  /** Use at most one selector. A range includes its first frame and excludes its last. */
  frame?: number;
  range?: readonly [number, number];
  subject?: string;
  /** Exact named part of the subject. Enables the crop check with margin 0 by default. */
  part?: string;
  stride?: number;
  /** Minimum camera depth in metres, including geometry before the near plane. */
  clearance?: number;
  /** With a subject, require this fraction of each dimension at all four edges. 0 checks for crops. */
  margin?: number;
}
export type FramingFlag = 'no-camera' | 'missing' | 'missing-part' | 'unsampled' | 'sparse' | 'blocked' | 'mostly-blocked' | 'clearance' | 'margin';
export interface FramingSample {
  frame: number; shot?: string; flags: FramingFlag[];
  close?: number;
  nearest?: { object: string; depth: number };
  subject?: {
    depth: number;
    /** Projected origin relative to the picture's top-left. Can fall outside [0, 1]. */
    anchor?: [number, number];
    /** Present with margin and posed triangles. The rectangle is undefined across a perspective eye plane. */
    extent?: {
      depth: [number, number];
      rect?: [left: number, top: number, right: number, bottom: number];
      outside: ('near' | 'far' | 'left' | 'top' | 'right' | 'bottom')[];
    };
    visible: number; potential: number; coverage: number;
    /** Null with no silhouette hits or fewer than four when selecting a part. */
    visibility: number | null;
    blockers: { object: string; part?: string; count: number }[];
  };
}
export interface FramingReport {
  target: string; width: number; height: number;
  range: [number, number]; grid: [number, number]; stride: number; clearance: number;
  subject?: string; part?: string; margin?: number; flagged: number; samples: FramingSample[];
}
export interface FrameSampling {
  /** Render at one or two times the size on each axis. */
  spatial?: 1 | 2;
  /** Sample 1–32 poses per frame. One uses the frame start. */
  temporal?: number;
  /** Fallback shutter angle in degrees for shots without a shutter track. */
  shutter?: number;
}
export interface Film {
  frames: number;
  fps: number;
  seconds: number;
  /** One frame drawn by the software renderer: straight RGBA, 8 bits a channel, rows from the top. No sound. */
  frame(index: number, width: number, height: number, options?: FrameSampling): { width: number; height: number; pixels: Uint8ClampedArray };
  /** Sample the 3D base track with a centre-of-lens grid, treating triangles as opaque. */
  framing(options?: FramingOptions): FramingReport;
  framePng(index: number, width: number, height: number, options?: FrameSampling): Uint8Array;
  /** Freeze a 3D shot or stage take as binary glTF. Width and height set the camera aspect. */
  frameGlb(index: number, width?: number, height?: number, options?: FrameGlbOptions): Uint8Array;
  /** Split each interval between displayed poses into 1–8 equal steps (default 1).
   * Over [first, last), hold the last pose by default. For a repeating
   * shot, loop samples the last interval and closes on the first pose.
   * motionKeys adds authored pose, joint and linear morph key times.
   * Width and height set camera aspect only. */
  animationGlb(options: { range?: readonly [number, number]; width?: number; height?: number; subdivisions?: number; loop?: boolean; motionKeys?: boolean }): Uint8Array;
  /** Animate a single 3D clip over the half-open frame range [first, last). */
  animationGlb(first?: number, last?: number, width?: number, height?: number): Uint8Array;
  /** Lossless scene-linear OpenEXR, associated alpha. Traced 3D shots without layers only. */
  frameExr(index: number, width: number, height: number,
    options?: FrameSampling & { passes?: boolean }): Uint8Array;
  /** The whole film's mixed sound, each channel from -1 to 1, as the WAV delivery holds it (16 bits a sample). */
  sound(sampleRate?: number): { sampleRate: number; left: Float32Array; right: Float32Array };
  /** Inspect the selected work and enforce the same limits as delivery, without writing files. */
  estimate(options?: EstimateOptions): RenderEstimate;
  /** One PNG or a half-open PNG sequence. With audioOnly, write the matching WAV instead. */
  deliver(options: DeliverOptions & (OneFrame | FrameRange) & { audioOnly: true }): Delivery;
  deliver(options: PngOptions & OneFrame): FrameDelivery;
  deliver(options: PngOptions & FrameRange): RangeDelivery;
  /** Writes the film (MP4 and WAV; needs FFmpeg) or only its sound into the project's build folder, as `riffglass render` does. */
  deliver(options: Omit<DeliverOptions, 'audioOnly'> & PictureOptions & FilmSelection & { pngOnly: true }): CustomDelivery;
  deliver(options?: DeliverOptions & PictureOptions & FilmSelection & { pngOnly?: false }): Delivery;
  deliver(options: Omit<DeliverOptions, 'audioOnly'> & PictureOptions & FilmSelection & { pngOnly: boolean }): CustomDelivery;
  /** Same checkpoints, lens, shutter and delivery through headless Chromium. */
  deliverBrowser(options: BrowserOptions & PngOptions & OneFrame): Promise<FrameDelivery & { browserStarted: boolean }>;
  deliverBrowser(options: BrowserOptions & PngOptions & FrameRange): Promise<RangeDelivery & { browserStarted: boolean }>;
  deliverBrowser(options?: Omit<DeliverOptions, 'audioOnly'> & PictureOptions & BrowserOptions & FilmSelection &
    { pngOnly?: boolean }): Promise<CustomDelivery & { browserStarted: boolean }>;
  /** Supply finished pictures for the same resumable timeline, sound mix and MP4 delivery. */
  deliverWith(options: CustomRenderOptions): Promise<CustomDelivery>;
}
export type InspectionAngle = 'front' | 'quarter' | 'right' | 'back' | 'left' | 'high' | 'low' | 'rear';
export interface InspectionOptions {
  /** Tile dimensions WIDTHxHEIGHT. Both sides even, 64–320. */
  size?: string;
  /** Mesh views. Choose up to eight distinct directions. */
  views?: readonly InspectionAngle[];
  /** Bounded mesh surface checks. Give two part keys to focus on one pair. */
  contacts?: true | readonly [string, string];
  /** Absolute zero-based film frames. Preserves order. */
  frames?: readonly number[];
  /** Auto-select 2–8 tiles. Mutually exclusive with frames. */
  count?: number;
  shot?: string;
  subject?: string;
  /** Exact named part of a mesh or of the selected film subject for visibility checks. */
  part?: string;
  /** Optional event field indicating contact time within the recorded tick, from 0 to 1. */
  eventFraction?: string;
  margin?: number;
}
export interface EdgeDistribution {
  p10: number; median: number; p90: number;
}
export interface PartContrast {
  pixels: number; touchesBorder: boolean; pairs: number; excludedPairs: number;
  /** Adjacent in-frame OKLab differences across the visible part edge. */
  deltaE: EdgeDistribution | null; deltaL: EdgeDistribution | null;
  deltaC: EdgeDistribution | null; deltaAB: EdgeDistribution | null;
  nearEqualThreshold: number; nearEqualPairs: number; nearEqualFraction: number | null;
}
export interface InspectionTile {
  /** Top left of the unlabelled image within the PNG, in pixels. */
  x: number; y: number; kind: string; flags: FramingFlag[];
  view?: InspectionAngle; partIndices?: number[]; partIndicesTotal?: number; coverage?: number;
  frame?: number; time?: string; shot?: string; reasons?: string[]; change?: number;
  event?: { id: string; tick: number; fraction?: number }; composite?: boolean;
  camera?: { mode: string; eye: Vector3; target: Vector3; size: number; roll?: number; shift?: number[] };
  objectCount?: number; visible?: string[]; visibleTotal?: number; unsampled?: string[]; unsampledTotal?: number;
  pose?: { position: Vector3; yaw: number; scale: number; spin?: number[] };
  /** Film subject or selected mesh part. Mesh coverage above always measures the full model. */
  subject?: FramingSample['subject'] & { blockersTotal?: number };
  /** Selected part only. No usable boundary means null distributions. */
  contrast?: PartContrast | { reason: 'requires-single-lit-view' | 'transparent' };
}
export type ContactKind = 'crossing' | 'coincident' | 'inside' | 'clearance' | 'gap' | 'touch';
export interface PartContact {
  parts: [string, string];
  kind: ContactKind;
  /** Minimum surface distance and contact tolerance, in metres. */
  distance: number; tolerance: number;
  /** Point on the first surface and offset from it to the second surface. */
  point: Vector3; delta?: Vector3;
  /** Which of the two witnesses showed nonzero winding in the other group. */
  witness?: 0 | 1;
  /** World bounds that meet at opposite extremes within tolerance. */
  touchAxes?: ('x' | 'y' | 'z')[];
}
export interface PartContactReport {
  units: 'm'; total: number;
  /** Exact surface measurements, bounds-only separations and remaining pairs respectively. */
  checked: number; separatedByBounds: number; unchecked: number;
  /** Only pairs with a surface measurement contribute to counts. */
  counts: Partial<Record<ContactKind, number>>;
  /** Up to twelve pairs. Use a focused request for a pair omitted from the summary. */
  shown: PartContact[];
  /** Number of triangle pairs examined. */
  tests: number;
  /** Sets of report.parts indices. Only in summaries with zero unchecked pairs. */
  surfaceGroups?: number[][];
  limited?: ('parts' | 'pairs' | 'triangles' | 'work')[];
}
export interface InspectionReport {
  target: string; type: 'Mesh' | 'Video'; fingerprint: string; sha256: string;
  quality: 'layout' | 'studio';
  width: number; height: number; columns: number; tile: { width: number; height: number };
  grid: [number, number]; tiles: InspectionTile[]; distinctImages: number; flagged: number;
  bounds?: [number, number][]; pieces?: number; triangles?: number; parts?: string[]; partsTotal?: number;
  unsampledParts?: number[]; unsampledPartsTotal?: number;
  contacts?: PartContactReport;
  frames?: number; fps?: string; duration?: string; range?: [number, number];
  cuts?: number; eventFrames?: number; eventFraction?: string; keyFrames?: number; probes?: number; probeShadowLimit?: number; markerLimit?: number;
  /** Automatic probes resized from the requested tile when small text would overflow. */
  textProbes?: number;
  subject?: string; part?: string; margin?: number;
  visibleKeys?: string[]; visibleKeysTotal?: number; unsampledKeys?: string[]; unsampledKeysTotal?: number;
  /** Number of distinct base camera and rigid subject transforms across sampled tiles. */
  cameraStates?: number; subjectPoses?: number;
  /** Subject origin travel in metres between automatic probes within 3D shots and continuous interpolated stage recordings. */
  subjectTravel?: number;
}
export interface Inspection { png: Uint8Array; report: InspectionReport }

export interface ControlChoice<T> { readonly label: string; readonly value: T }
interface ControlInfo {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly description: string;
  readonly path: string;
  readonly location: Readonly<Location>;
  readonly sha256: string;
  readonly readOnly: boolean;
  readonly aliases?: readonly string[];
}

export type ProjectControl = ControlInfo & (
  | { readonly kind: 'string'; readonly type: 'String'; readonly unit: ''; readonly value: string;
      readonly format?: 'hex6'; readonly choices?: readonly ControlChoice<string>[] }
  | { readonly kind: 'boolean'; readonly type: 'Bool'; readonly unit: ''; readonly value: boolean;
      readonly choices?: readonly ControlChoice<boolean>[] }
  | ({ readonly kind: 'number'; readonly value: number; readonly min: number; readonly max: number; readonly step: number } & (
      | { readonly type: 'Int'; readonly unit: ''; readonly choices?: readonly ControlChoice<number>[] }
      | { readonly type: 'Float'; readonly unit: '' }
      | { readonly type: 'Length'; readonly unit: 'm' }
      | { readonly type: 'Time'; readonly unit: 's' | 'ms' }
      | { readonly type: 'Angle'; readonly unit: 'deg' }
      | { readonly type: 'Pixels'; readonly unit: 'px' }
    ))
);

/** Keep each proposed value paired with its declared type. Numbers use the authored unit. */
type ControlAssignment = {
  [C in ProjectControl as C['type']]: Pick<C, 'type' | 'value'>;
}[ProjectControl['type']];

export type ControlProposal = ControlAssignment & {
  readonly status: 'proposed';
  readonly target: string;
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly expectedSha256: string;
  readonly revision: string;
  /** UTF-16 index into the original module. */
  readonly offset: number;
  readonly before: string;
  readonly after: string;
  readonly affectedTargets: readonly string[];
} | {
  readonly status: 'declined';
  readonly target: string;
  readonly reason: string;
  readonly candidates: readonly string[];
};

/** Options present only when applicable. Values and inclusive bounds use the authored unit. */
export interface ControlSheetOptions {
  readonly label?: string;
  readonly unit?: Exclude<ProjectControl['unit'], ''>;
  readonly range?: readonly [min: number, max: number];
  readonly step?: number;
  readonly format?: 'hex6';
  readonly readOnly?: boolean;
  readonly aliases?: readonly string[];
  readonly choices?: readonly (readonly [label: string, value: ProjectControl['value']])[];
  /** Other exports using this control, including dormant branches and settings. */
  readonly also?: readonly string[];
}

export interface ControlSheet {
  readonly target: string;
  readonly sheetRevision: string;
  readonly columns: readonly ['id', 'type', 'value', 'options?'];
  readonly rows: readonly (readonly [id: string, type: ProjectControl['type'], value: ProjectControl['value'], options?: ControlSheetOptions])[];
}

export interface ControlSelection {
  readonly sheetRevision: string;
  readonly selection: readonly [id: string, value: ProjectControl['value']] | null;
  readonly requirePart?: never;
  readonly requireChange?: never;
  readonly preserveTargets?: readonly string[];
}

export type PartLengthField = 'width' | 'height' | 'depth' | 'radius' | 'x' | 'y' | 'z';

type SpatialRow<Shape extends string, Dimensions> = readonly [
  part: string, shape: Shape, at: readonly [x: number, y: number, z: number],
  dimensions: Readonly<Dimensions>, paint: string | null
];
type BoxDimensions = { width: number; height: number; depth: number };
export type PartSpaceRow =
  | SpatialRow<'box', BoxDimensions>
  | SpatialRow<'roundedBox', BoxDimensions & { bevel: number }>
  | SpatialRow<'cone' | 'cylinder', { radius: number; height: number }>
  | SpatialRow<'sphere', { radius: number }>;
export interface SpatialPartSheet extends PartSheet {
  /** Editable target followed by the other exports that use its fields. */
  readonly exports: readonly { readonly name: string; readonly path: string }[];
  /** Authored primitive inputs in metres. Only entries in the outer rows are editable. */
  readonly spatial: { readonly reason: string } | {
    readonly unit: 'm';
    readonly columns: readonly ['part', 'shape', 'at', 'dimensions', 'paint'];
    readonly rows: readonly PartSpaceRow[];
  };
}

export interface PartSheet {
  readonly target: string;
  readonly sheetRevision: string;
  readonly unit: 'm';
  readonly columns: readonly ['part', 'field', 'value', 'range', 'also'];
  readonly rows: readonly (
    | readonly [part: string, field: PartLengthField, value: number, range: readonly [number, number], also: readonly string[]]
    | readonly [part: string, field: 'color', value: string, range: null, also: readonly string[]]
  )[];
}

/** Each locked field affects at least one preserved export. Other validation still applies. */
export interface ProtectedPartSheet extends Pick<PartSheet, 'target' | 'sheetRevision' | 'unit'> {
  readonly preserveTargets: readonly string[];
  readonly columns: readonly ['part', 'field', 'value', 'range', 'locked'];
  readonly rows: readonly (
    | readonly [part: string, field: PartLengthField, value: number, range: readonly [number, number], locked: boolean]
    | readonly [part: string, field: 'color', value: string, range: null, locked: boolean]
  )[];
}

type PartCriteria = {
  readonly shape: PartSpaceRow[1];
  /** Current #RRGGBB, or null for no explicit paint. */
  readonly paint: string | null;
  /** Compare saved local origins after filtering by shape and paint. Requires at least two matches. */
  readonly extreme: 'leftmost' | 'rightmost' | 'lowest' | 'highest' | 'backmost' | 'frontmost';
};
export type PartRequirement = {
  [K in keyof PartCriteria]: Pick<PartCriteria, K> & Partial<PartCriteria>
}[keyof PartCriteria];

export type PartChangeRequirement =
  | readonly [field: PartLengthField | 'diameter' | 'color']
  | readonly [field: PartLengthField | 'diameter' | 'color', value: string]
  | readonly [field: PartLengthField | 'diameter', operation: 'by', signedDelta: string];

export interface PartSelection {
  /** Independent field and optional final value or change from the saved value. Does not select a part. */
  readonly requireChange?: PartChangeRequirement;
  /** Independent host constraint. Decline unless the selected key is the unique match. */
  readonly requirePart?: PartRequirement;
  readonly sheetRevision: string;
  /** A measured length, a signed change in m, cm or mm, a hex6 color, or a refusal. */
  readonly part: readonly [part: string, field: PartLengthField | 'diameter' | 'color', value: string]
    | readonly [part: string, field: PartLengthField | 'diameter', operation: 'by', delta: string]
    | null;
  readonly preserveTargets?: readonly string[];
}

/** Apply the same measurement to every matching primitive on the saved sheet. */
export interface PartSetRequest {
  readonly sheetRevision: string;
  readonly shape: PartCriteria['shape'];
  /** Current #RRGGBB, or null for no explicit paint. */
  readonly paint: string | null;
  /** Exact number of matches, including fixed parts. */
  readonly count: 2 | 3 | 4 | 5 | 6 | 7 | 8;
  readonly change: Exclude<PartChangeRequirement, readonly [string]>;
  readonly preserveTargets?: readonly string[];
}

export type PartSetPreview = {
  readonly status: 'declined'; readonly target: string; readonly reason: string;
} | {
  readonly status: 'proposed';
  readonly target: string;
  readonly sheetRevision: string;
  readonly path: string;
  readonly expectedSha256: string;
  readonly affectedTargets: readonly string[];
  /** Stored fields in ascending UTF-16 offset order. Diameters update radii in metres. */
  readonly edits: readonly ({
    readonly part: string; readonly declaration: string;
    readonly offset: number; readonly before: string; readonly after: string;
  } & ({ readonly field: PartLengthField; readonly value: number } | { readonly field: 'color'; readonly value: string }))[];
  readonly inspection: Inspection;
  readonly comparison?: NonNullable<Extract<ControlPreview, { status: 'proposed' }>['comparison']>;
};

export interface ControlPreviewOptions extends InspectionOptions {
  /** Also inspect the saved values at the same angles or absolute frames. */
  compare?: boolean;
}

export type ControlPreview = Extract<ControlProposal, { status: 'declined' }> |
  (Extract<ControlProposal, { status: 'proposed' }> & {
    readonly inspection: Inspection;
    readonly comparison?: {
      readonly saved: Inspection;
      /** Exact RGBA changes per picture in sheet order, excluding the label band. */
      readonly changedPixels: readonly number[];
    };
  });

export interface OrbitRequest {
  readonly sheetRevision: string;
  readonly shot: string;
  /** Exact key on the product mesh, including copy prefixes. */
  readonly part: string;
  /** ID of this shot's start angle in the film control sheet. */
  readonly control: string;
  /** Even WIDTHxHEIGHT from 64 to 320 on each axis, at the authored aspect. */
  readonly size: string;
  /** Maximum absolute change in degrees, an integer from 0 to 180. */
  readonly limit: number;
}

export interface OrbitTrial {
  readonly start: number;
  readonly offset: number;
  readonly eligible: boolean;
  readonly reason?: string;
  readonly samples: readonly FramingSample[];
}

export type OrbitPreview = {
  readonly status: 'declined';
  readonly target: string;
  readonly reason: string;
  readonly search?: { readonly trials: readonly OrbitTrial[] };
} | (Extract<ControlPreview, { status: 'proposed'; type: 'Angle' }> & {
  readonly comparison: NonNullable<Extract<ControlPreview, { status: 'proposed' }>['comparison']>;
  /** The saved shot is trial zero. Winner is an index into trials. */
  readonly search: { readonly trials: readonly OrbitTrial[]; readonly winner: number };
});

export type PlacementSide = Exclude<ModelPlacement['side'], 'center'>;
interface PlacementRelation { readonly support: string; readonly side: PlacementSide }
export interface PlacementSheet {
  readonly target: string;
  readonly sheetRevision: string;
  /** A part without a support may anchor a move but cannot itself be moved. */
  readonly parts: readonly ({ readonly key: string } & (PlacementRelation | { support?: never; side?: never }))[];
  readonly passive?: readonly string[];
  readonly reason?: string;
}
export interface PlacementRequest extends PlacementRelation {
  /** Let the overall fitted size change to keep all pieces at the saved scale. */
  readonly keepPartSizes?: true;
  readonly sheetRevision: string;
  readonly child: string;
  readonly preserveTargets?: readonly string[];
}
export interface PlacementDirection {
  /** Let the overall fitted size change to keep all pieces at the saved scale. */
  readonly keepPartSizes?: true;
  readonly sheetRevision: string;
  /** One explicit change of face or support in English. */
  readonly move: string;
  readonly preserveTargets?: readonly string[];
  readonly child?: never;
  readonly support?: never;
  readonly side?: never;
}
export interface PlacementAudit {
  readonly eligible: boolean;
  readonly units: 'm';
  /** Each before/after box lists the low and high extremes for x, y and z. */
  readonly moved: readonly {
    readonly key: string;
    readonly before: readonly (readonly [number, number])[];
    readonly after: readonly (readonly [number, number])[];
    readonly delta: Vector3;
  }[];
  readonly changed: readonly string[];
  readonly unexpected: readonly string[];
  readonly reasons: readonly string[];
  readonly contact?: PartContact | { parts: [string, string]; kind: 'separated' | 'unchecked' };
  readonly contacts?: Pick<PartContactReport, 'total' | 'checked' | 'separatedByBounds' | 'unchecked' | 'counts'>;
  readonly risk?: { parts: [string, string]; kind: ContactKind | 'new-touch' | 'unverified-touch' | 'unchecked' };
}
export type PlacementPreview = {
  readonly status: 'declined'; readonly target: string; readonly reason: string;
  readonly audit?: PlacementAudit;
} | (Omit<PlacementRequest, 'preserveTargets'> & {
  readonly status: 'proposed';
  readonly target: string;
  /** Present only when the fitted dimension changes. Distances are in metres. */
  readonly fit?: {
    readonly declaration: string;
    readonly axis: 'width' | 'height' | 'depth';
    readonly before: number;
    readonly after: number;
  };
  readonly previous: PlacementRelation;
  readonly followers: readonly string[];
  readonly affectedTargets: readonly string[];
  readonly path: string;
  readonly declaration: string;
  readonly expectedSha256: string;
  readonly revision: string;
  readonly fingerprint: string;
  readonly previewFingerprint: string;
  /** Ascending UTF-16 offsets in the original source. */
  readonly edits: readonly { offset: number; before: string; after: string }[];
  readonly audit: PlacementAudit;
  readonly inspection: Inspection;
  readonly comparison?: NonNullable<Extract<ControlPreview, { status: 'proposed' }>['comparison']>;
});

export interface Project {
  root: string;
  name: string | null;
  targets(): Target[];
  /** Authoring controls reachable from this export, including read-only imports. */
  controls(name: string): ProjectControl[];
  /** Compact controls and a revision bound to this export and all loaded modules. */
  controlSheet(name: string): ControlSheet;
  /** Direct, unique fields of named mesh parts. Unsupported constructions return no rows. */
  partSheet(name: string, options: { spatial: true; preserveTargets: readonly string[] }):
    ProtectedPartSheet & Pick<SpatialPartSheet, 'spatial' | 'exports'>;
  partSheet(name: string, options: { spatial?: boolean; preserveTargets: readonly string[] }): ProtectedPartSheet;
  partSheet(name: string, options: { spatial: true; preserveTargets?: never }): SpatialPartSheet;
  partSheet(name: string, options?: { spatial?: boolean; preserveTargets?: never }): PartSheet;
  /** List existing face attachments in a direct primitive assembly. */
  placementSheet(name: string): PlacementSheet;
  /** Search a blocked product detail shot for a better start. No file writes. */
  previewOrbit(name: string, request: OrbitRequest): OrbitPreview;
  /** Inspect one complete set of matching parts in a single module. No source writes. */
  previewPartSet(name: string, request: PartSetRequest,
    options?: Pick<ControlPreviewOptions, 'compare' | 'size' | 'views' | 'part' | 'contacts'>): PartSetPreview;
  /** Verify contact and motion in both meshes before inspecting a draft. No source writes. */
  previewPlacement(name: string, request: (PlacementRequest & { move?: never }) | PlacementDirection,
    options?: Pick<ControlPreviewOptions, 'compare' | 'size' | 'views' | 'part' | 'contacts'>): PlacementPreview;
  /** Propose one changed literal on this source snapshot. No evaluation or disk writes. */
  proposeControl(name: string, request: string | ControlSelection | PartSelection): ControlProposal;
  /** Inspect an unsaved control change. Refuses stale input. No file writes. */
  previewControl(name: string, request: string | ControlSelection | PartSelection, options?: ControlPreviewOptions): ControlPreview;
  /** In-memory labelled contact sheet of a model or film. No file operations on output. */
  inspect(name: string, options?: InspectionOptions): Inspection;
  mesh(name: string): Mesh;
  /** GLB bytes without writing files. Set editable to give each named part its own mesh node. */
  modelGlb(name: string, options?: { editable?: boolean }): Uint8Array;
  film(name: string): Film;
  /** A game written with a step rule (a grid or stage game). A rally game throws RG404. */
  game(name: string): Game;
  build(name: string, options?: { editable?: boolean }): BuildResult;
}

type Vector3 = readonly [number, number, number];
export interface ModelPlacement {
  /** A previously declared part ID. */
  part: string;
  /** Front is +Z and above is +Y. */
  side: 'above' | 'below' | 'left' | 'right' | 'front' | 'back' | 'center';
  /** Separation in metres. Negative values overlap. */
  gap?: number;
  /** Match bounding-box edges (-1, +1) or centers (0). Use zero on the gap axis. */
  align?: Vector3;
  /** Add a final XYZ translation in metres. */
  offset?: Vector3;
}
type PartPlacement = {
  id: string;
  /** Rotation about X, Y, Z in degrees before translation. */
  rotate?: Vector3;
} & (
  | { at: Vector3; place?: never }
  | { place: ModelPlacement; at?: never }
) & (
  | { row?: { count: number; gap?: number; axis?: 'x' | 'y' | 'z' }; radial?: never }
  | { radial: { count: number; radius: number; axis?: 'x' | 'y' | 'z' }; row?: never }
);

export type ModelPart = PartPlacement & {
  /** Base sRGB color, #RRGGBB. */
  color: string;
  metallic?: number;
  roughness?: number;
  recipe?: never;
  args?: never;
} & (
  | { shape: 'box'; size: Vector3 }
  | { shape: 'roundedBox'; size: readonly [width: number, height: number, depth: number, radius: number] }
  | { shape: 'sphere'; size: readonly [radius: number] }
  | { shape: 'cylinder' | 'cone'; size: readonly [radius: number, height: number] }
  | { shape: 'torus'; size: readonly [radius: number, tube: number] }
);
/** Shipped procedural assets. Dimensions in metres, angles in degrees, colors in sRGB #RRGGBB. */
export type ModelRecipePart = PartPlacement & {
  shape?: never;
  size?: never;
  color?: never;
  metallic?: never;
  roughness?: never;
} & (
  | { recipe: 'ArcLamp'; args?: {
      height?: number; reach?: number; tilt?: number; color?: string; glow?: number; fine?: boolean;
    } }
  | { recipe: 'DeskFan'; args?: {
      height?: number; tilt?: number; phase?: number; blades?: number; color?: string; vane?: string; fine?: boolean;
    } }
  | { recipe: 'DeskPlant'; args?: {
      /** Omit pot for indigo glaze and a terracotta rim, or supply a #RRGGBB glaze for the whole pot. */
      pot?: string; fine?: boolean;
    } }
  | { recipe: 'FlatFile'; args?: {
      width?: number; depth?: number; drawers?: number; open?: number; color?: string; ink?: string; fine?: boolean;
    } }
  | { recipe: 'Sketchbook'; args?: {
      width?: number; depth?: number; thickness?: number; color?: string; print?: string; ribbon?: string; fine?: boolean;
    } }
  | { recipe: 'CedarPencil'; args?: { length?: number; color?: string; core?: string; tail?: string } }
  | { recipe: 'PencilCup'; args?: {
      radius?: number; height?: number; count?: number; seed?: number; color?: string; accent?: string;
      fine?: boolean; grouped?: boolean;
    } }
);

export interface ModelShot {
  /** Unique lowercase shot name, up to 32 letters, digits or hyphens. */
  id: string;
  /** Exact mesh part key. Omit for the whole model. */
  part?: string;
  /** Seconds, default 2. */
  duration?: number;
  /** Initial camera bearing in degrees. 0 faces the front from +Z. */
  start?: number;
  /** Signed sweep in degrees, default 360. */
  yaw?: number;
  elevation?: number;
  /** Inset per edge as a fraction of the picture. */
  padding?: number;
}

export interface ModelPlan {
  /** 1–8 named camera orbits totalling ≤60 s. Set duration, yaw, elevation and padding per shot. */
  shots?: readonly ModelShot[];
  parts: readonly (ModelPart | ModelRecipePart)[];
  /** Scale the assembled mesh uniformly to this height in metres. */
  height?: number;
  background?: string;
  /** Duration in seconds. Defaults to 2. */
  duration?: number;
  fps?: number;
  /** Unwrapped yaw in degrees. */
  yaw?: number;
  elevation?: number;
  /** Output width divided by height. */
  aspect?: number;
  padding?: number;
}
export type ModelProportion = 'tiny' | 'small' | 'medium' | 'large' | 'narrow' | 'thin' | 'short' | 'deep' | 'broad' | 'flat' | 'tall' | 'wide';
export type ModelLayoutPart = {
  id: string;
  shape: Exclude<ModelPart['shape'], 'roundedBox'>;
  color: string;
  proportion: ModelProportion;
} & (
  | { on?: never; side?: never; count?: 1; axis?: never }
  | { on: string; side: Exclude<ModelPlacement['side'], 'center'> } & (
    | { count?: 1; axis?: never }
    | { count: number; axis: 'x' | 'y' | 'z' }
  )
);
export interface ModelLayout {
  /** Height of the whole assembly in metres. Defaults to 1. */
  height?: number;
  /** One root. Other parts name their support, which can appear later. */
  parts: readonly ModelLayoutPart[];
}
/** Arrange bounding boxes by face for composeModel. Check actual contact and overlap separately. */
export declare function layoutModel(layout: ModelLayout): ModelPlan & { height: number; parts: ModelPart[] };

export interface LayoutCheckPart {
  /** Original layout group and exact fitted mesh key, including any copy prefix. */
  id: string;
  key: string;
  on?: string;
  side?: PlacementSide;
  axis?: 'x' | 'y' | 'z';
}
export interface LayoutIssue {
  kind: 'shared-center' | 'overlap' | 'support-gap' | 'support-axis' | 'unverified';
  parts: [LayoutCheckPart, LayoutCheckPart];
  /** 'separated' is a bounds result. Only measured distances are reported. */
  contact: ContactKind | 'separated' | 'unchecked';
  center?: Vector3;
  distance?: number;
  expectedAxis?: 'x' | 'y' | 'z';
  touchAxes?: ('x' | 'y' | 'z')[];
}
export type LayoutPreflight = { status: 'invalid'; diagnostic: DiagnosticJSON } | {
  status: 'clear' | 'review' | 'incomplete';
  units: 'm';
  attachments: { total: number; verified: number };
  otherTouches: number;
  contacts: Pick<PartContactReport, 'total' | 'checked' | 'separatedByBounds' | 'unchecked' | 'tests'>;
  totalIssues: number;
  /** At most six findings. A shared bounds center alone does not establish overlap. */
  issues: LayoutIssue[];
  hint?: string;
};
/** Check a parsed ModelLayout in memory. Never edits the input or infers the author's intent. */
export declare function preflightLayout(layout: unknown): LayoutPreflight;

export interface LayoutInventory {
  /** Overall height in metres. Defaults to 1. */
  height?: number;
  /** Reviewed groups without any placement fields. */
  parts: readonly (Pick<ModelLayoutPart, 'id' | 'shape' | 'color' | 'proportion' | 'count'> &
    { on?: never; side?: never; axis?: never })[];
}
export type LinkedLayout = Extract<LayoutPreflight, { status: 'invalid' }> |
  (Exclude<LayoutPreflight, { status: 'invalid' }> & {
    layout: ModelLayout & { parts: ModelLayoutPart[] };
    plan: ReturnType<typeof layoutModel>;
  });
/** Link a reviewed inventory with one "id root" or "id face support [axis]" line per group.
 * Check status, otherTouches and agreement with the brief before using the plan. */
export declare function linkLayout(inventory: LayoutInventory, links: string): LinkedLayout;

export interface ModelDraft {
  /** Offsets are zero-based UTF-16 code units, as in brief.slice(start, end).
   * swatch points to the #, including when a name reuses an earlier color. */
  inventory: {
    id: string;
    shape: Exclude<ModelPart['shape'], 'roundedBox'>;
    count: number;
    color: string;
    start: number;
    end: number;
    swatch: number;
    reused?: true;
    proportion?: ModelProportion;
    defaultSide?: true;
  }[];
  /** Explicit overall height limits in metres. Omitted if no height was parsed. */
  height?: [min: number, max: number];
  plan: ModelPlan & { height: number; parts: ModelPart[] };
}
/** Suggest an editable plan for a short English list of colored primitives. No network or model. */
export declare function draftModel(brief: string): ModelDraft;
/** Return named proportions and attachments only if layoutModel reproduces
 * the draft source exactly. Requires explicit faces and single supports. */
export declare function draftLayout(brief: string): ModelLayout & { height: number; parts: ModelLayoutPart[] };
/** Complete updated plan with the edited part ID and its previous and new #RRGGBB swatches. */
export interface ModelRepaint {
  plan: ModelPlan;
  id: string;
  before: string;
  after: string;
}
/** Return a plan with one requested color change. Leaves the original plan untouched. */
export declare function repaintModel(plan: ModelPlan, request: string): ModelRepaint;
/** Generate a self-contained model and turntable clip. Recipes read bundled modules. No project writes. */
export declare function composeModel(plan: ModelPlan): string;
/** Archive the exact UTF-8 bytes of a Riffglass stage capture (/1, /2 or /3) as RGTA/1. */
export declare function packTakeStorage(bytes: Uint8Array): Uint8Array;
/** Validate an RGTA/1 archive and restore the original .take bytes. */
export declare function unpackTakeStorage(bytes: Uint8Array): Uint8Array;
export declare function openProject(directory: string): Project;
export declare function checkSource(text: string, file?: string): DiagnosticJSON[];
export declare function formatSource(text: string, file?: string): string;
