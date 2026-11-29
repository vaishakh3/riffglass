// A self-contained browser adapter for a single indexed-by-vertex draw batch.
export function createWebGLBatch(canvas, engine, vertices, {
  antialias = engine.antialias, preserveDrawingBuffer = false, texture,
} = {}) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias, preserveDrawingBuffer });
  if (!gl) return undefined;

  const program = gl.createProgram();
  for (const [kind, source] of [[gl.VERTEX_SHADER, engine.vertex], [gl.FRAGMENT_SHADER, engine.fragment]]) {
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
  for (const [name, size, offset] of engine.attributes) {
    const location = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, engine.stride * 4, offset * 4);
  }
  let atlas;
  if (texture) {
    atlas = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, atlas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const pixels = new Uint8Array(texture.pixels.buffer, texture.pixels.byteOffset, texture.pixels.byteLength);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, texture.width, texture.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.uniform1i(gl.getUniformLocation(program, 'uAtlas'), 0);
  }
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.viewport(0, 0, canvas.width, canvas.height);

  const { uniforms, update } = engine.frame(canvas.width, canvas.height);
  const setters = { 2: 'uniform2fv', 3: 'uniform3fv', 4: 'uniform4fv' };
  const dynamic = [];
  for (const [name, uniform] of Object.entries(uniforms)) {
    const location = gl.getUniformLocation(program, name);
    const method = setters[uniform.value?.length] ?? (uniform.integer ? 'uniform1i' : 'uniform1f');
    const upload = () => gl[method](location, uniform.value);
    if (uniform.fixed) upload();
    else dynamic.push(upload);
  }
  const count = vertices.length / engine.stride;
  function render(...args) {
    update(...args);
    for (const upload of dynamic) upload();
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, count);
  }

  function dispose() {
    if (atlas) gl.deleteTexture(atlas);
    gl.deleteBuffer(buffer);
    gl.deleteVertexArray(vao);
    gl.deleteProgram(program);
  }

  return { render, dispose, gl, canvas, stats: () => ({ calls: 1, triangles: count / 3 }) };
}
