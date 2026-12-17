import * as THREE from 'three';
import { staticGrove } from './grove-page.mjs';
import { createStageRenderer } from '/src/stage-gl.mjs';

export function stageFixture(graphics, canvas, meshes, samples, grove) {
  const props = grove?.props.map(object => ({ ...object, mesh: meshes[object.mesh] }));
  const layouts = samples.map(({ view, background, objects }) => ({
    view, background, objects: props ?? objects.map(object => ({ ...object, mesh: meshes[object.mesh] })),
  }));
  const surface = canvas();
  const reference = createStageRenderer(surface, graphics);
  if (!reference) throw new Error('The stage benchmark needs WebGL2.');
  const actual = reference.gl;
  // The stage links on the first draw and specializes for the projection type.
  // Kinetic Signal cuts from perspective to orthographic at three seconds.
  const shaders = new Map();
  for (const frame of layouts) {
    const mode = frame.view.mode;
    if (shaders.has(mode)) continue;
    reference.render(frame);
    const program = actual.getParameter(actual.CURRENT_PROGRAM);
    shaders.set(mode, new Map(actual.getAttachedShaders(program).map(shader => [
      actual.getShaderParameter(shader, actual.SHADER_TYPE),
      actual.getShaderSource(shader).replace(/^#version 300 es\n/, ''),
    ])));
  }
  reference.dispose();
  actual.getExtension('WEBGL_lose_context')?.loseContext();

  const capacities = new Map();
  for (const { objects } of props ? [layouts[0]] : layouts) {
    for (const [mesh, poses] of Map.groupBy(objects, object => object.mesh)) {
      capacities.set(mesh, Math.max(capacities.get(mesh) ?? 0, poses.length));
    }
  }

  function createRenderer(name, options) {
    const surface = canvas();
    if (name === 'riffglass') return createStageRenderer(surface, graphics, { ...options, exclusiveContext: true });
    const gl = surface.getContext('webgl2', { alpha: false, antialias: true, ...options });
    if (!gl) throw new Error('The Three.js stage benchmark needs WebGL2.');
    const renderer = new THREE.WebGLRenderer({ context: gl, canvas: surface, antialias: true, ...options });
    renderer.setPixelRatio(1);
    renderer.setSize(surface.width, surface.height, false);
    const camera = new THREE.Camera();
    const scene = new THREE.Scene();
    const uniforms = Object.fromEntries(['eye', 'forward', 'right', 'up', 'projection', 'perspective'].map(name => [name, { value: null }]));
    function setView(view, background) {
      const basis = graphics.cameraBasis(view);
      uniforms.eye.value = view.eye;
      uniforms.forward.value = basis.forward;
      uniforms.right.value = basis.right;
      uniforms.up.value = basis.up;
      uniforms.perspective.value = view.mode === 'perspective';
      const focal = uniforms.perspective.value ? 1 / Math.tan(view.size * Math.PI / 360) : 2 / view.size;
      uniforms.projection.value = [focal * surface.height / surface.width, focal];
      renderer.setClearColor(background);
      return basis;
    }
    if (grove && grove.three !== 'stream') {
      return staticGrove(renderer, gl, graphics, meshes[0], grove, layouts[0], shaders.get('perspective'), uniforms, setView);
    }
    const materials = new Map([...shaders].map(([mode, shaderTypes]) => [mode, new THREE.RawShaderMaterial({
      vertexShader: shaderTypes.get(actual.VERTEX_SHADER),
      fragmentShader: shaderTypes.get(actual.FRAGMENT_SHADER),
      glslVersion: THREE.GLSL3, side: THREE.FrontSide, depthFunc: THREE.LessDepth, uniforms,
    })]));
    const models = new Map();
    for (const [mesh, capacity] of capacities) {
      const geometry = new THREE.InstancedBufferGeometry();
      const { vertices, indices, stride } = grove ? graphics.drawBuffers(graphics.unlitMesh(mesh), false) : graphics.stageGeometry(mesh);
      const packed = new THREE.InterleavedBuffer(vertices, stride);
      for (const [index, name] of ['position', 'normal', 'tint'].entries()) geometry
        .setAttribute(name, new THREE.InterleavedBufferAttribute(packed, 3, index * 3));
      geometry.setIndex(new THREE.BufferAttribute(indices, 1));
      const transforms = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * 6), 6);
      transforms.setUsage(THREE.StreamDrawUsage);
      for (const [name, size, offset] of [['origin', 3, 0], ['rotation', 2, 3], ['scale', 1, 5]]) {
        geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(transforms, size, offset));
      }
      const model = new THREE.Mesh(geometry, materials.get(layouts[0].view.mode));
      model.frustumCulled = false;
      scene.add(model);
      models.set(mesh, { model, geometry, transforms });
    }

    let instances = 0;
    return {
      canvas: surface, gl,
      render({ view, background, objects }) {
        const basis = setView(view, background);
        const inView = graphics.frustum(view, surface.width / surface.height, basis);
        const blocks = grove && inView.blocks?.(objects);
        const visible = blocks?.kept ?? objects.filter(inView);
        const groups = blocks?.single && visible.length ? new Map([[visible[0].mesh, visible]])
          : Map.groupBy(visible, object => object.mesh);
        for (const [mesh, entry] of models) {
          const poses = groups.get(mesh);
          entry.model.visible = Boolean(poses);
          if (!poses) continue;
          entry.model.material = materials.get(view.mode);
          if (graphics.stageInstances(poses, entry.transforms.array)) {
            entry.transforms.clearUpdateRanges();
            entry.transforms.addUpdateRange(0, poses.length * 6);
            entry.transforms.needsUpdate = true;
          }
          entry.geometry.instanceCount = poses.length;
        }
        instances = objects.length;
        renderer.render(scene, camera);
      },
      stats() {
        const { calls, triangles } = renderer.info.render;
        return { calls, triangles, instances };
      },
      dispose() {
        for (const { geometry } of models.values()) geometry.dispose();
        for (const material of materials.values()) material.dispose();
        renderer.dispose();
      },
    };
  }

  return { createRenderer, layouts };
}
