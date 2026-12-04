const parameter = (name, annotation, value) => ({
  name, annotation, fallback: value === undefined ? undefined : { kind: 'literal', value },
});
const maskBounds = [
  parameter('x', 'Float', 0), parameter('y', 'Float', 0),
  parameter('width', 'Float', 1), parameter('height', 'Float', 1),
];
const maskEdge = [parameter('feather', 'Float', 0), parameter('invert', 'Bool', false)];

export const builtins = {
  box: { params: [parameter('width', 'Length'), parameter('height', 'Length'), parameter('depth', 'Length')], result: 'Mesh' },
  wheel: { params: [parameter('radius', 'Length'), parameter('width', 'Length'), parameter('sides', 'Int', 16)], result: 'Mesh' },
  sphere: { params: [parameter('radius', 'Length'), parameter('sides', 'Int', 24)], result: 'Mesh' },
  cylinder: { params: [parameter('radius', 'Length'), parameter('height', 'Length'), parameter('sides', 'Int', 24)], result: 'Mesh' },
  cone: { params: [parameter('radius', 'Length'), parameter('height', 'Length'), parameter('sides', 'Int', 24)], result: 'Mesh' },
  torus: { params: [parameter('radius', 'Length'), parameter('tube', 'Length'), parameter('sides', 'Int', 24)], result: 'Mesh' },
  point2: { params: [parameter('x', 'Length'), parameter('y', 'Length')], result: 'Point2' },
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
  meshFile: { params: [parameter('path', 'String')], result: 'Mesh', effect: 'mesh-input' },
  textureFile: { params: [parameter('path', 'String')], result: 'Texture', effect: 'texture-input' },
  occlusion: { params: [parameter('mesh', 'Mesh'), parameter('size', 'Int', 64)], result: 'Texture', effect: 'texture-input' },
  fontFile: { params: [parameter('path', 'String')], result: 'Font', effect: 'input' },
  subtitleFile: { params: [parameter('path', 'String')], result: 'SubtitleTrack', effect: 'input' },
  soundFile: { params: [parameter('path', 'String')], result: 'Sound', effect: 'sound-input' },
  note: { params: [parameter('pitch', 'String'), parameter('beats', 'Float', 1), parameter('gain', 'Float', 1)], result: 'Note' },
  rest: { params: [parameter('beats', 'Float', 1)], result: 'Note' },
  tune: { params: [parameter('tempo', 'Float'), parameter('notes', 'List<Note>'), parameter('wave', 'String', 'triangle')], result: 'Sound' },
  musicLayer: { params: [parameter('sound', 'Sound'), parameter('gain', 'Float', 1), parameter('start', 'Int', 0)], result: 'MusicLayer' },
  tone: { params: [parameter('hz', 'Float'), parameter('duration', 'Time'), parameter('endHz', 'Float', 0)], result: 'Sound' },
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
  object3d: { params: [
    parameter('id', 'String'), parameter('mesh', 'Mesh'), parameter('at', 'Point3'), parameter('parent', 'String', ''),
    parameter('yaw', 'Angle', 0), parameter('scale', 'Float', 1),
  ], result: 'Node3D' },
  group3d: { params: [
    parameter('id', 'String'), parameter('at', 'Point3'), parameter('parent', 'String', ''),
    parameter('yaw', 'Angle', 0), parameter('scale', 'Float', 1),
  ], result: 'Node3D' },
  poseKey: { params: [
    parameter('time', 'Time'), parameter('at', 'Point3'), parameter('yaw', 'Angle', 0), parameter('scale', 'Float', 1),
  ], result: 'PoseKey' },
  shapeKey: { params: [parameter('time', 'Time'), parameter('amount', 'Float')], result: 'ShapeKey' },
  viewKey: { params: [parameter('time', 'Time'), parameter('view', 'View3D'), parameter('easing', 'String', 'inOut')], result: 'ViewKey' },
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
  playSound: { params: [parameter('sound', 'Sound'), parameter('gain', 'Float', 1), parameter('pan', 'Float', 0), parameter('channel', 'String', 'effects')] },
  playSoundAt: { params: [
    parameter('sound', 'Sound'), parameter('position', 'Point3'), parameter('radius', 'Length', 20), parameter('gain', 'Float', 1),
    parameter('channel', 'String', 'effects'),
  ] },
};

export const meshMethods = {
  at: { params: [parameter('x', 'Length'), parameter('y', 'Length'), parameter('z', 'Length')], result: 'Mesh' },
  rotate: { params: [parameter('x', 'Angle'), parameter('y', 'Angle'), parameter('z', 'Angle')], result: 'Mesh' },
  scale: { params: [parameter('x', 'Float'), parameter('y', 'Float'), parameter('z', 'Float')], result: 'Mesh' },
  smooth: { params: [parameter('crease', 'Angle', 40)], result: 'Mesh' },
  unwrap: { params: [], result: 'Mesh' },
  simplify: { params: [parameter('keep', 'Float'), parameter('tolerance', 'Length')], result: 'Mesh' },
  skinned: { params: [parameter('skeleton', 'Skeleton'), parameter('blend', 'Length', 0.25)], result: 'Mesh' },
  withClip: { params: [parameter('name', 'String'), parameter('motion', 'JointMotion')], result: 'Mesh' },
  posed: { params: [
    parameter('skeleton', 'Skeleton'), parameter('motion', 'JointMotion'), parameter('time', 'Time'), parameter('blend', 'Length', 0.25),
  ], result: 'Mesh' },
  withShapeClip: { params: [parameter('name', 'String'), parameter('shape', 'String'), parameter('keys', 'List<ShapeKey>'), parameter('easing', 'String', 'linear')], result: 'Mesh' },
  withShape: { params: [parameter('name', 'String'), parameter('shape', 'Mesh')], result: 'Mesh' },
  shaped: { params: [parameter('name', 'String'), parameter('amount', 'Float', 1)], result: 'Mesh' },
  subtract: { params: [parameter('other', 'Mesh')], result: 'Mesh' },
  intersect: { params: [parameter('other', 'Mesh')], result: 'Mesh' },
  union: { params: [parameter('other', 'Mesh')], result: 'Mesh' },
  paint: { params: [parameter('hex', 'String')], result: 'Mesh' },
  material: { params: [parameter('metallic', 'Float', 0), parameter('roughness', 'Float', 0.8), parameter('emissive', 'String', '#000000')], result: 'Mesh' },
  namedPart: { params: [parameter('key', 'String')], result: 'Mesh' },
  namespaceParts: { params: [parameter('prefix', 'String')], result: 'Mesh' },
  paintPart: { params: [parameter('key', 'String'), parameter('hex', 'String')], result: 'Mesh' },
  smoothTextures: { params: [], result: 'Mesh' },
  withTexture: { params: [parameter('texture', 'Texture')], result: 'Mesh' },
  withNormalMap: { params: [parameter('texture', 'Texture'), parameter('strength', 'Float', 1)], result: 'Mesh' },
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
  Mesh: meshMethods,
  RigidRig: {
    moveSocket: { params: [parameter('id', 'String'), parameter('at', 'Point3')], result: 'RigidRig' },
  },
  CollisionWorld: {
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
  Body: {
    withVelocity: { params: [parameter('velocity', 'Point3')], result: 'Body' },
    push: { params: [parameter('impulse', 'Point3')], result: 'Body' },
    movedTo: { params: [parameter('at', 'Point3')], result: 'Body' },
  },
  Scene3D: {
    lit: { params: [
      parameter('sunFrom', 'Point3'), parameter('sun', 'String', '#ffffff'), parameter('sunStrength', 'Float', 1),
      parameter('sky', 'String', '#ffffff'), parameter('skyStrength', 'Float', 0.3),
    ], result: 'Scene3D' },
    withShadows: { params: [parameter('strength', 'Float', 1)], result: 'Scene3D' },
    withFog: { params: [parameter('color', 'String'), parameter('start', 'Length'), parameter('end', 'Length')], result: 'Scene3D' },
    withLamp: { params: [
      parameter('at', 'Point3'), parameter('color', 'String', '#ffffff'), parameter('strength', 'Float', 1), parameter('reach', 'Length', 10),
    ], result: 'Scene3D' },
    withSpot: { params: [
      parameter('at', 'Point3'), parameter('toward', 'Point3'), parameter('color', 'String', '#ffffff'), parameter('strength', 'Float', 1),
      parameter('reach', 'Length', 10), parameter('angle', 'Angle', 30), parameter('soft', 'Float', 0.2),
    ], result: 'Scene3D' },
    withBloom: { params: [parameter('strength', 'Float', 0.5), parameter('threshold', 'Float', 1)], result: 'Scene3D' },
    graded: { params: [parameter('exposure', 'Float', 1), parameter('tone', 'String', 'aces')], result: 'Scene3D' },
  },
  Node3D: {
    motion: { params: [parameter('keys', 'List<PoseKey>'), parameter('easing', 'String', 'linear')], result: 'Node3D' },
    withRig: { params: [parameter('rig', 'RigidRig')], result: 'Node3D' },
    playing: { params: [parameter('clip', 'String'), parameter('from', 'Time', 0)], result: 'Node3D' },
    shaping: { params: [parameter('shape', 'String'), parameter('keys', 'List<ShapeKey>'), parameter('easing', 'String', 'linear')], result: 'Node3D' },
    withDetail: { params: [parameter('beyond', 'Length'), parameter('mesh', 'Mesh')], result: 'Node3D' },
  },
  Game: {
    withRig: { params: [parameter('rig', 'RigidRig')], result: 'Game' },
  },
  Take: {
    entity: { params: [parameter('name', 'String')], result: 'Entity' },
    object: { params: [parameter('id', 'String')], result: 'Entity' },
    rebind: { params: [parameter('entity', 'Entity'), parameter('mesh', 'Mesh'), parameter('rig', 'RigidRig')], result: 'Take' },
    window: { params: [parameter('start', 'Time'), parameter('end', 'Time')], result: 'Clip' },
  },
  Clip: {
    withCamera: { params: [parameter('camera', 'Camera')], result: 'Clip' },
    withView: { params: [parameter('view', 'View3D')], result: 'Clip' },
    withViews: { params: [parameter('keys', 'List<ViewKey>')], result: 'Clip' },
    withCameras: { params: [parameter('keys', 'List<CameraKey>')], result: 'Clip' },
    withCaption: { params: [parameter('text', 'String')], result: 'Clip' },
    shot: { params: [parameter('name', 'String')], result: 'Clip' },
    withTypography: { params: [parameter('style', 'Typography')], result: 'Clip' },
    withSubtitles: { params: [parameter('track', 'SubtitleTrack'), parameter('at', 'Time', 0), parameter('burn', 'Bool', false)], result: 'Clip' },
    retime: { params: [parameter('numerator', 'Int'), parameter('denominator', 'Int', 1)], result: 'Clip' },
    trim: { params: [parameter('start', 'Time'), parameter('end', 'Time')], result: 'Clip' },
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

export const collisionFields = {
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
  Tilemap: { width: 'Int', height: 'Int' },
  Cell: { x: 'Int', y: 'Int' },
  RayHit: { id: 'String', at: 'Point3', distance: 'Length', normalX: 'Int', normalY: 'Int', normalZ: 'Int' },
};
