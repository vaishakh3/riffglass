// Orthographic course art and the eight-direction atlas share one draw batch.
export function createTopEngine(graphics, game) {
  const attributes = [['position', 3, 0], ['aUV', 2, 3], ['aTint', 3, 5], ['aKind', 1, 8]];
  const stride = 9;
  const atlas = graphics.atlas(game.gameMesh);
  const vertex = `
    precision highp float;
    in vec3 position;
    in vec2 aUV;
    in vec3 aTint;
    in float aKind;
    uniform vec2 uResolution;
    uniform vec2 uScale;
    uniform vec2 uTrack;
    uniform vec2 uRover;
    uniform vec2 uGhost;
    out vec2 vUV;
    out vec3 vTint;
    flat out float vKind;

    void main() {
      vUV = aUV;
      vTint = aTint;
      vKind = aKind;
      if (aKind == 0.0) {
        gl_Position = vec4(position, 1.0);
        return;
      }
      vec2 screen = vec2(uResolution.x * .5, uTrack.x);
      if (aKind == -5.0) {
        screen += vec2(uRover.x * uScale.x, 0.0) + position.xy * uScale.y;
      } else if (aKind == -6.0) {
        screen += vec2((position.x + uRover.x) * uScale.x, position.y * uScale.x + 3.0);
      } else if (aKind == -7.0) {
        screen += vec2(position.x + uGhost.x, uRover.y - position.y - uGhost.y) * uScale.x;
      } else {
        screen += vec2(position.x, uRover.y - position.y) * uScale.x;
        if (aKind == -3.0 && abs(position.x) > uTrack.y) {
          screen.x += sign(position.x) * 1.25;
        }
      }
      screen = ceil(screen - .0001);
      vec2 clip = (screen / uResolution * 2.0 - 1.0) * vec2(1.0, -1.0);
      gl_Position = vec4(clip, position.z, 1.0);
    }
  `;
  const fragment = `
    precision highp float;
    in vec2 vUV;
    in vec3 vTint;
    flat in float vKind;
    uniform sampler2D uAtlas;
    uniform vec2 uAtlasOrigin;
    uniform int uGate;
    out vec4 color;

    void main() {
      if (vKind == -5.0) {
        vec4 sprite = texelFetch(uAtlas, ivec2(floor(vUV + uAtlasOrigin)), 0);
        if (sprite.a == 0.0) discard;
        color = sprite;
        return;
      }
      if (vKind == -6.0 && length(vUV - .5) > .49) discard;
      vec3 pixel = vTint;
      if (vKind > 0.0) {
        int gate = int(vKind);
        pixel = gate == uGate ? vec3(.79, 1.0, .41) : gate < uGate ? vec3(.35, .90, .82) : vec3(.66, .45, .72);
      }
      if (vKind == 0.0) pixel += vec3(.037, .023, .045) * (1.0 - abs(vUV.y * 2.0 - 1.0));
      if (vKind == -1.0) pixel += vec3(.025, .019, .033) * (1.0 - abs(vUV.x * 2.0 - 1.0));
      color = vec4(pixel, 1.0);
    }
  `;

  function geometry() {
    const result = [];
    const white = '#fff3d8';
    function rect(left, near, right, far, depth, hex, kind, width = 1, height = 1) {
      const color = [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16) / 255);
      const corners = [[left, near, 0, 0], [left, far, 0, height], [right, far, width, height], [right, near, width, 0]];
      for (const index of [0, 1, 2, 0, 2, 3]) {
        const [x, z, u, v] = corners[index];
        result.push(x, z, depth, u, v, ...color, kind);
      }
    }
    const { course } = game;
    const half = course.width / 2000;
    const finish = course.finish / 1000;
    rect(-1, -1, 1, 1, .95, '#281d36', 0);
    rect(-half - .05, -20, half + .05, finish + 20, .82, '#5d3460', -2);
    rect(-half, -20, half, finish + 20, .72, '#211e36', -1);
    for (let z = -20; z < finish + 20; z++) {
      rect(-half, z, half, z + .019, .55, '#403253', -2);
      rect(-half - .001, z, -half + .028, z + .64, .42, '#ff729f', -3);
      rect(half - .028, z, half + .001, z + .64, .42, '#ff729f', -3);
      if (z % 2 === 0) rect(0, z, .025, z + .57, .42, '#72547b', -2);
    }
    for (const [index, gate] of course.gates.entries()) {
      const z = gate / 1000;
      const kind = index + 1;
      rect(-half, z, half, z + .045, .32, white, kind);
      rect(-half, z - .12, -half + .23, z + .15, .31, white, kind);
      rect(half - .23, z - .12, half, z + .15, .31, white, kind);
    }
    for (let column = 0; column < 12; column++) {
      const left = -half + column * half / 6;
      const right = left + half / 6;
      rect(left, finish, right, finish + .15, .32, column % 2 ? white : '#101020', -2);
      rect(left, finish - .15, right, finish, .32, column % 2 ? '#101020' : white, -2);
    }
    for (const [ox, oz] of course.obstacles) {
      const x = ox / 1000;
      const z = oz / 1000;
      rect(x - .28, z - .28, x + .28, z + .28, .2, '#ff5392', -2);
      rect(x - .16, z - .10, x + .16, z + .18, .19, white, -2);
    }
    for (const [left, near, right, far] of graphics.ghostOutline) rect(left, near, right, far, .15, '#caff69', -7);
    rect(-.72, -.82, .72, .82, .12, '#151427', -6);
    const { pivot, width, height } = atlas.frames[0];
    rect(-pivot[0], -pivot[1], width - pivot[0], height - pivot[1], .11, white, -5, width, height);
    return new Float32Array(result);
  }

  function frame(width, height) {
    const { scale, half, roverY } = graphics.topMetrics(width, height, game.course);
    const rover = new Float32Array(2);
    const origin = new Float32Array(2);
    const ghost = new Float32Array(2);
    const uniforms = {
      uResolution: { value: new Float32Array([width, height]), fixed: true },
      uScale: { value: new Float32Array([scale, scale / atlas.scale]), fixed: true },
      uTrack: { value: new Float32Array([roverY, half / scale]), fixed: true },
      uRover: { value: rover },
      uGhost: { value: ghost },
      uAtlasOrigin: { value: origin },
      uGate: { value: 1, integer: true },
    };
    function update(state) {
      const direction = (state.throttle < 0 ? 4 : 0) + Math.sign(state.steer ?? 0);
      const sprite = atlas.frames[(direction + 8) % 8];
      rover[0] = state.x / 1000;
      rover[1] = state.z / 1000;
      // Without a best run the outline sits far off the course, outside the view.
      ghost[0] = (state.ghost?.[0] ?? 0) / 1000;
      ghost[1] = (state.ghost?.[1] ?? -1e9) / 1000;
      origin[0] = sprite.x;
      origin[1] = sprite.y;
      uniforms.uGate.value = state.next;
    }
    return { uniforms, update };
  }

  return { geometry, frame, vertex, fragment, attributes, stride, antialias: false, texture: atlas.sheet };
}
