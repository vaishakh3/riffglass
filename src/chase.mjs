// The browser package serializes this factory. The benchmark also uses its
// geometry and shaders through Three.js, so each renderer gets the same scene.
export function createChaseEngine(graphics) {
  const attributes = [
    ['position', 3, 0], ['aNormal', 3, 3], ['aTint', 3, 6], ['aKind', 1, 9],
  ];
  const stride = 10;
  const vertex = `
    precision highp float;
    in vec3 position;
    in vec3 aNormal;
    in vec3 aTint;
    in float aKind;
    uniform vec3 uEye;
    uniform vec2 uHeading;
    uniform vec2 uProjection;
    uniform float uHorizon;
    uniform vec4 uRover;
    out vec3 vWorld;
    out vec3 vNormal;
    out vec3 vTint;
    out float vDepth;
    flat out float vKind;

    void main() {
      vKind = aKind;
      vTint = aTint;
      vNormal = aNormal;
      vWorld = position;
      vDepth = 0.0;
      if (aKind == 0.0) {
        gl_Position = vec4(position.xy, 0.999999, 1.0);
        return;
      }
      if (aKind == -5.0) {
        mat2 yaw = mat2(uRover.w, -uRover.z, uRover.z, uRover.w);
        vWorld.xz = yaw * position.xz + uRover.xy;
        vNormal.xz = yaw * aNormal.xz;
      }

      vec3 translated = vWorld - uEye;
      float side = dot(translated.xz, vec2(uHeading.y, -uHeading.x));
      float depth = dot(translated.xz, uHeading);
      vDepth = depth;
      float near = 0.2;
      float far = 160.0;
      float clipDepth = ((far + near) * depth - 2.0 * far * near) / (far - near);
      gl_Position = vec4(side * uProjection.x, translated.y * uProjection.y + uHorizon * depth, clipDepth, depth);
    }
  `;

  const fragment = `
    precision highp float;
    in vec3 vWorld;
    in vec3 vNormal;
    in vec3 vTint;
    in float vDepth;
    flat in float vKind;
    uniform vec2 uResolution;
    uniform vec2 uHeading;
    uniform vec4 uRover;
    uniform int uGate;
    uniform float uFlash;
    out vec4 color;

    float grain(vec2 cell) {
      return fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
    }
    float ridge(float x, float scale) {
      return 0.60 + 0.07 * sin(x * scale) + 0.020 * sin(x * scale * 2.8 + 1.7) + 0.012 * cos(x * scale * 5.8);
    }
    float skyFade(float y) {
      return smoothstep(.7, .93, y);
    }
    vec3 sky(vec2 uv) {
      vec3 dusk = vec3(.075, .055, .16);
      vec3 sunset = vec3(.77, .33, .46);
      float horizon = exp(-4.4 * max(0.0, uv.y - .56));
      vec3 result = mix(dusk, sunset, horizon * .78);

      vec2 delta = uv - vec2(.72 - uHeading.x * .07, .72);
      delta.x *= uResolution.x / uResolution.y;
      float radius = length(delta);
      result += vec3(.23, .084, .037) * exp(-radius * 5.0);
      float sun = 1.0 - smoothstep(.103, .106, radius);
      vec3 sunlit = mix(vec3(1.0, .39, .33), vec3(1.0, .79, .48), clamp(delta.y * 5.0 + .5, 0.0, 1.0));
      float stripes = step(.77, fract(delta.y * 113.0)) * smoothstep(.03, .075, -delta.y);
      result = mix(result, sunlit, sun * (1.0 - stripes * .64));

      vec2 cells = uv * uResolution / 6.0;
      float star = step(.987, grain(floor(cells))) * (1.0 - smoothstep(.04, .23, length(fract(cells) - .5)));
      result += skyFade(uv.y) * star * vec3(.34, .27, .42);

      float x = uv.x + uHeading.x * .22;
      result = mix(result, vec3(.39, .19, .35), 1.0 - smoothstep(-.002, .002, uv.y - ridge(x + .26, 10.0) + .027));
      return mix(result, vec3(.20, .13, .25), 1.0 - smoothstep(-.002, .002, uv.y - ridge(x, 9.0) + .064));
    }

    void main() {
      vec2 uv = gl_FragCoord.xy / uResolution;
      vec3 pixel;
      if (vKind == 0.0) {
        pixel = sky(uv);
      } else {
        float mist = smoothstep(18.0, 115.0, vDepth);
        vec3 tint = vTint;
        if (vKind > 0.0) {
          int gate = int(vKind);
          tint = gate == uGate ? vec3(.73, 1.0, .32) : gate < uGate ? vec3(.26, .81, .71) : vec3(.66, .46, .76);
        }
        vec3 n = normalize(vNormal);
        vec3 view = normalize(vec3(-uHeading.x, .31, -uHeading.y));
        vec3 light = normalize(vec3(-.43, .72, -.54));
        float direct = max(dot(light, n), 0.0);
        float edge = pow(1.0 - max(dot(n, view), 0.0), 3.0);
        pixel = tint * (.42 + .57 * direct) + vec3(.16, .10, .22) * edge * .36;
        if (vKind == -1.0 || vKind == -2.0) {
          float noise = grain(floor(vWorld.xz * (vKind == -1.0 ? 7.0 : 61.0)));
          float seam = 1.0 - smoothstep(.012, .055, abs(fract(vWorld.z * .5 + .5) - .5));
          float dune = sin(vWorld.x * .31 + sin(vWorld.z * .38)) * .035;
          pixel += vKind == -1.0 ? noise * .018 + dune : noise * .023 + seam * .021;
          vec2 shadow = (vWorld.xz - uRover.xy) / vec2(.86, 1.27);
          pixel *= 1.0 - .46 * (1.0 - smoothstep(.15, 1.0, dot(shadow, shadow)));
        }
        if (vKind > 0.0 || vKind == -4.0) pixel = mix(pixel, tint, .62);
        if (vKind == -5.0) pixel += vec3(.26, .22, .16) * pow(max(dot(n, normalize(light + view)), 0.0), 18.0);
        pixel = mix(pixel, vec3(.36, .21, .33), mist);
      }
      float vignette = smoothstep(.28, .77, length((uv - .5) * vec2(.91, 1.08)));
      pixel *= 1.0 - .18 * vignette;
      if (uFlash > 0.0 && (uv.y < .012 || uv.y > .988)) pixel = mix(pixel, vec3(.73, 1.0, .32), uFlash);
      color = vec4(pixel, 1.0);
    }
  `;

  function geometry(game) {
    const data = [];
    const rgb = color => [1, 3, 5].map(index => Number.parseInt(color.slice(index, index + 2), 16) / 255);
    function polygon(points, normal, color, kind) {
      if (data.length > 3_000_000) throw new Error('The course exceeds the WebGL preview geometry budget.');
      const tint = rgb(color);
      for (let index = 1; index + 1 < points.length; index++) {
        for (const point of [points[0], points[index], points[index + 1]]) data.push(...point, ...normal, ...tint, kind);
      }
    }
    const white = '#fff0d8';
    const roadEnd = game.course.finish / 1000;
    const half = game.course.width / 2000;
    const start = -45;
    const end = roadEnd + 90;
    function strip(left, near, right, far, color, kind, y = 0.005) {
      polygon([[left, y, near], [left, y, far], [right, y, far], [right, y, near]], [0, 1, 0], color, kind);
    }
    function mesh(parts, x, z, kind) {
      for (const part of parts) {
        for (const face of graphics.faces(part)) {
          const points = face.points.map(([px, y, pz]) => [px + x, y, pz + z]);
          polygon(points, face.normal, part.color, kind);
        }
      }
    }

    polygon([[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]], [0, 1, 0], white, 0);
    strip(-half - 180, start, half + 180, end, '#4d3851', -1, -0.022);
    strip(-half - .22, start, half + .22, end, '#ad6489', -3, -0.008);
    strip(-half, start, half, end, '#29263d', -2, 0);
    for (let z = -26; z < roadEnd + 54; z += 2) {
      strip(-.018, z, .018, z + .78, '#a391a7', -3);
      strip(-half - .14, z, -half + .012, z + 1.25, '#fbb0a3', -4);
      strip(half - .012, z, half + .14, z + 1.25, '#fbb0a3', -4);
    }
    for (let col = 0; col < 12; col++) {
      const x = -half + col * half / 6;
      const right = x + half / 6;
      strip(x, roadEnd - .27, right, roadEnd, col % 2 ? white : '#211f31', -3, .03);
      strip(x, roadEnd, right, roadEnd + .27, col % 2 ? '#211f31' : white, -3, .03);
    }
    for (const [index, crossing] of game.course.gates.entries()) {
      const z = crossing / 1000;
      mesh(game.arch, 0, z, index + 1);
      strip(-half, z - .04, half, z + .04, white, index + 1, .03);
    }
    const obstacle = [
      { kind: 'box', center: [0, .24, 0], size: [.55, .48, .55], color: '#b52564' },
      { kind: 'box', center: [0, .495, 0], size: [.36, .03, .36], color: '#ffbd82' },
    ];
    for (const [x, z] of game.course.obstacles) mesh(obstacle, x / 1000, z / 1000, -3);
    mesh(game.mesh, 0, 0, -5);
    return new Float32Array(data);
  }

  function frame(width, height) {
    const eye = new Float32Array(3);
    const heading = new Float32Array(2);
    const rover = new Float32Array(4);
    const uniforms = {
      uEye: { value: eye }, uHeading: { value: heading }, uRover: { value: rover },
      uProjection: { value: new Float32Array([1.76 * height / width, 1.76]) },
      uHorizon: { value: 1 - 2 * Math.floor(height * .43) / height },
      uResolution: { value: new Float32Array([width, height]) },
      uGate: { value: 1 }, uFlash: { value: 0 },
    };
    function update(state, camera, eventAge = Infinity) {
      const shot = graphics.chaseCamera(state, camera);
      eye.set(shot.eye);
      heading[0] = Math.sin(shot.angle);
      heading[1] = Math.cos(shot.angle);
      const yaw = (state.steer ?? 0) * .00013;
      rover[0] = shot.x;
      rover[1] = shot.z;
      rover[2] = Math.sin(yaw);
      rover[3] = Math.cos(yaw);
      uniforms.uGate.value = state.next;
      uniforms.uFlash.value = Math.max(0, 1 - eventAge / .35);
    }
    return { uniforms, update };
  }

  function webgl(canvas, vertices, { antialias = true, preserveDrawingBuffer = false } = {}) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias, preserveDrawingBuffer });
    if (!gl) return undefined;
    const program = gl.createProgram();
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(kind);
      gl.shaderSource(shader, '#version 300 es\n' + source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const message = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        gl.deleteProgram(program);
        throw new Error(message);
      }
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const message = gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      throw new Error(message);
    }
    gl.useProgram(program);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    for (const [name, size, offset] of attributes) {
      const location = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride * 4, offset * 4);
    }
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.viewport(0, 0, canvas.width, canvas.height);
    const { uniforms, update } = frame(canvas.width, canvas.height);
    const locations = Object.fromEntries(Object.keys(uniforms).map(name => [name, gl.getUniformLocation(program, name)]));
    gl.uniform2fv(locations.uProjection, uniforms.uProjection.value);
    gl.uniform2fv(locations.uResolution, uniforms.uResolution.value);
    gl.uniform1f(locations.uHorizon, uniforms.uHorizon.value);

    function render(state, camera, eventAge) {
      update(state, camera, eventAge);
      gl.uniform3fv(locations.uEye, uniforms.uEye.value);
      gl.uniform2fv(locations.uHeading, uniforms.uHeading.value);
      gl.uniform4fv(locations.uRover, uniforms.uRover.value);
      gl.uniform1f(locations.uFlash, uniforms.uFlash.value);
      gl.uniform1i(locations.uGate, uniforms.uGate.value);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, vertices.length / stride);
    }

    function dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    }

    return { render, dispose, gl, canvas, stats: () => ({ calls: 1, triangles: vertices.length / stride / 3 }) };
  }

  return { geometry, frame, webgl, vertex, fragment, attributes, stride };
}
