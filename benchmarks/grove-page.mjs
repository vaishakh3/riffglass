import * as THREE from 'three';

// The typed grove only has unit-scale yaw rotations. Read those same
// components from a standard Three.js instanceMatrix. Leave the projection,
// unlit paint, normal transform, depth and complete fragment shader alone.
export function matrixInputs(vertex) {
  const start = vertex.indexOf('layout(location=3) in vec3 origin;');
  const end = vertex.indexOf('layout(location=5) in float scale;', start);
  if (start === -1 || end === -1 || !vertex.includes('layout(location=6) in vec2 uv;') ||
      !vertex.includes('mat2 yaw =')) throw new Error('Unexpected WebGL stage shader.');
  return (vertex.slice(0, start) + 'layout(location=3) in mat4 instanceMatrix;' +
    vertex.slice(end + 'layout(location=5) in float scale;'.length))
    // A matrix takes four locations. These untextured pines need no UVs.
    .replace('layout(location=6) in vec2 uv;', 'const vec2 uv = vec2(0.0);')
    .replace('mat2 yaw =', `vec3 origin = instanceMatrix[3].xyz;
      vec2 rotation = vec2(instanceMatrix[0].x, instanceMatrix[2].x);
      const float scale = 1.0;
      mat2 yaw =`);
}

// Store transforms once, including for objects initially outside the camera.
// Give the renderer a tight conservative sphere per static chunk.
export function plant(scene, geometry, material, { props, side, three }) {
  const cells = three === 'single' ? side : 8;
  const groups = Map.groupBy(props, (_, i) => Math.floor(i / side / cells) * side + Math.floor(i % side / cells));
  const matrix = new THREE.Matrix4();
  for (const poses of groups.values()) {
    const trees = new THREE.InstancedMesh(geometry, material, poses.length);
    trees.matrixAutoUpdate = false;
    for (const [i, { yaw, position }] of poses.entries()) {
      trees.setMatrixAt(i, matrix.makeRotationY(yaw * Math.PI / 180).setPosition(...position));
    }
    trees.computeBoundingBox();
    trees.boundingSphere = trees.boundingBox.getBoundingSphere(new THREE.Sphere());
    scene.add(trees);
  }
}

export function staticGrove(renderer, gl, graphics, mesh, grove, first, shader, uniforms, setView) {
  const { domElement: canvas } = renderer;
  const camera = new THREE.PerspectiveCamera(first.view.size, canvas.width / canvas.height, 0.05, 50000);
  const scene = new THREE.Scene();
  const material = new THREE.RawShaderMaterial({
    vertexShader: matrixInputs(shader.get(gl.VERTEX_SHADER)),
    fragmentShader: shader.get(gl.FRAGMENT_SHADER),
    glslVersion: THREE.GLSL3, side: THREE.FrontSide, depthFunc: THREE.LessDepth, uniforms,
  });
  const geometry = new THREE.BufferGeometry();
  const { vertices, indices, stride } = graphics.drawBuffers(graphics.unlitMesh(mesh), false);
  const packed = new THREE.InterleavedBuffer(vertices, stride);
  for (const [index, name] of ['position', 'normal', 'tint'].entries()) {
    geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(packed, 3, index * 3));
  }
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  plant(scene, geometry, material, grove);
  return {
    canvas, gl,
    render({ view, background }) {
      camera.position.set(...view.eye);
      camera.lookAt(...view.target);
      setView(view, background);
      renderer.render(scene, camera);
    },
    stats() {
      const { calls, triangles } = renderer.info.render;
      return { calls, triangles, instances: grove.props.length };
    },
    dispose() {
      for (const trees of scene.children) trees.dispose();
      geometry.dispose();
      material.dispose();
      renderer.dispose();
    },
  };
}
