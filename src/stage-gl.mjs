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
    uniform vec3 eye;
    uniform vec3 forward;
    uniform vec3 right;
    uniform vec3 up;
    uniform vec2 projection;
    uniform bool perspective;
    flat out vec3 lit;

    void main() {
      mat2 yaw = mat2(rotation.x, -rotation.y, rotation.y, rotation.x);
      vec2 rotatedPosition = yaw * position.xz;
      vec3 world = vec3(rotatedPosition.x, position.y, rotatedPosition.y) * scale + origin;
      vec2 rotated = yaw * normal.xz;
      vec3 n = vec3(rotated.x, normal.y, rotated.y);
      lit = tint * (0.48 + 0.48 * max(0.0, dot(n, vec3(-0.34, 0.78, 0.49))));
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
    flat in vec3 lit;
    out vec4 color;
    void main() { color = vec4(lit, 1.0); }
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
  const uniforms = Object.fromEntries(['eye', 'forward', 'right', 'up', 'projection', 'perspective'].map(
    name => [name, gl.getUniformLocation(program, name)],
  ));
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
  gl.depthFunc(gl.LESS);

  const cache = new Map();
  const rgb = hex => [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16) / 255);

  function discard({ vao, vertices, index, instances }) {
    gl.deleteVertexArray(vao);
    gl.deleteBuffer(vertices);
    gl.deleteBuffer(index);
    gl.deleteBuffer(instances);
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
    const packed = [];
    const indices = [];
    const faces = mesh.flatMap(part => graphics.faces(part));
    for (const face of faces) {
      const base = packed.length / 9;
      const tint = rgb(face.color);
      for (const point of face.points) packed.push(...point, ...face.normal, ...tint);
      for (let i = 1; i < face.points.length - 1; i++) indices.push(base, base + i, base + i + 1);
    }
    const vao = gl.createVertexArray();
    const vertices = gl.createBuffer();
    const index = gl.createBuffer();
    const instances = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.from(packed), gl.STATIC_DRAW);
    for (let attribute = 0; attribute < 3; attribute++) {
      gl.enableVertexAttribArray(attribute);
      gl.vertexAttribPointer(attribute, 3, gl.FLOAT, false, 36, attribute * 12);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, Uint32Array.from(indices), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    for (const [attribute, size, offset] of [[3, 3, 0], [4, 2, 12], [5, 1, 20]]) {
      gl.enableVertexAttribArray(attribute);
      gl.vertexAttribPointer(attribute, size, gl.FLOAT, false, 24, offset);
      gl.vertexAttribDivisor(attribute, 1);
    }
    const result = { vao, vertices, index, instances, count: indices.length };
    cache.set(mesh, result);
    return result;
  }

  let metrics;
  function render(scene) {
    const { view, objects, background } = scene;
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
    const groups = Map.groupBy(objects, object => object.mesh);
    let triangles = 0;
    for (const [mesh, poses] of groups) {
      const { vao, instances, count } = geometry(mesh);
      const transforms = new Float32Array(poses.length * 6);
      let offset = 0;
      for (const { position, yaw, scale } of poses) {
        const angle = yaw * Math.PI / 180;
        transforms.set([...position, Math.cos(angle), Math.sin(angle), scale], offset);
        offset += 6;
      }
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, instances);
      gl.bufferData(gl.ARRAY_BUFFER, transforms, gl.STREAM_DRAW);
      gl.drawElementsInstanced(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0, poses.length);
      triangles += count / 3 * poses.length;
    }
    metrics = { calls: groups.size, triangles, instances: objects.length };
  }

  function dispose() {
    for (const value of cache.values()) discard(value);
    cache.clear();
    gl.deleteProgram(program);
  }

  return { gl, canvas, render, dispose, stats: () => metrics };
}
