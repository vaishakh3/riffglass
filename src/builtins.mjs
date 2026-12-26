const parameter = (name, annotation, value) => ({
  name, annotation, fallback: value === undefined ? undefined : { kind: 'literal', value },
});
const rail = { params: [
  parameter('path', 'Curve3D'), parameter('from', 'Float', 0), parameter('to', 'Float', 1), parameter('easing', 'String', 'linear'),
], result: 'Clip' };
const shadowMaps = [parameter('size', 'Int', 2048), parameter('levels', 'Int', 3)];
const maskBounds = [
  parameter('x', 'Float', 0), parameter('y', 'Float', 0),
  parameter('width', 'Float', 1), parameter('height', 'Float', 1),
];
const maskEdge = [parameter('feather', 'Float', 0), parameter('invert', 'Bool', false)];

export const builtins = {
  box: { params: [parameter('width', 'Length'), parameter('height', 'Length'), parameter('depth', 'Length')], result: 'Mesh' },
  roundedBox: { params: [
    parameter('width', 'Length'), parameter('height', 'Length'), parameter('depth', 'Length'),
    parameter('radius', 'Length'), parameter('steps', 'Int', 3),
  ], result: 'Mesh' },
  wheel: { params: [parameter('radius', 'Length'), parameter('width', 'Length'), parameter('sides', 'Int', 16)], result: 'Mesh' },
  sphere: { params: [parameter('radius', 'Length'), parameter('sides', 'Int', 24), parameter('bands', 'Int', 0)], result: 'Mesh' },
  cylinder: { params: [parameter('radius', 'Length'), parameter('height', 'Length'), parameter('sides', 'Int', 24)], result: 'Mesh' },
  cone: { params: [parameter('radius', 'Length'), parameter('height', 'Length'), parameter('sides', 'Int', 24)], result: 'Mesh' },
  torus: { params: [parameter('radius', 'Length'), parameter('tube', 'Length'), parameter('sides', 'Int', 24), parameter('bands', 'Int', 0)], result: 'Mesh' },
  point2: { params: [parameter('x', 'Length'), parameter('y', 'Length')], result: 'Point2' },
  section: { params: [
    parameter('z', 'Length'), parameter('width', 'Length'), parameter('height', 'Length'),
    parameter('x', 'Length', 0), parameter('y', 'Length', 0), parameter('exponent', 'Float', 2),
  ], result: 'Section' },
  curve3d: { params: [parameter('points', 'List<Point3>'), parameter('closed', 'Bool', false)], result: 'Curve3D' },
  loft: { params: [parameter('sections', 'List<Section>'), parameter('sides', 'Int', 24), parameter('steps', 'Int', 1)], result: 'Mesh' },
  extrude: { params: [parameter('profile', 'List<Point2>'), parameter('depth', 'Length')], result: 'Mesh' },
  revolve: { params: [parameter('profile', 'List<Point2>'), parameter('sides', 'Int', 24)], result: 'Mesh' },
  merge: { params: [parameter('meshes', 'List<Mesh>')], result: 'Mesh' },
  range: { params: [parameter('end', 'Int')], result: 'List<Int>' },
  abs: { params: [parameter('value', 'Float')], result: 'Float' },
  min: { params: [parameter('a', 'Float'), parameter('b', 'Float')], result: 'Float' },
  max: { params: [parameter('a', 'Float'), parameter('b', 'Float')], result: 'Float' },
  clamp: { params: [parameter('value', 'Float'), parameter('low', 'Float'), parameter('high', 'Float')], result: 'Float' },
  sqrt: { params: [parameter('value', 'Float')], result: 'Float' },
  round: { params: [parameter('value', 'Float')], result: 'Int' },
  roundDown: { params: [parameter('value', 'Float')], result: 'Int' },
  roundUp: { params: [parameter('value', 'Float')], result: 'Int' },
  sin: { params: [parameter('angle', 'Angle')], result: 'Float' },
  cos: { params: [parameter('angle', 'Angle')], result: 'Float' },
  asin: { params: [parameter('value', 'Float')], result: 'Angle' },
  acos: { params: [parameter('value', 'Float')], result: 'Angle' },
  atan2: { params: [parameter('y', 'Float'), parameter('x', 'Float')], result: 'Angle' },
  angleDelta: { params: [parameter('from', 'Angle'), parameter('to', 'Angle')], result: 'Angle' },
  lerp: { params: [parameter('from', 'Float'), parameter('to', 'Float'), parameter('amount', 'Float')], result: 'Float' },
  smoothstep: { params: [parameter('amount', 'Float')], result: 'Float' },
  easeIn: { params: [parameter('amount', 'Float')], result: 'Float' },
  easeOut: { params: [parameter('amount', 'Float')], result: 'Float' },
  seeded: { params: [parameter('seed', 'Int'), parameter('index', 'Int')], result: 'Float' },
  track: { params: [
    parameter('gates', 'List<Length>'), parameter('width', 'Length'),
    parameter('finish', 'Length'), parameter('seed', 'Int', 0),
  ], result: 'Track' },
  rally: { params: [
    parameter('rover', 'Mesh'), parameter('course', 'Track'), parameter('trigger', 'Rule<EntityId,Int,Int>'),
    parameter('view', 'String', 'chase'), parameter('tickRate', 'Int', 60),
    parameter('gameMesh', 'Mesh'), parameter('arch', 'Mesh'),
  ], result: 'Game' },
  takeFile: { params: [parameter('path', 'String')], result: 'Take', effect: 'input' },
  mediaFile: { params: [parameter('path', 'String')], result: 'Media', effect: 'input' },
  textMesh: { params: [
    parameter('text', 'String'), parameter('height', 'Length'), parameter('depth', 'Length', 0.02),
    parameter('tracking', 'Length', 0), parameter('steps', 'Int', 4), parameter('fonts', 'List<Font>', []),
  ], result: 'Mesh', effect: 'mesh-input' },
  meshFile: { params: [
    parameter('path', 'String'), parameter('shapes', 'List<String>', null),
    // Default in the host so existing compiled programs keep their original argument list.
    { name: 'compactSkin', annotation: 'Bool', fallback: { kind: 'host', value: false } },
  ], result: 'Mesh', effect: 'mesh-input' },
  lightsFile: { params: [parameter('path', 'String'), parameter('name', 'String', '')], result: 'LightRig', effect: 'lights-input' },
  viewFile: { params: [parameter('path', 'String'), parameter('name', 'String', '')], result: 'View3D', effect: 'view-input' },
  textureFile: { params: [parameter('path', 'String')], result: 'Texture', effect: 'texture-input' },
  daylight: { params: [parameter('sunFrom', 'Point3'), parameter('turbidity', 'Float', 10), parameter('rayleigh', 'Float', 2), parameter('haze', 'Float', 0.005), parameter('clouds', 'Float', 0)], result: 'Texture', effect: 'texture-input' },
  skyFile: { params: [parameter('path', 'String')], result: 'Texture', effect: 'texture-input' },
  occlusion: { params: [parameter('mesh', 'Mesh'), parameter('size', 'Int', 64)], result: 'Texture', effect: 'texture-input' },
  fieldValue: { params: [parameter('value', 'Float')], result: 'Field' },
  fieldInput: { params: [parameter('name', 'String')], result: 'Field' },
  colorField: { params: [parameter('hex', 'String')], result: 'ColorField' },
  rgbField: { params: [parameter('red', 'Field'), parameter('green', 'Field'), parameter('blue', 'Field')], result: 'ColorField' },
  noiseField: { params: [parameter('x', 'Field'), parameter('y', 'Field'), parameter('seed', 'Int', 0)], result: 'Field' },
  surface: { params: [parameter('color', 'ColorField')], result: 'Surface' },
  bakeSurface: { params: [parameter('surface', 'Surface'), parameter('size', 'Int', 256),
    parameter('map', 'String', 'color'), parameter('time', 'Time', 0)], result: 'Texture', effect: 'texture-input' },
  checker: { params: [parameter('size', 'Int', 64), parameter('cells', 'Int', 8), parameter('first', 'String', '#ffffff'), parameter('second', 'String', '#20242c')], result: 'Texture', effect: 'texture-input' },
  stripes: { params: [parameter('size', 'Int', 64), parameter('bands', 'Int', 8), parameter('first', 'String', '#ffffff'), parameter('second', 'String', '#20242c')], result: 'Texture', effect: 'texture-input' },
  bricks: { params: [parameter('size', 'Int', 128), parameter('rows', 'Int', 8), parameter('first', 'String', '#b5523b'), parameter('second', 'String', '#d8d2c4')], result: 'Texture', effect: 'texture-input' },
  noise: { params: [parameter('size', 'Int', 64), parameter('cells', 'Int', 8), parameter('seed', 'Int', 0), parameter('first', 'String', '#000000'), parameter('second', 'String', '#ffffff'), parameter('layers', 'Int', 1), parameter('ridged', 'Bool', false)], result: 'Texture', effect: 'texture-input' },
  sunlit: { params: [parameter('heights', 'Texture'), parameter('sun', 'Point3'), parameter('shade', 'String', '#602000'), parameter('light', 'String', '#e08060'), parameter('height', 'Float', 8), parameter('low', 'Float', 0.5)], result: 'Texture', effect: 'texture-input' },
  relief: { params: [parameter('texture', 'Texture'), parameter('depth', 'Float', 2)], result: 'Texture', effect: 'texture-input' },
  ripples: { params: [parameter('size', 'Int', 512), parameter('seed', 'Int', 0), parameter('steep', 'Float', 1)], result: 'Texture', effect: 'texture-input' },
  fontFile: { params: [parameter('path', 'String')], result: 'Font', effect: 'input' },
  subtitleFile: { params: [parameter('path', 'String')], result: 'SubtitleTrack', effect: 'input' },
  soundFile: { params: [parameter('path', 'String')], result: 'Sound', effect: 'sound-input' },
  note: { params: [parameter('pitch', 'String'), parameter('beats', 'Float', 1), parameter('gain', 'Float', 1)], result: 'Note' },
  rest: { params: [parameter('beats', 'Float', 1)], result: 'Note' },
  tune: { params: [parameter('tempo', 'Float'), parameter('notes', 'List<Note>'), parameter('wave', 'String', 'triangle')], result: 'Sound' },
  musicLayer: { params: [parameter('sound', 'Sound'), parameter('gain', 'Float', 1), parameter('start', 'Int', 0)], result: 'MusicLayer' },
  tone: { params: [parameter('hz', 'Float'), parameter('duration', 'Time'), parameter('endHz', 'Float', 0)], result: 'Sound' },
  overtone: { params: [
    parameter('ratio', 'Float'), parameter('gain', 'Float'), parameter('halfLife', 'Time'),
  ], result: 'Overtone' },
  resonate: { params: [
    parameter('pitch', 'String'), parameter('duration', 'Time'), parameter('modes', 'List<Overtone>'),
    parameter('attack', 'Time', 0.004), parameter('release', 'Time', 0.04),
  ], result: 'Sound' },
  noiseBand: { params: [
    parameter('hz', 'Float'), parameter('duration', 'Time'), parameter('endHz', 'Float', 0), parameter('q', 'Float', 0.85),
    parameter('seed', 'Int', 0), parameter('attack', 'Time', 0.004), parameter('release', 'Time', 0.035),
  ], result: 'Sound' },
  wallClock: { params: [], result: 'Time', effect: 'clock' },
  follow: { params: [
    parameter('entity', 'Entity'), parameter('distance', 'Length'), parameter('angle', 'Angle', 0), parameter('socket', 'String', ''),
  ], result: 'Camera' },
  card: { params: [
    parameter('title', 'String'), parameter('subtitle', 'String'), parameter('duration', 'Time'),
  ], result: 'Clip' },
  typography: { params: [
    parameter('fonts', 'List<Font>', []), parameter('align', 'String', 'center'),
    parameter('direction', 'String', 'auto'), parameter('safeArea', 'Float', 0.05),
    parameter('captionColor', 'String', '#fff3d8'), parameter('captionBackground', 'String', '#151018'),
    parameter('locale', 'String', 'und'),
  ], result: 'Typography' },
  subtitleCue: { params: [parameter('start', 'Time'), parameter('end', 'Time'), parameter('text', 'String')], result: 'SubtitleCue' },
  subtitles: { params: [parameter('cues', 'List<SubtitleCue>')], result: 'SubtitleTrack' },
  audioLevels: { params: [
    parameter('clip', 'Clip'), parameter('bus', 'String', 'master'), parameter('attack', 'Time', 0.025),
    parameter('release', 'Time', 0.18), parameter('lowHz', 'Float', 0), parameter('highHz', 'Float', 24000),
  ], result: 'AudioLevels', effect: 'audio-levels' },
  audioBus: { params: [parameter('name', 'String'), parameter('gain', 'Float', 1), parameter('pan', 'Float', 0)], result: 'AudioBus' },
  audioKey: { params: [parameter('time', 'Time'), parameter('gain', 'Float', 1), parameter('pan', 'Float', 0)], result: 'AudioKey' },
  showcase: { params: [parameter('mesh', 'Mesh'), parameter('duration', 'Time')], result: 'Clip' },
  compose: { params: [parameter('clips', 'List<Clip>')], result: 'Clip' },
  footage: { params: [parameter('source', 'Media'), parameter('sound', 'Bool', true)], result: 'Clip' },
  imageSequence: { params: [parameter('source', 'Media')], result: 'Clip' },
  still: { params: [parameter('source', 'Media'), parameter('duration', 'Time')], result: 'Clip' },
  label: { params: [
    parameter('text', 'String'), parameter('duration', 'Time'), parameter('color', 'String', '#fff3d8'), parameter('size', 'Pixels', 30),
  ], result: 'Clip' },
  maskPoint: { params: [parameter('x', 'Float'), parameter('y', 'Float')], result: 'MaskPoint' },
  ellipseMask: { params: [...maskBounds, ...maskEdge], result: 'Mask' },
  roundedMask: { params: [...maskBounds, parameter('radius', 'Float', 0.2), ...maskEdge], result: 'Mask' },
  polygonMask: { params: [parameter('points', 'List<MaskPoint>'), ...maskEdge], result: 'Mask' },
  imageMask: { params: [parameter('source', 'Media'), parameter('channel', 'String', 'alpha'), parameter('invert', 'Bool', false)], result: 'Mask' },
  shape: { params: [parameter('outline', 'Mask'), parameter('duration', 'Time'), parameter('fill', 'String', '#fff3d8')], result: 'Clip' },
  dissolve: { params: [parameter('first', 'Clip'), parameter('second', 'Clip'), parameter('overlap', 'Time')], result: 'Clip' },
  point3: { params: [parameter('x', 'Length'), parameter('y', 'Length'), parameter('z', 'Length')], result: 'Point3' },
  sphereBody: { params: [
    parameter('id', 'String'), parameter('at', 'Point3'), parameter('radius', 'Length'), parameter('mass', 'Float', 1),
    parameter('bounce', 'Float', 0), parameter('friction', 'Float', 0.5), parameter('rolling', 'Float', 0),
  ], result: 'SphereBody' },
  body: { params: [
    parameter('id', 'String'), parameter('at', 'Point3'), parameter('half', 'Point3'),
    parameter('mass', 'Float', 1), parameter('bounce', 'Float', 0), parameter('friction', 'Float', 0.5),
  ], result: 'Body' },
  walker: { params: [
    parameter('at', 'Point3'), parameter('half', 'Point3'),
    parameter('speed', 'Length', 4), parameter('jump', 'Length', 1.2), parameter('step', 'Length', 0.3),
  ], result: 'Walker' },
  rampColliders: { params: [
    parameter('id', 'String'), parameter('at', 'Point3'), parameter('half', 'Point3'),
    parameter('toward', 'String', 'x+'), parameter('steps', 'Int', 8), parameter('layer', 'Int', 1),
  ], result: 'List<BoxCollider>' },
  socket3d: { params: [parameter('id', 'String'), parameter('at', 'Point3')], result: 'Socket3D' },
  joint: { params: [parameter('name', 'String'), parameter('at', 'Point3'), parameter('parent', 'String', '')], result: 'Joint' },
  skeleton: { params: [parameter('joints', 'List<Joint>')], result: 'Skeleton' },
  jointKey: { params: [
    parameter('time', 'Time'), parameter('joint', 'String'),
    parameter('pitch', 'Angle', 0), parameter('yaw', 'Angle', 0), parameter('roll', 'Angle', 0),
  ], result: 'JointKey' },
  influence: { params: [parameter('joint', 'String'), parameter('weight', 'Field')], result: 'Influence' },
  jointMotion: { params: [parameter('duration', 'Time'), parameter('keys', 'List<JointKey>'), parameter('loop', 'Bool', true)], result: 'JointMotion' },
  rigidRig: { params: [parameter('id', 'String'), parameter('sockets', 'List<Socket3D>')], result: 'RigidRig' },
  boxCollider: { params: [
    parameter('id', 'String'), parameter('at', 'Point3'), parameter('half', 'Point3'),
    parameter('layer', 'Int', 1), parameter('sensor', 'Bool', false),
  ], result: 'BoxCollider' },
  meshColliders: { params: [
    parameter('id', 'String'), parameter('mesh', 'Mesh'), parameter('at', 'Point3'),
    parameter('layer', 'Int', 1), parameter('sensor', 'Bool', false),
  ], result: 'List<BoxCollider>' },
  collisionWorld: { params: [parameter('boxes', 'List<BoxCollider>')], result: 'CollisionWorld' },
  objectGrid: { params: [
    parameter('objects', 'List<Node3D>'), parameter('cellSize', 'Length', 16),
  ], result: 'ObjectGrid' },
  object3d: { params: [
    parameter('id', 'String'), parameter('mesh', 'Mesh'), parameter('at', 'Point3'), parameter('parent', 'String', ''),
    parameter('yaw', 'Angle', 0), parameter('scale', 'Float', 1), parameter('pitch', 'Angle', 0), parameter('roll', 'Angle', 0),
  ], result: 'Node3D' },
  group3d: { params: [
    parameter('id', 'String'), parameter('at', 'Point3'), parameter('parent', 'String', ''),
    parameter('yaw', 'Angle', 0), parameter('scale', 'Float', 1), parameter('pitch', 'Angle', 0), parameter('roll', 'Angle', 0),
  ], result: 'Node3D' },
  poseKey: { params: [
    parameter('time', 'Time'), parameter('at', 'Point3'), parameter('yaw', 'Angle', 0), parameter('scale', 'Float', 1),
    parameter('pitch', 'Angle', 0), parameter('roll', 'Angle', 0),
  ], result: 'PoseKey' },
  shapeKey: { params: [parameter('time', 'Time'), parameter('amount', 'Float'),
    parameter('incoming', 'Float', 0), parameter('outgoing', 'Float', 0)], result: 'ShapeKey' },
  heightField: { params: [parameter('heights', 'Texture'), parameter('width', 'Length'), parameter('depth', 'Length'), parameter('height', 'Length')], result: 'HeightField' },
  disk: { params: [parameter('radius', 'Length'), parameter('sides', 'Int', 64), parameter('inner', 'Length', 0)], result: 'Mesh' },
  sheet: { params: [parameter('width', 'Length'), parameter('depth', 'Length'), parameter('across', 'Int', 32), parameter('along', 'Int', 32)], result: 'Mesh' },
  ripple: { params: [
    parameter('at', 'Point3'), parameter('start', 'Time'), parameter('height', 'Length', 0.2), parameter('length', 'Length', 2), parameter('speed', 'Float', 2), parameter('fade', 'Time', 3),
  ], result: 'Wave' },
  splash: { params: [
    parameter('at', 'Point3'), parameter('start', 'Time'), parameter('speed', 'Float', 1), parameter('width', 'Length', 0.5), parameter('duration', 'Time', 0.1),
  ], result: 'Wave' },
  wake: { params: [
    parameter('from', 'Point3'), parameter('to', 'Point3'), parameter('start', 'Time'), parameter('duration', 'Time'), parameter('height', 'Length', 0.2), parameter('length', 'Length', 2),
  ], result: 'Wave' },
  wakeOf: { params: [
    parameter('driver', 'Node3D'), parameter('height', 'Length', 0.2), parameter('length', 'Length', 2),
    parameter('waterX', 'Length', 0), parameter('waterZ', 'Length', 0),
  ], result: 'Wave' },
  wave: { params: [
    parameter('length', 'Length'), parameter('height', 'Length'), parameter('toward', 'Angle', 0), parameter('steep', 'Float', 0.5), parameter('speed', 'Float', 0),
  ], result: 'Wave' },
  viewKey: { params: [parameter('time', 'Time'), parameter('view', 'View3D'), parameter('easing', 'String', 'inOut')], result: 'ViewKey' },
  panelKey: { params: [
    parameter('time', 'Time'), parameter('at', 'Point3'), parameter('toward', 'Point3'),
    parameter('width', 'Length'), parameter('height', 'Length'), parameter('color', 'String', '#ffffff'),
    parameter('strength', 'Float', 1), parameter('roll', 'Angle', 0), parameter('easing', 'String', 'inOut'),
  ], result: 'PanelKey' },
  shutterKey: { params: [parameter('time', 'Time'), parameter('angle', 'Angle'), parameter('easing', 'String', 'inOut')], result: 'ShutterKey' },
  focusKey: { params: [parameter('time', 'Time'), parameter('distance', 'Length'), parameter('easing', 'String', 'inOut')], result: 'FocusKey' },
  cameraKey: { params: [parameter('time', 'Time'), parameter('camera', 'Camera'), parameter('easing', 'String', 'inOut')], result: 'CameraKey' },
  perspective: { params: [parameter('eye', 'Point3'), parameter('target', 'Point3'), parameter('fov', 'Angle', 45)], result: 'View3D' },
  orthographic: { params: [parameter('eye', 'Point3'), parameter('target', 'Point3'), parameter('height', 'Length')], result: 'View3D' },
  scene3d: { params: [
    parameter('nodes', 'List<Node3D>'), parameter('view', 'View3D'), parameter('background', 'String', '#101020'),
  ], result: 'Scene3D' },
  sceneShot: { params: [parameter('scene', 'Scene3D'), parameter('duration', 'Time')], result: 'Clip' },
  cell: { params: [parameter('x', 'Int'), parameter('y', 'Int')], result: 'Cell' },
  entities: { params: [], result: 'Entities' },
  mazeRows: { params: [
    parameter('width', 'Int'), parameter('height', 'Int'), parameter('seed', 'Int'), parameter('wall', 'String', '#'), parameter('open', 'String', '.'),
  ], result: 'List<String>' },
  caveRows: { params: [
    parameter('width', 'Int'), parameter('height', 'Int'), parameter('seed', 'Int'), parameter('fill', 'Float', 0.45),
    parameter('wall', 'String', '#'), parameter('open', 'String', '.'),
  ], result: 'List<String>' },
  roomRows: { params: [
    parameter('width', 'Int'), parameter('height', 'Int'), parameter('seed', 'Int'), parameter('rooms', 'Int', 6),
    parameter('wall', 'String', '#'), parameter('open', 'String', '.'),
  ], result: 'List<String>' },
  tileKind: { params: [parameter('symbol', 'String'), parameter('color', 'String'), parameter('solid', 'Bool', false)], result: 'TileKind' },
  tilemap: { params: [parameter('rows', 'List<String>'), parameter('kinds', 'List<TileKind>')], result: 'Tilemap' },
  tile: { params: [parameter('x', 'Int'), parameter('y', 'Int'), parameter('color', 'String')], result: 'Tile' },
  text: { params: [parameter('value', 'Float'), parameter('digits', 'Int', 0)], result: 'String' },
  tapButton: { params: [
    parameter('label', 'Text'), parameter('x', 'Float'), parameter('y', 'Float'), parameter('accent', 'String', '#ffffff'),
  ], result: 'TapButton' },
  titleScreen: { params: [
    parameter('title', 'Text'), parameter('subtitle', 'Text', ''), parameter('accent', 'String', '#ff7148'),
    parameter('cover', 'Scene3D', null), parameter('play', 'Text', ''), parameter('action', 'Text', ''),
  ], result: 'TitleScreen' },
  gameResult: { params: [
    parameter('title', 'Text'), parameter('detail', 'Text', ''), parameter('score', 'Float', null),
    parameter('unit', 'Text', ''), parameter('digits', 'Int', 0), parameter('lower', 'Bool', false),
  ], result: 'GameResult' },
  hudText: { params: [
    parameter('text', 'Text'), parameter('x', 'Float'), parameter('y', 'Float'), parameter('size', 'Pixels', 24),
    parameter('color', 'String', '#ffffff'), parameter('align', 'String', 'left'),
  ], result: 'HudItem' },
  hudBar: { params: [
    parameter('fill', 'Float'), parameter('x', 'Float'), parameter('y', 'Float'), parameter('width', 'Float'), parameter('height', 'Float'),
    parameter('color', 'String', '#ffffff'), parameter('back', 'String', '#202028'),
  ], result: 'HudItem' },
  rate: { params: [parameter('numerator', 'Int'), parameter('denominator', 'Int')], result: 'Fps' },
  seconds: { params: [parameter('frames', 'Int'), parameter('fps', 'Fps')], result: 'Time' },
};

export const soundStatements = {
  playSound: { params: [
    parameter('sound', 'Sound'), parameter('gain', 'Float', 1), parameter('pan', 'Float', 0),
    parameter('channel', 'String', 'effects'), parameter('fraction', 'Float', 1),
  ] },
  playSoundAt: { params: [
    parameter('sound', 'Sound'), parameter('position', 'Point3'), parameter('radius', 'Length', 20), parameter('gain', 'Float', 1),
    parameter('channel', 'String', 'effects'), parameter('fraction', 'Float', 1),
  ] },
};

const fittedShot = [
  parameter('duration', 'Time'), parameter('yaw', 'Angle', 360), parameter('elevation', 'Angle', 12),
  parameter('aspect', 'Float', 16 / 9), parameter('padding', 'Float', 0.1), parameter('id', 'String', 'product'),
  parameter('background', 'String', '#182339'),
];

export const meshMethods = {
  row: { params: [parameter('count', 'Int'), parameter('gap', 'Length', 0), parameter('axis', 'String', 'x')], result: 'Mesh' },
  radial: { params: [parameter('count', 'Int'), parameter('radius', 'Length'), parameter('axis', 'String', 'y')], result: 'Mesh' },
  fitSize: { params: [parameter('size', 'Length'), parameter('axis', 'String', 'height')], result: 'Mesh' },
  fitWithin: { params: [parameter('width', 'Length'), parameter('height', 'Length')], result: 'Mesh' },
  place: { params: [
    parameter('anchor', 'Mesh'), parameter('side', 'String', 'above'), parameter('gap', 'Length', 0),
    parameter('alignX', 'Float', 0), parameter('alignY', 'Float', 0), parameter('alignZ', 'Float', 0),
  ], result: 'Mesh' },
  turntable: { params: fittedShot, result: 'Clip' },
  orbit: { params: [...fittedShot, parameter('start', 'Angle', 0), parameter('part', 'String', '')], result: 'Clip' },
  at: { params: [parameter('x', 'Length'), parameter('y', 'Length'), parameter('z', 'Length')], result: 'Mesh' },
  rotate: { params: [parameter('x', 'Angle'), parameter('y', 'Angle'), parameter('z', 'Angle')], result: 'Mesh' },
  scale: { params: [parameter('x', 'Float'), parameter('y', 'Float'), parameter('z', 'Float')], result: 'Mesh' },
  smooth: { params: [parameter('crease', 'Angle', 40)], result: 'Mesh' },
  unwrap: { params: [], result: 'Mesh' },
  uvRegion: { params: [
    parameter('left', 'Float'), parameter('top', 'Float'), parameter('width', 'Float'), parameter('height', 'Float'),
  ], result: 'Mesh' },
  unwrapShade: { params: [], result: 'Mesh' },
  placeTexture: { params: [
    parameter('channel', 'String'), parameter('scaleU', 'Float', 1), parameter('scaleV', 'Float', 1),
    parameter('offsetU', 'Float', 0), parameter('offsetV', 'Float', 0), parameter('rotation', 'Angle', 0),
    parameter('repeat', 'Bool', false), parameter('set', 'Int', -1),
  ], result: 'Mesh' },
  simplify: { params: [parameter('keep', 'Float'), parameter('tolerance', 'Length')], result: 'Mesh' },
  skinned: { params: [parameter('skeleton', 'Skeleton'), parameter('blend', 'Length', 0.25)], result: 'Mesh' },
  withWeights: { params: [parameter('weights', 'List<Influence>'), parameter('part', 'String', '')], result: 'Mesh' },
  withClip: { params: [
    parameter('name', 'String'), parameter('motion', 'JointMotion'), parameter('gltf', 'String', 'portable'),
  ], result: 'Mesh' },
  posed: { params: [
    parameter('skeleton', 'Skeleton'), parameter('motion', 'JointMotion'), parameter('time', 'Time'), parameter('blend', 'Length', 0.25),
  ], result: 'Mesh' },
  withShapeClip: { params: [parameter('name', 'String'), parameter('shape', 'String'), parameter('keys', 'List<ShapeKey>'), parameter('easing', 'String', 'linear')], result: 'Mesh' },
  morphNormals: { params: [], result: 'Mesh' },
  loopClip: { params: [parameter('name', 'String'), parameter('enabled', 'Bool', true)], result: 'Mesh' },
  withShape: { params: [parameter('name', 'String'), parameter('shape', 'Mesh')], result: 'Mesh' },
  shaped: { params: [parameter('name', 'String'), parameter('amount', 'Float', 1)], result: 'Mesh' },
  waving: { params: [parameter('waves', 'List<Wave>')], result: 'Mesh' },
  stepped: { params: [parameter('drops', 'List<Wave>'), parameter('width', 'Length'), parameter('depth', 'Length'), parameter('speed', 'Float', 2), parameter('fade', 'Time', 4), parameter('cells', 'Int', 256), parameter('rule', 'String', 'even')], result: 'Mesh' },
  walled: { params: [parameter('width', 'Length'), parameter('depth', 'Length'), parameter('bounces', 'Int', 1)], result: 'Mesh' },
  displaced: { params: [
    parameter('amount', 'Length'), parameter('field', 'Field'), parameter('subdivide', 'Int', 0), parameter('time', 'Time', 0),
  ], result: 'Mesh' },
  warped: { params: [
    parameter('amount', 'Length'), parameter('x', 'Field'), parameter('y', 'Field'), parameter('z', 'Field'),
    parameter('subdivide', 'Int', 0), parameter('time', 'Time', 0),
  ], result: 'Mesh' },
  raised: { params: [parameter('height', 'Length'), parameter('cells', 'Int', 4), parameter('seed', 'Int', 0), parameter('layers', 'Int', 4), parameter('ridged', 'Bool', false)], result: 'Mesh' },
  reflecting: { params: [parameter('blur', 'Pixels', 0)], result: 'Mesh' },
  mirroring: { params: [parameter('ripple', 'Float', 3.7)], result: 'Mesh' },
  clear: { params: [parameter('sight', 'Length', 3)], result: 'Mesh' },
  drifting: { params: [parameter('normals', 'Texture'), parameter('speed', 'Float', 1), parameter('glitter', 'String', '#ffffff')], result: 'Mesh' },
  subtract: { params: [parameter('other', 'Mesh')], result: 'Mesh' },
  intersect: { params: [parameter('other', 'Mesh')], result: 'Mesh' },
  union: { params: [parameter('other', 'Mesh')], result: 'Mesh' },
  quantized: { params: [parameter('tolerance', 'Length', 0.0001), parameter('normalBits', 'Int', 8)], result: 'Mesh' },
  vertexColors: { params: [parameter('color', 'ColorField', null), parameter('time', 'Time', 0)], result: 'Mesh' },
  withoutVertexColors: { params: [], result: 'Mesh' },
  paint: { params: [parameter('hex', 'String')], result: 'Mesh' },
  material: { params: [parameter('metallic', 'Float', 0), parameter('roughness', 'Float', 0.8), parameter('emissive', 'String', '#000000'), parameter('emissiveStrength', 'Float', 1)], result: 'Mesh' },
  glass: { params: [
    parameter('thickness', 'Length', 0.01), parameter('ior', 'Float', 1.5), parameter('tint', 'String', '#ffffff'),
    parameter('distance', 'Length', 1), parameter('amount', 'Float', 1), parameter('dispersion', 'Float', 0),
  ], result: 'Mesh' },
  brushed: { params: [parameter('strength', 'Float', 0.7), parameter('rotation', 'Angle', 0)], result: 'Mesh' },
  iridescence: { params: [parameter('thicknessNm', 'Float', 400), parameter('ior', 'Float', 1.3), parameter('amount', 'Float', 1)], result: 'Mesh' },
  clearcoat: { params: [parameter('amount', 'Float', 1), parameter('roughness', 'Float', 0.1)], result: 'Mesh' },
  doubleSided: { params: [parameter('enabled', 'Bool', true)], result: 'Mesh' },
  castsShadow: { params: [parameter('enabled', 'Bool')], result: 'Mesh' },
  opacity: { params: [parameter('amount', 'Float')], result: 'Mesh' },
  opacityPart: { params: [parameter('key', 'String'), parameter('amount', 'Float')], result: 'Mesh' },
  namedPart: { params: [parameter('key', 'String')], result: 'Mesh' },
  namespaceParts: { params: [parameter('prefix', 'String')], result: 'Mesh' },
  paintPart: { params: [parameter('key', 'String'), parameter('hex', 'String')], result: 'Mesh' },
  smoothTextures: { params: [parameter('anisotropy', 'Int', 8), parameter('space', 'String', 'srgb')], result: 'Mesh' },
  repeatTextures: { params: [parameter('across', 'Float'), parameter('up', 'Float', 0)], result: 'Mesh' },
  withTexture: { params: [parameter('texture', 'Texture')], result: 'Mesh' },
  withNormalMap: { params: [parameter('texture', 'Texture'), parameter('strength', 'Float', 1), parameter('repeats', 'Float', 1)], result: 'Mesh' },
  withSurface: { params: [parameter('surface', 'Surface')], result: 'Mesh' },
  withSurfaceMap: { params: [parameter('texture', 'Texture')], result: 'Mesh' },
  surfacePart: { params: [parameter('key', 'String'), parameter('texture', 'Texture')], result: 'Mesh' },
  withGlowMap: { params: [parameter('texture', 'Texture')], result: 'Mesh' },
  glowPart: { params: [parameter('key', 'String'), parameter('texture', 'Texture')], result: 'Mesh' },
  withShadeMap: { params: [parameter('texture', 'Texture')], result: 'Mesh' },
  shadePart: { params: [parameter('key', 'String'), parameter('texture', 'Texture')], result: 'Mesh' },
  normalPart: { params: [parameter('key', 'String'), parameter('texture', 'Texture'), parameter('strength', 'Float', 1)], result: 'Mesh' },
  texturePart: { params: [parameter('key', 'String'), parameter('texture', 'Texture')], result: 'Mesh' },
};

export const methods = {
  TitleScreen: {
    withActionOnly: { params: [], result: 'TitleScreen' },
    withTapButtons: { params: [parameter('buttons', 'List<TapButton>')], result: 'TitleScreen' },
  },
  Mesh: meshMethods,
  Field: {
    heightField: { params: [
      parameter('width', 'Length'), parameter('depth', 'Length'), parameter('height', 'Length'),
      parameter('columns', 'Int', 65), parameter('rows', 'Int', 65), parameter('time', 'Time', 0),
    ], result: 'HeightField' },
    ...Object.fromEntries(['add', 'subtract', 'multiply', 'divide', 'hypot', 'atan2', 'min', 'max'].map(name =>
      [name, { params: [parameter('other', 'Field')], result: 'Field' }])),
    ...Object.fromEntries(['abs', 'fract', 'wave', 'saturate', 'oneMinus'].map(name =>
      [name, { params: [], result: 'Field' }])),
    scale: { params: [parameter('factor', 'Float'), parameter('bias', 'Float', 0)], result: 'Field' },
    smoothstep: { params: [parameter('low', 'Float', 0), parameter('high', 'Float', 1)], result: 'Field' },
    power: { params: [parameter('exponent', 'Float')], result: 'Field' },
    mix: { params: [parameter('other', 'Field'), parameter('amount', 'Field')], result: 'Field' },
  },
  ColorField: {
    ...Object.fromEntries(['red', 'green', 'blue'].map(name => [name, { params: [], result: 'Field' }])),
    add: { params: [parameter('other', 'ColorField')], result: 'ColorField' },
    tint: { params: [parameter('other', 'ColorField')], result: 'ColorField' },
    multiply: { params: [parameter('factor', 'Field')], result: 'ColorField' },
    mix: { params: [parameter('other', 'ColorField'), parameter('amount', 'Field')], result: 'ColorField' },
  },
  Surface: {
    withMetallic: { params: [parameter('amount', 'Field')], result: 'Surface' },
    withRoughness: { params: [parameter('amount', 'Field')], result: 'Surface' },
    withEmission: { params: [parameter('color', 'ColorField')], result: 'Surface' },
  },
  Point3: {
    add: { params: [parameter('other', 'Point3')], result: 'Point3' },
    subtract: { params: [parameter('other', 'Point3')], result: 'Point3' },
    scale: { params: [parameter('factor', 'Float')], result: 'Point3' },
    mix: { params: [parameter('other', 'Point3'), parameter('amount', 'Float')], result: 'Point3' },
    rotated: { params: [parameter('yaw', 'Angle', 0), parameter('pitch', 'Angle', 0), parameter('roll', 'Angle', 0)], result: 'Point3' },
    distanceTo: { params: [parameter('other', 'Point3')], result: 'Length' },
    yawTo: { params: [parameter('other', 'Point3')], result: 'Angle' },
    pitchTo: { params: [parameter('other', 'Point3')], result: 'Angle' },
  },
  Curve3D: {
    pointAt: { params: [parameter('fraction', 'Float'), parameter('byLength', 'Bool', true)], result: 'Point3' },
    tangentAt: { params: [parameter('fraction', 'Float'), parameter('byLength', 'Bool', true)], result: 'Point3' },
    tube: { params: [
      parameter('radius', 'Length'), parameter('sides', 'Int', 8), parameter('steps', 'Int', 4),
      parameter('taper', 'Float', 1), parameter('flatten', 'Float', 1),
      parameter('twist', 'Angle', 0), parameter('roll', 'Angle', 0),
    ], result: 'Mesh' },
    sweep: { params: [
      parameter('radii', 'List<Point2>'), parameter('sides', 'Int', 8), parameter('steps', 'Int', 4),
      parameter('twist', 'Angle', 0), parameter('roll', 'Angle', 0),
    ], result: 'Mesh' },
  },
  HeightField: {
    trail: { params: [
      parameter('points', 'List<Point3>'), parameter('width', 'Length'), parameter('lift', 'Length', 0.01),
    ], result: 'Mesh' },
    patch: { params: [
      parameter('column', 'Int'), parameter('row', 'Int'), parameter('across', 'Int'), parameter('along', 'Int'),
      parameter('stride', 'Int', 1),
    ], result: 'Mesh' },
    at: { params: [parameter('x', 'Length'), parameter('y', 'Length'), parameter('z', 'Length')], result: 'HeightField' },
    surfaceAt: { params: [parameter('x', 'Length'), parameter('z', 'Length')], result: 'TerrainHit' },
    raycast: { params: [parameter('from', 'Point3'), parameter('to', 'Point3')], result: 'Option<TerrainHit>' },
    mesh: { params: [], result: 'Mesh' },
    heightAt: { params: [parameter('x', 'Length'), parameter('z', 'Length')], result: 'Length' },
  },
  RigidRig: {
    moveSocket: { params: [parameter('id', 'String'), parameter('at', 'Point3')], result: 'RigidRig' },
  },
  BoxCollider: {
    withContact: { params: [
      parameter('bounce', 'Float', null), parameter('friction', 'Float', null), parameter('rolling', 'Float', null),
    ], result: 'BoxCollider' },
  },
  CollisionWorld: {
    castSphere: { params: [
      parameter('from', 'Point3'), parameter('to', 'Point3'), parameter('radius', 'Length'),
      parameter('mask', 'Int', 65535), parameter('sensors', 'Bool', false),
    ], result: 'Option<SphereHit>' },
    overlapSphere: { params: [
      parameter('at', 'Point3'), parameter('radius', 'Length'), parameter('mask', 'Int', 65535), parameter('sensors', 'Bool', false),
    ], result: 'List<String>' },
    simulateSpheres: { params: [
      parameter('bodies', 'List<SphereBody>'), parameter('dt', 'Time'), parameter('gravity', 'Float', 9.81), parameter('mask', 'Int', 65535),
    ], result: 'List<SphereBody>' },
    moveBox: { params: [
      parameter('at', 'Point3'), parameter('half', 'Point3'), parameter('delta', 'Point3'), parameter('mask', 'Int', 65535),
    ], result: 'BoxMotion' },
    overlapBox: { params: [
      parameter('at', 'Point3'), parameter('half', 'Point3'), parameter('mask', 'Int', 65535), parameter('sensors', 'Bool', false),
    ], result: 'List<String>' },
    raycast: { params: [
      parameter('from', 'Point3'), parameter('to', 'Point3'), parameter('mask', 'Int', 65535), parameter('sensors', 'Bool', false),
    ], result: 'Option<RayHit>' },
    simulate: { params: [
      parameter('bodies', 'List<Body>'), parameter('dt', 'Time'), parameter('gravity', 'Float', 9.81), parameter('mask', 'Int', 65535),
    ], result: 'List<Body>' },
    walkOn: { params: [
      parameter('ground', 'HeightField'), parameter('walker', 'Walker'), parameter('x', 'Float'), parameter('z', 'Float'),
      parameter('jump', 'Bool'), parameter('dt', 'Time'), parameter('maxSlope', 'Angle', 45), parameter('gravity', 'Float', 9.81),
      parameter('bodies', 'List<Body>', []), parameter('mask', 'Int', 65535), parameter('id', 'String', 'ground'),
    ], result: 'Walker' },
    walk: { params: [
      parameter('walker', 'Walker'), parameter('x', 'Float'), parameter('z', 'Float'), parameter('jump', 'Bool'), parameter('dt', 'Time'),
      parameter('gravity', 'Float', 9.81), parameter('bodies', 'List<Body>', []), parameter('mask', 'Int', 65535),
    ], result: 'Walker' },
  },
  Entities: {
    spawn: { params: [parameter('parts', 'List<Component>')], result: 'Entities' },
    newest: { params: [], result: 'Entity' },
    set: { params: [parameter('entity', 'Entity'), parameter('part', 'Component')], result: 'Entities' },
    despawn: { params: [parameter('entity', 'Entity')], result: 'Entities' },
    alive: { params: [parameter('entity', 'Entity')], result: 'Bool' },
    count: { params: [], result: 'Int' },
  },
  Tilemap: {
    stamp: { params: [parameter('x', 'Int'), parameter('y', 'Int'), parameter('rows', 'List<String>')], result: 'Tilemap' },
    scatter: { params: [parameter('symbol', 'String'), parameter('count', 'Int'), parameter('seed', 'Int'), parameter('on', 'String', '.')], result: 'Tilemap' },
    reach: { params: [parameter('fromX', 'Int'), parameter('fromY', 'Int')], result: 'List<Cell>' },
    distance: { params: [parameter('fromX', 'Int'), parameter('fromY', 'Int'), parameter('toX', 'Int'), parameter('toY', 'Int')], result: 'Int' },
    connects: { params: [parameter('from', 'String'), parameter('to', 'String')], result: 'Bool' },
    at: { params: [parameter('x', 'Int'), parameter('y', 'Int')], result: 'String' },
    solid: { params: [parameter('x', 'Int'), parameter('y', 'Int')], result: 'Bool' },
    find: { params: [parameter('symbol', 'String')], result: 'List<Cell>' },
    count: { params: [parameter('symbol', 'String')], result: 'Int' },
    withTile: { params: [parameter('x', 'Int'), parameter('y', 'Int'), parameter('symbol', 'String')], result: 'Tilemap' },
    tiles: { params: [parameter('x', 'Int', 0), parameter('y', 'Int', 0)], result: 'List<Tile>' },
    path: { params: [parameter('fromX', 'Int'), parameter('fromY', 'Int'), parameter('toX', 'Int'), parameter('toY', 'Int')], result: 'List<Cell>' },
    colliders: { params: [
      parameter('id', 'String'), parameter('cell', 'Length', 1), parameter('height', 'Length', 1), parameter('layer', 'Int', 1),
    ], result: 'List<BoxCollider>' },
  },
  Walker: {
    movedTo: { params: [parameter('at', 'Point3')], result: 'Walker' },
  },
  SphereBody: {
    withVelocity: { params: [parameter('velocity', 'Point3')], result: 'SphereBody' },
    withSpin: { params: [parameter('x', 'Angle'), parameter('y', 'Angle'), parameter('z', 'Angle')], result: 'SphereBody' },
    push: { params: [parameter('impulse', 'Point3')], result: 'SphereBody' },
    movedTo: { params: [parameter('at', 'Point3')], result: 'SphereBody' },
    node: { params: [parameter('mesh', 'Mesh'), parameter('scale', 'Float', 1)], result: 'Node3D' },
  },
  Body: {
    withVelocity: { params: [parameter('velocity', 'Point3')], result: 'Body' },
    push: { params: [parameter('impulse', 'Point3')], result: 'Body' },
    movedTo: { params: [parameter('at', 'Point3')], result: 'Body' },
  },
  Scene3D: {
    withInstances: { params: [parameter('nodes', 'List<Node3D>')], result: 'Scene3D' },
    pick: { params: [
      parameter('x', 'Float'), parameter('y', 'Float'), parameter('time', 'Time', 0), parameter('aspect', 'Float', 16 / 9),
    ], result: 'Option<SurfaceHit>' },
    raycast: { params: [
      parameter('from', 'Point3'), parameter('to', 'Point3'), parameter('time', 'Time', 0),
    ], result: 'Option<SurfaceHit>' },
    lit: { params: [
      parameter('sunFrom', 'Point3'), parameter('sun', 'String', '#ffffff'), parameter('sunStrength', 'Float', 1),
      parameter('sky', 'String', '#ffffff'), parameter('skyStrength', 'Float', 0.3),
    ], result: 'Scene3D' },
    withShadowMaps: { params: shadowMaps, result: 'Scene3D' },
    withShadows: { params: [parameter('strength', 'Float', 1)], result: 'Scene3D' },
    withShadowSphere: { params: [
      parameter('subject', 'String'), parameter('radius', 'Length'), parameter('strength', 'Float', 1),
    ], result: 'Scene3D' },
    withGround: { params: [parameter('color', 'String')], result: 'Scene3D' },
    withSkyImage: { params: [parameter('image', 'Texture'), parameter('strength', 'Float', 1), parameter('shown', 'Bool', false), parameter('blur', 'Float', 0), parameter('shownAt', 'Float', 0)], result: 'Scene3D' },
    underwater: { params: [
      parameter('surface', 'Length'), parameter('visibility', 'Length', 18), parameter('scatter', 'String', '#08677d'),
      parameter('caustics', 'Float', 1), parameter('shafts', 'Float', 1), parameter('scale', 'Length', 5), parameter('speed', 'Float', 1),
    ], result: 'Scene3D' },
    withMist: { params: [
      parameter('distance', 'Length'), parameter('tint', 'String', '#ffffff'), parameter('anisotropy', 'Float', 0.35),
      parameter('steps', 'Int', 16), parameter('level', 'Length', 0), parameter('fade', 'Length', 0),
    ], result: 'Scene3D' },
    withHaze: { params: [parameter('color', 'String'), parameter('density', 'Float'), parameter('space', 'String', 'linear')], result: 'Scene3D' },
    withFog: { params: [parameter('color', 'String'), parameter('start', 'Length'), parameter('end', 'Length'), parameter('space', 'String', 'linear'), parameter('falloff', 'String', 'linear')], result: 'Scene3D' },
    withLights: { params: [parameter('rig', 'LightRig'), parameter('gain', 'Float', 1), parameter('shadows', 'Float', 0)], result: 'Scene3D' },
    withPanel: { params: [
      parameter('at', 'Point3'), parameter('toward', 'Point3'), parameter('width', 'Length'), parameter('height', 'Length'),
      parameter('color', 'String', '#ffffff'), parameter('strength', 'Float', 1), parameter('roll', 'Angle', 0),
    ], result: 'Scene3D' },
    withLamp: { params: [
      parameter('at', 'Point3'), parameter('color', 'String', '#ffffff'), parameter('strength', 'Float', 1), parameter('reach', 'Length', 10),
      parameter('shadows', 'Float', 0),
    ], result: 'Scene3D' },
    withSpot: { params: [
      parameter('at', 'Point3'), parameter('toward', 'Point3'), parameter('color', 'String', '#ffffff'), parameter('strength', 'Float', 1),
      parameter('reach', 'Length', 10), parameter('angle', 'Angle', 30), parameter('soft', 'Float', 0.2), parameter('shadows', 'Float', 0),
    ], result: 'Scene3D' },
    withBloom: { params: [parameter('strength', 'Float', 0.5), parameter('threshold', 'Float', 1)], result: 'Scene3D' },
    graded: { params: [parameter('exposure', 'Float', 1), parameter('tone', 'String', 'aces')], result: 'Scene3D' },
  },
  View3D: {
    project: { params: [parameter('at', 'Point3'), parameter('aspect', 'Float', 16 / 9)], result: 'ScreenPoint' },
    unproject: { params: [
      parameter('x', 'Float'), parameter('y', 'Float'), parameter('depth', 'Length'), parameter('aspect', 'Float', 16 / 9),
    ], result: 'Point3' },
    rolled: { params: [parameter('angle', 'Angle')], result: 'View3D' },
  },
  ObjectGrid: {
    near: { params: [parameter('at', 'Point3'), parameter('radius', 'Length')], result: 'List<Node3D>' },
    along: { params: [
      parameter('from', 'Point3'), parameter('to', 'Point3'), parameter('radius', 'Length'),
    ], result: 'List<Node3D>' },
  },
  Node3D: {
    motion: { params: [
      parameter('keys', 'List<PoseKey>'), parameter('easing', 'String', 'linear'), parameter('rotation', 'String', 'shortest'),
    ], result: 'Node3D' },
    withRig: { params: [parameter('rig', 'RigidRig')], result: 'Node3D' },
    playing: { params: [parameter('clip', 'String'), parameter('from', 'Time', 0)], result: 'Node3D' },
    blendClip: { params: [parameter('clip', 'String'), parameter('amount', 'Float'), parameter('from', 'Time', 0)], result: 'Node3D' },
    crossfade: { params: [parameter('clip', 'String'), parameter('at', 'Time'), parameter('duration', 'Time')], result: 'Node3D' },
    tumbling: { params: [parameter('pitch', 'Angle'), parameter('roll', 'Angle', 0)], result: 'Node3D' },
    floating: { params: [parameter('water', 'Node3D'), parameter('lean', 'Float', 1), parameter('drift', 'Float', 0), parameter('turn', 'Float', 0)], result: 'Node3D' },
    shaping: { params: [parameter('shape', 'String'), parameter('keys', 'List<ShapeKey>'), parameter('easing', 'String', 'linear')], result: 'Node3D' },
    withDetail: { params: [parameter('beyond', 'Length'), parameter('mesh', 'Mesh')], result: 'Node3D' },
  },
  Game: {
    withRig: { params: [parameter('rig', 'RigidRig')], result: 'Game' },
  },
  Take: {
    startTime: { params: [], result: 'Time' },
    endTime: { params: [], result: 'Time' },
    duration: { params: [], result: 'Time' },
    hasObject: { params: [parameter('id', 'String')], result: 'Bool' },
    positionAt: { params: [parameter('id', 'String'), parameter('time', 'Time')], result: 'Option<Point3>' },
    speedAt: { params: [parameter('id', 'String'), parameter('time', 'Time')], result: 'Option<Float>' },
    entity: { params: [parameter('name', 'String')], result: 'Entity' },
    object: { params: [parameter('id', 'String')], result: 'Entity' },
    wakeOf: { params: [
      parameter('id', 'String'), parameter('height', 'Length', 0.2), parameter('length', 'Length', 2),
      parameter('waterX', 'Length', 0), parameter('waterZ', 'Length', 0),
    ], result: 'Wave' },
    rebind: { params: [parameter('entity', 'Entity'), parameter('mesh', 'Mesh'), parameter('rig', 'RigidRig')], result: 'Take' },
    window: { params: [parameter('start', 'Time'), parameter('end', 'Time')], result: 'Clip' },
  },
  AudioLevels: {
    duration: { params: [], result: 'Time' },
    at: { params: [parameter('time', 'Time')], result: 'Float' },
    db: { params: [parameter('time', 'Time')], result: 'Float' },
  },
  Clip: {
    duration: { params: [], result: 'Time' },
    fitDuration: { params: [parameter('duration', 'Time')], result: 'Clip' },
    withCamera: { params: [parameter('camera', 'Camera')], result: 'Clip' },
    onlyObjects: { params: [parameter('ids', 'List<String>')], result: 'Clip' },
    withoutObjects: { params: [parameter('ids', 'List<String>')], result: 'Clip' },
    interpolated: { params: [parameter('maxDistance', 'Length', 2), parameter('camera', 'Bool', true)], result: 'Clip' },
    onRail: rail,
    aimOnRail: rail,
    withShadowMaps: { params: shadowMaps, result: 'Clip' },
    withView: { params: [parameter('view', 'View3D')], result: 'Clip' },
    moveView: { params: [parameter('from', 'View3D'), parameter('to', 'View3D'), parameter('easing', 'String', 'inOut')], result: 'Clip' },
    withViews: { params: [parameter('keys', 'List<ViewKey>'), parameter('path', 'String', 'straight')], result: 'Clip' },
    pathTraced: { params: [
      parameter('samples', 'Int', 32), parameter('bounces', 'Int', 3), parameter('seed', 'Int', 0),
      parameter('clamp', 'Float', 0), parameter('denoise', 'Bool', false),
      parameter('photons', 'Int', 0), parameter('radius', 'Length', 0.03), parameter('sunAngle', 'Angle', 0),
    ], result: 'Clip' },
    withLens: { params: [
      parameter('aperture', 'Length'), parameter('focus', 'Length', 0), parameter('samples', 'Int', 16), parameter('blades', 'Int', 0),
      parameter('smooth', 'Bool', true), parameter('sampling', 'String', 'perPose'),
    ], result: 'Clip' },
    withPanelTrack: { params: [parameter('keys', 'List<PanelKey>'), parameter('space', 'String', 'world')], result: 'Clip' },
    withShutter: { params: [parameter('angle', 'Angle')], result: 'Clip' },
    withShutterTrack: { params: [parameter('keys', 'List<ShutterKey>')], result: 'Clip' },
    withFocus: { params: [parameter('keys', 'List<FocusKey>')], result: 'Clip' },
    focusedOn: { params: [parameter('object', 'String'), parameter('lift', 'Length', 0)], result: 'Clip' },
    aimedAt: { params: [parameter('object', 'String'), parameter('lift', 'Length', 0), parameter('lag', 'Time', 0)], result: 'Clip' },
    mountedOn: { params: [parameter('object', 'String')], result: 'Clip' },
    travelingWith: { params: [parameter('object', 'String')], result: 'Clip' },
    withCameras: { params: [parameter('keys', 'List<CameraKey>')], result: 'Clip' },
    withCaption: { params: [parameter('text', 'String')], result: 'Clip' },
    shot: { params: [parameter('name', 'String')], result: 'Clip' },
    withTypography: { params: [parameter('style', 'Typography')], result: 'Clip' },
    withSubtitles: { params: [parameter('track', 'SubtitleTrack'), parameter('at', 'Time', 0), parameter('burn', 'Bool', false)], result: 'Clip' },
    retime: { params: [parameter('numerator', 'Int'), parameter('denominator', 'Int', 1)], result: 'Clip' },
    trim: { params: [parameter('start', 'Time'), parameter('end', 'Time')], result: 'Clip' },
    score: { params: [
      parameter('sound', 'Sound'), parameter('at', 'Time', 0), parameter('gain', 'Float', 1), parameter('pan', 'Float', 0),
      parameter('bus', 'AudioBus', null),
    ], result: 'Clip' },
    scoreAt: { params: [
      parameter('sound', 'Sound'), parameter('object', 'String'), parameter('radius', 'Length'),
      parameter('at', 'Time', 0), parameter('gain', 'Float', 1), parameter('bus', 'AudioBus', null),
    ], result: 'Clip' },
    narrate: { params: [
      parameter('source', 'Media'), parameter('at', 'Time'), parameter('gain', 'Float', 1), parameter('pan', 'Float', 0),
      parameter('bus', 'AudioBus', null),
    ], result: 'Clip' },
    overlay: { params: [
      parameter('clip', 'Clip'), parameter('at', 'Time'), parameter('opacity', 'Float', 1),
      parameter('x', 'Float', 0), parameter('y', 'Float', 0), parameter('width', 'Float', 1), parameter('height', 'Float', 1),
      parameter('sound', 'Bool', false), parameter('mask', 'Mask', null),
    ], result: 'Clip' },
    withMask: { params: [parameter('mask', 'Mask')], result: 'Clip' },
    audioGain: { params: [
      parameter('gain', 'Float'), parameter('fadeIn', 'Time', 0), parameter('fadeOut', 'Time', 0),
    ], result: 'Clip' },
    withAudioBus: { params: [parameter('bus', 'AudioBus')], result: 'Clip' },
    audioAutomation: { params: [parameter('keys', 'List<AudioKey>')], result: 'Clip' },
  },
};

// Shots share scene lighting values. A film light can additionally follow
// the final camera or the point at which it looks.
for (const name of ['withShadows', 'withShadowSphere', 'withGround', 'withFog', 'withHaze', 'withMist', 'underwater', 'withBloom', 'graded', 'withLamp', 'withSpot', 'withPanel']) {
  const { params } = methods.Scene3D[name];
  const lamp = ['withLamp', 'withSpot', 'withPanel'].includes(name);
  methods.Clip[name] = { params: lamp ? [...params, parameter('space', 'String', 'world')] : params, result: 'Clip' };
}

export const collisionFields = {
  SphereBody: {
    id: 'String', at: 'Point3', radius: 'Length', velocity: 'Point3', mass: 'Float', bounce: 'Float', friction: 'Float',
    rolling: 'Float', spinX: 'Angle', spinY: 'Angle', spinZ: 'Angle', grounded: 'Bool',
    contacts: 'List<String>', triggers: 'List<String>', impacts: 'List<SphereImpact>',
  },
  SphereHit: {
    id: 'String', at: 'Point3', point: 'Point3', distance: 'Length', fraction: 'Float',
    normalX: 'Float', normalY: 'Float', normalZ: 'Float',
  },
  SphereImpact: {
    id: 'String', point: 'Point3', speed: 'Float', impulse: 'Float', fraction: 'Float',
    normalX: 'Float', normalY: 'Float', normalZ: 'Float',
  },
  BoxMotion: {
    at: 'Point3', blockedX: 'Bool', blockedY: 'Bool', blockedZ: 'Bool', grounded: 'Bool',
    contacts: 'List<String>', triggers: 'List<String>',
  },
  Body: {
    id: 'String', at: 'Point3', half: 'Point3', velocity: 'Point3', mass: 'Float', bounce: 'Float', friction: 'Float',
    grounded: 'Bool', contacts: 'List<String>', triggers: 'List<String>',
  },
  Walker: {
    at: 'Point3', half: 'Point3', velocity: 'Point3', speed: 'Length', jump: 'Length', step: 'Length',
    grounded: 'Bool', contacts: 'List<String>', triggers: 'List<String>',
  },
  Curve3D: { length: 'Length', closed: 'Bool' },
  ObjectGrid: { count: 'Int', cellSize: 'Length' },
  HeightField: { width: 'Length', depth: 'Length', height: 'Length', columns: 'Int', rows: 'Int' },
  Tilemap: { width: 'Int', height: 'Int' },
  Cell: { x: 'Int', y: 'Int' },
  ScreenPoint: { x: 'Float', y: 'Float', depth: 'Length', inside: 'Bool' },
  SurfaceHit: {
    id: 'String', part: 'String', triangle: 'Int', at: 'Point3', distance: 'Length', front: 'Bool',
    normalX: 'Float', normalY: 'Float', normalZ: 'Float', u: 'Float', v: 'Float',
    weightA: 'Float', weightB: 'Float', weightC: 'Float',
  },
  TerrainHit: { at: 'Point3', distance: 'Length', normalX: 'Float', normalY: 'Float', normalZ: 'Float', slope: 'Angle' },
  RayHit: { id: 'String', at: 'Point3', distance: 'Length', normalX: 'Int', normalY: 'Int', normalZ: 'Int' },
};
