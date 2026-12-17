// Research-only WebGL2 pass over the CPU projection. Use a dedicated context.
// The GL framebuffer is upright. The depth input and linear readback are top-down.
const vertex = `#version 300 es
layout(location=0) in vec4 bounds;
layout(location=1) in vec4 centerDepthAlpha;
layout(location=2) in vec4 conicDx;
layout(location=3) in vec4 dyRgb;
uniform vec2 size;
flat out vec4 ellipse;
flat out vec3 conic;
flat out vec2 slope;
flat out vec3 rgb;
void main() {
  vec2 p = mix(bounds.xy, bounds.zw, vec2(gl_VertexID & 1, gl_VertexID >> 1));
  gl_Position = vec4((p / size - 0.5) * vec2(2.0, -2.0), 0.0, 1.0);
  ellipse = centerDepthAlpha;
  conic = conicDx.xyz;
  slope = vec2(conicDx.w, dyRgb.x);
  rgb = dyRgb.yzw;
}`;

const fragment = `#version 300 es
precision highp float;
uniform highp sampler2D mesh;
uniform vec2 size;
uniform vec2 clipZ;
flat in vec4 ellipse;
flat in vec3 conic;
flat in vec2 slope;
flat in vec3 rgb;
out vec4 color;
void main() {
  vec2 pixel = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
  vec2 d = pixel - ellipse.xy;
  float q = dot(conic, vec3(d.x*d.x, 2.0*d.x*d.y, d.y*d.y));
  float z = ellipse.z + dot(slope, d);
  if (q > 9.0 || z < clipZ.x || z > clipZ.y) discard;
  float surface = texelFetch(mesh, ivec2(pixel), 0).r;
  if (surface > 0.0 && z >= surface) discard;
  float alpha = ellipse.w * exp(-0.5 * max(0.0, q));
  color = vec4(rgb * alpha, alpha);
}`;

const stride = 16; // Four vec4 attributes per instance.
const finite = n => Number.isFinite(n) && Number.isFinite(Math.fround(n));
const vector = (v, n) => Array.isArray(v) && v.length === n && v.every(finite);

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

// Sorting in double precision before packing preserves near ties. IDs refer to
// the original source order even when the projected records arrive shuffled.
export function packSplats(frame, target) {
  const { width, height, near, far } = frame?.camera ?? {};
  check(frame?.schema === 'presenter.splats/1' && Number.isSafeInteger(width) && width > 0 &&
    Number.isSafeInteger(height) && height > 0 && finite(near) && finite(far) &&
    Math.fround(near) > 0 && Math.fround(near) < Math.fround(far), 'Invalid projection or clip range');
  const { rgba, splats } = frame;
  check(Array.isArray(rgba) && Array.isArray(splats) && target instanceof Float32Array &&
    splats.length * stride <= target.length, 'Expected projected splats within capacity');
  const seen = new Set();
  let quadPixels = 0, offset = 0;
  for (const s of splats) {
    check(s && Number.isSafeInteger(s.id) && s.id >= 0 && s.id < rgba.length && !seen.has(s.id), 'Invalid or duplicate splat ID');
    seen.add(s.id);
    const color = rgba[s.id];
    check(vector(color, 4) && color.every(c => c >= 0 && c <= 1), 'Expected linear RGBA in [0,1]');
    check(vector(s.center, 2) && vector(s.slope, 2) && vector(s.conic, 3) &&
      finite(s.depth) && near <= s.depth && s.depth <= far && finite(s.gain) &&
      s.gain >= 0 && s.gain <= 1, 'Invalid projected ellipse');
    const [a, b, c] = s.conic.map(Math.fround);
    check(a > 0 && a * c > b * b, 'Expected positive definite float32 conic');
    check(vector(s.bounds, 4) && s.bounds.every(Number.isInteger), 'Expected integer bounds');
    const [l, t, r, bot] = s.bounds;
    check(0 <= l && l < r && r <= width && 0 <= t && t < bot && bot <= height, 'Expected clipped bounds');
    quadPixels += (r - l) * (bot - t);
  }
  for (const s of [...splats].sort((a, b) => b.depth - a.depth || a.id - b.id)) {
    const [r, g, b, opacity] = rgba[s.id];
    target.set([...s.bounds, ...s.center, s.depth, opacity * s.gain, ...s.conic, ...s.slope, r, g, b], offset);
    offset += stride;
  }
  return { submitted: rgba.length, projected: splats.length, quadPixels, instanceBytes: offset * 4 };
}

function compile(gl, program, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  gl.attachShader(program, shader);
  gl.deleteShader(shader);
  check(gl.getShaderParameter(shader, gl.COMPILE_STATUS), gl.getShaderInfoLog(shader));
}

export function createSplatPass(gl, { width, height, capacity, precision = 'auto' }) {
  const limit = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  check([width, height].every(n => Number.isSafeInteger(n) && n > 0 && n <= limit) &&
    width * height <= 4194304 && Number.isSafeInteger(capacity) && capacity > 0 && capacity <= 262144,
  'Invalid splat dimensions or capacity');
  const float = !!gl.getExtension('EXT_color_buffer_float');
  const blend = float && !!gl.getExtension('EXT_float_blend');
  if (precision === 'auto') precision = blend ? 'rgba32f' : float ? 'rgba16f' : 'rgba8';
  const bytes = precision === 'rgba32f' && blend ? 16 :
    precision === 'rgba16f' && float ? 8 : precision === 'rgba8' ? 4 : 0;
  check(bytes, 'Unavailable splat target precision: ' + precision);
  const program = gl.createProgram(), vao = gl.createVertexArray(), vbo = gl.createBuffer();
  const output = gl.createTexture(), mesh = gl.createTexture(), target = gl.createFramebuffer();
  const data = new Float32Array(stride * capacity), depth = new Float32Array(width * height);
  let disposed = false, draws = 0;

  function dispose() {
    if (disposed) return;
    disposed = true;
    gl.useProgram(null);
    gl.deleteProgram(program);
    gl.deleteVertexArray(vao);
    gl.deleteBuffer(vbo);
    gl.deleteTexture(mesh);
    gl.deleteTexture(output);
    gl.deleteFramebuffer(target);
  }

  function texture(handle, format) {
    gl.bindTexture(gl.TEXTURE_2D, handle);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  }
  function healthy() {
    const error = gl.getError();
    check(!gl.isContextLost() && error === gl.NO_ERROR, 'WebGL2 splat operation failed: ' + error);
  }

  let clip;
  try {
    compile(gl, program, gl.VERTEX_SHADER, vertex);
    compile(gl, program, gl.FRAGMENT_SHADER, fragment);
    gl.linkProgram(program);
    check(gl.getProgramParameter(program, gl.LINK_STATUS), gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.uniform2f(gl.getUniformLocation(program, 'size'), width, height);
    gl.uniform1i(gl.getUniformLocation(program, 'mesh'), 0);
    clip = gl.getUniformLocation(program, 'clipZ');
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, stride * 4, i * 16);
      gl.vertexAttribDivisor(i, 1);
    }
    gl.activeTexture(gl.TEXTURE0);
    texture(output, bytes === 16 ? gl.RGBA32F : bytes === 8 ? gl.RGBA16F : gl.RGBA8);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, output, 0);
    check(gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE, 'Incomplete splat framebuffer');
    texture(mesh, gl.R32F);
    healthy();
  } catch (error) {
    dispose();
    throw error;
  }

  const storage = data.byteLength + depth.byteLength + width * height * bytes;
  const info = Object.freeze({ width, height, capacity, precision, depth: 'r32f', instanceStride: stride * 4,
    gpuPayloadBytes: storage, cpuStagingBytes: data.byteLength + depth.byteLength,
    fragmentBits: gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT).precision });

  function render(frame) {
    const begin = performance.now();
    check(!disposed, 'Disposed splat pass');
    check(frame?.camera?.width === width && frame.camera.height === height, 'Mismatched splat dimensions');
    const stats = packSplats(frame, data);
    const rows = frame.meshDepth;
    check(Array.isArray(rows) && rows.length === height, 'Invalid mesh depth rows');
    // Compare first, then mutate. A rejected seek must not poison the upload cache.
    let changed = !draws, i = 0;
    for (const row of rows) {
      check(Array.isArray(row) && row.length === width, 'Invalid mesh depth columns');
      for (const z of row) {
        check(z === null || (finite(z) && Math.fround(z) > 0), 'Expected positive mesh depth or null');
        if (depth[i++] !== Math.fround(z ?? 0)) changed = true;
      }
    }
    if (changed) {
      i = 0;
      for (const row of rows) for (const z of row) depth[i++] = z ?? 0;
    }
    const prepared = performance.now();
    gl.useProgram(program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.DITHER);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, mesh);
    if (changed) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RED, gl.FLOAT, depth);
    gl.uniform2f(clip, frame.camera.near, frame.camera.far);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    if (stats.projected) {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, stats.projected * stride);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, stats.projected);
    }
    healthy();
    return { ...stats, frame: frame.frame, reusedBytes: draws++ ? storage : 0,
      uploadedBytes: stats.instanceBytes + (changed ? depth.byteLength : 0),
      depthUploadBytes: changed ? depth.byteLength : 0, prepareMs: prepared - begin, submitMs: performance.now() - prepared };
  }

  function readback() {
    check(!disposed && draws > 0, 'Draw before reading the splat pass');
    const begin = performance.now();
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    const row = width * 4;
    const raw = bytes === 4 ? new Uint8Array(row * height) : new Float32Array(row * height);
    gl.readPixels(0, 0, width, height, gl.RGBA, bytes === 4 ? gl.UNSIGNED_BYTE : gl.FLOAT, raw);
    healthy();
    const pixels = new Float32Array(raw.length);
    for (let y = 0; y < height; y++) {
      const start = (height - y - 1) * row;
      pixels.set(raw.subarray(start, start + row), y * row);
    }
    if (bytes === 4) for (let k = 0; k < pixels.length; k++) pixels[k] /= 255;
    return { pixels, readbackBytes: raw.byteLength, readbackMs: performance.now() - begin };
  }

  return { info, render, readback, dispose };
}
