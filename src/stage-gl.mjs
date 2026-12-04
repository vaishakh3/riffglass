// This factory is serialized into web and offline players.
export function createStageRenderer(canvas, graphics, { preserveDrawingBuffer = false } = {}) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, preserveDrawingBuffer });
  if (!gl) return undefined;

  const vertex = `#version 300 es
    precision highp float;
    layout(location=0) in vec3 position;
    layout(location=1) in vec3 normal;
    layout(location=2) in vec3 tint;
    layout(location=3) in vec3 origin;
    layout(location=4) in vec2 rotation;
    layout(location=5) in float scale;
    layout(location=6) in vec2 uv;
    uniform vec3 eye;
    uniform vec3 forward;
    uniform vec3 right;
    uniform vec3 up;
    uniform vec2 projection;
    uniform bool perspective;
    flat out vec3 baseTint;
    uniform bool lit;
    uniform vec3 toSun;
    uniform vec3 sunLight;
    uniform vec3 skyLight;
    flat out vec3 lighting;
    out vec2 texcoord;

    void main() {
      mat2 yaw = mat2(rotation.x, -rotation.y, rotation.y, rotation.x);
      vec2 rotatedPosition = yaw * position.xz;
      vec3 world = vec3(rotatedPosition.x, position.y, rotatedPosition.y) * scale + origin;
      vec2 rotated = yaw * normal.xz;
      vec3 n = vec3(rotated.x, normal.y, rotated.y);
      baseTint = tint;
      lighting = lit ? skyLight + sunLight * max(0.0, dot(n, toSun)) : vec3(0.48 + 0.48 * max(0.0, dot(n, vec3(-0.34, 0.78, 0.49))));
      texcoord = uv;
      vec3 delta = world - eye;
      vec2 xy = vec2(dot(right, delta), dot(up, delta)) * projection;
      float depth = dot(forward, delta);
      float near = 0.05;
      float far = 50000.0;
      if (perspective) {
        gl_Position = vec4(xy, ((far + near) * depth - 2.0 * near * far) / (far - near), depth);
      } else {
        gl_Position = vec4(xy, 2.0 * (depth - near) / (far - near) - 1.0, 1.0);
      }
    }
  `;
  const fragment = `#version 300 es
    precision highp float;
    flat in vec3 baseTint;
    flat in vec3 lighting;
    uniform bool lit;
    in vec2 texcoord;
    uniform bool textured;
    uniform sampler2D materialMap;
    out vec4 color;
    vec3 toLinear(vec3 s) {
      return mix(s / 12.92, pow((s + 0.055) / 1.055, vec3(2.4)), greaterThan(s, vec3(0.04045)));
    }
    vec3 toSRGB(vec3 s) {
      return mix(s * 12.92, 1.055 * pow(s, vec3(1.0 / 2.4)) - 0.055, greaterThan(s, vec3(0.0031308)));
    }
    void main() {
      vec3 tint = textured ? toSRGB(toLinear(texture(materialMap, texcoord).rgb) * toLinear(baseTint)) : baseTint;
      color = vec4(lit ? toSRGB(toLinear(tint) * lighting) : tint * lighting, 1.0);
    }
  `;

  function compile(kind, source) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const reason = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(reason);
    }
    return shader;
  }

  const program = gl.createProgram();
  for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = compile(kind, source);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const reason = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(reason);
  }
  gl.useProgram(program);
  const uniforms = Object.fromEntries(['eye', 'forward', 'right', 'up', 'projection', 'perspective', 'textured', 'lit', 'toSun', 'sunLight', 'skyLight'].map(
    name => [name, gl.getUniformLocation(program, name)],
  ));
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
  gl.depthFunc(gl.LESS);

  const cache = new Map();
  const maps = new Map();
  const rgb = hex => [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  const white = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, white);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, Uint8Array.of(255, 255, 255, 255));

  function discard({ vao, vertices, index, instances }) {
    gl.deleteVertexArray(vao);
    gl.deleteBuffer(vertices);
    gl.deleteBuffer(index);
    gl.deleteBuffer(instances);
  }

  function bindMap(map) {
    let texture = maps.get(map.id);
    if (texture) {
      maps.delete(map.id);
      gl.bindTexture(gl.TEXTURE_2D, texture);
    } else {
      if (maps.size >= 32) {
        const oldest = maps.keys().next().value;
        gl.deleteTexture(maps.get(oldest));
        maps.delete(oldest);
      }
      texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, map.width, map.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, graphics.texturePixels(map));
    }
    maps.set(map.id, texture);
  }

  function geometry(mesh) {
    if (cache.has(mesh)) {
      const value = cache.get(mesh);
      cache.delete(mesh);
      cache.set(mesh, value);
      return value;
    }
    if (cache.size >= 64) {
      const oldest = cache.keys().next().value;
      discard(cache.get(oldest));
      cache.delete(oldest);
    }
    const { vertices: packed, indices, ranges, stride, textured } = graphics.stageGeometry(mesh);
    const vao = gl.createVertexArray();
    const vertices = gl.createBuffer();
    const index = gl.createBuffer();
    const instances = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
    gl.bufferData(gl.ARRAY_BUFFER, packed, gl.STATIC_DRAW);
    for (let attribute = 0; attribute < 3; attribute++) {
      gl.enableVertexAttribArray(attribute);
      gl.vertexAttribPointer(attribute, 3, gl.FLOAT, false, stride * 4, attribute * 12);
    }
    if (textured) {
      gl.enableVertexAttribArray(6);
      gl.vertexAttribPointer(6, 2, gl.FLOAT, false, stride * 4, 36);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    for (const [attribute, size, offset] of [[3, 3, 0], [4, 2, 12], [5, 1, 20]]) {
      gl.enableVertexAttribArray(attribute);
      gl.vertexAttribPointer(attribute, size, gl.FLOAT, false, 24, offset);
      gl.vertexAttribDivisor(attribute, 1);
    }
    const result = { vao, vertices, index, instances, ranges, transforms: new Float32Array(0) };
    cache.set(mesh, result);
    return result;
  }

  let metrics;
  function render(scene) {
    const { view, objects, background, light } = scene;
    const { forward, right, up } = graphics.cameraBasis(view);
    const perspective = view.mode === 'perspective';
    const focal = perspective ? 1 / Math.tan(view.size * Math.PI / 360) : 2 / view.size;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(...rgb(background), 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform3fv(uniforms.eye, view.eye);
    gl.uniform3fv(uniforms.forward, forward);
    gl.uniform3fv(uniforms.right, right);
    gl.uniform3fv(uniforms.up, up);
    gl.uniform2f(uniforms.projection, focal * canvas.height / canvas.width, focal);
    gl.uniform1i(uniforms.perspective, Number(perspective));
    gl.uniform1i(uniforms.lit, Number(Boolean(light)));
    if (light) {
      const toLinear = value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      gl.uniform3fv(uniforms.toSun, light.toSun);
      gl.uniform3fv(uniforms.sunLight, rgb(light.sun).map(value => toLinear(value) * light.sunStrength));
      gl.uniform3fv(uniforms.skyLight, rgb(light.sky).map(value => toLinear(value) * light.skyStrength));
    }
    const groups = Map.groupBy(objects, object => object.mesh);
    let triangles = 0;
    let calls = 0;
    for (const [mesh, poses] of groups) {
      const batch = geometry(mesh);
      const { vao, instances, ranges } = batch;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, instances);
      const components = poses.length * 6;
      if (batch.transforms.length < components) {
        batch.transforms = new Float32Array(components);
        gl.bufferData(gl.ARRAY_BUFFER, batch.transforms.byteLength, gl.STREAM_DRAW);
      }
      graphics.stageInstances(poses, batch.transforms);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, batch.transforms, 0, components);
      for (const { offset, count, texture } of ranges) {
        gl.uniform1i(uniforms.textured, Number(Boolean(texture)));
        if (texture) bindMap(texture);
        gl.drawElementsInstanced(gl.TRIANGLES, count, gl.UNSIGNED_INT, offset * 4, poses.length);
        triangles += count / 3 * poses.length;
        calls++;
      }
    }
    metrics = { calls, triangles, instances: objects.length };
  }

  function dispose() {
    for (const value of cache.values()) discard(value);
    cache.clear();
    for (const texture of maps.values()) gl.deleteTexture(texture);
    maps.clear();
    gl.deleteTexture(white);
    gl.deleteProgram(program);
  }

  return { gl, canvas, render, dispose, stats: () => metrics };
}
