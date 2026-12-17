// A lit scene drawn by Riffglass's stage renderer and by Three.js's own lights, materials and shadow map.
// Unlike the other profiles the two do not share shaders: each engine uses its own pipeline for the same scene.
import * as THREE from 'three';
import { createStageRenderer } from '/src/stage-gl.mjs';

export function litFixture(graphics, canvas, meshes, samples, light) {
  const layouts = samples.map(({ view, background, objects }) => ({
    view, background, light, objects: objects.map(object => ({ ...object, mesh: meshes[object.mesh] })),
  }));
  const capacities = new Map();
  for (const { objects } of layouts) {
    for (const [mesh, poses] of Map.groupBy(objects, object => object.mesh)) {
      capacities.set(mesh, Math.max(capacities.get(mesh) ?? 0, poses.length));
    }
  }
  // Three.js gets one shadow map, fitted like Riffglass's finer map where the scene has one and its whole frame otherwise.
  const whole = graphics.shadowFrame(layouts[0]);
  const frame = { ...whole, ...whole.focus };

  function createRenderer(name, options) {
    const surface = canvas();
    if (name === 'riffglass') return createStageRenderer(surface, graphics, { ...options, exclusiveContext: true });
    const gl = surface.getContext('webgl2', { alpha: false, antialias: true, ...options });
    if (!gl) throw new Error('The Three.js lit benchmark needs WebGL2.');
    const renderer = new THREE.WebGLRenderer({ context: gl, canvas: surface, antialias: true, ...options });
    renderer.setPixelRatio(1);
    renderer.setSize(surface.width, surface.height, false);
    renderer.toneMapping = { aces: THREE.ACESFilmicToneMapping, neutral: THREE.NeutralToneMapping }[light.tone] ?? THREE.NoToneMapping;
    renderer.toneMappingExposure = light.exposure ?? 1;
    const scene = new THREE.Scene();
    const sun = new THREE.DirectionalLight(light.sun, Math.PI * light.sunStrength);
    sun.position.set(...frame.center.map((value, axis) => value + light.toSun[axis] * frame.deep * 2));
    sun.target.position.set(...frame.center);
    // Riffglass lights every surface, metal included, from an even sky. In Three.js r187 that is an environment of one
    // color, which lights both material kinds; an AmbientLight would leave metal black.
    const sky = new THREE.Scene();
    sky.background = new THREE.Color(light.sky).multiplyScalar(light.skyStrength);
    const prefilter = new THREE.PMREMGenerator(renderer);
    const environment = prefilter.fromScene(sky);
    prefilter.dispose();
    scene.environment = environment.texture;
    scene.add(sun, sun.target);
    for (const lamp of light.lamps ?? []) {
      const lit = new THREE.PointLight(lamp.color, Math.PI * lamp.strength, lamp.reach, 2);
      lit.position.set(...lamp.at);
      scene.add(lit);
    }
    if (light.shadows) {
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      sun.castShadow = true;
      sun.shadow.mapSize.set(frame.size, frame.size);
      Object.assign(sun.shadow.camera, { left: -frame.radius, right: frame.radius, top: frame.radius, bottom: -frame.radius, near: frame.deep, far: frame.deep * 3 });
      sun.shadow.normalBias = 0.02;
    }
    const models = new Map();
    const owned = [];
    for (const [mesh, capacity] of capacities) {
      const parts = mesh.map(part => {
        const positions = [];
        const normals = [];
        for (const face of graphics.faces(part)) {
          for (let index = 1; index < face.points.length - 1; index++) {
            for (const corner of [0, index, index + 1]) {
              positions.push(...face.points[corner]);
              normals.push(...(face.normals?.[corner] ?? face.normal));
            }
          }
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
        const material = !part.material
          ? new THREE.MeshLambertMaterial({ color: part.color })
          : new THREE.MeshStandardMaterial({ color: part.color, metalness: part.material?.metallic ?? 0,
          roughness: part.material?.roughness ?? 1, emissive: part.material?.emissive ?? '#000000' });
        const model = new THREE.InstancedMesh(geometry, material, capacity);
        model.instanceMatrix.setUsage(THREE.StreamDrawUsage);
        model.castShadow = model.receiveShadow = Boolean(light.shadows);
        model.frustumCulled = false;
        scene.add(model);
        owned.push(geometry, material);
        return model;
      });
      models.set(mesh, parts);
    }
    const camera = new THREE.PerspectiveCamera(40, surface.width / surface.height, 0.05, 1000);
    const matrix = new THREE.Matrix4();
    const turn = new THREE.Quaternion();
    const axis = new THREE.Vector3(0, 1, 0);
    const place = new THREE.Vector3();
    const size = new THREE.Vector3();
    let instances = 0;
    return {
      canvas: surface, gl,
      render({ view, background, objects }) {
        camera.fov = view.size;
        camera.position.set(...view.eye);
        camera.lookAt(...view.target);
        camera.updateProjectionMatrix();
        renderer.setClearColor(background);
        const groups = Map.groupBy(objects, object => object.mesh);
        for (const [mesh, parts] of models) {
          const poses = groups.get(mesh) ?? [];
          for (const [index, pose] of poses.entries()) {
            matrix.compose(place.set(...pose.position), turn.setFromAxisAngle(axis, pose.yaw * Math.PI / 180), size.setScalar(pose.scale));
            for (const part of parts) part.setMatrixAt(index, matrix);
          }
          for (const part of parts) {
            part.count = poses.length;
            part.instanceMatrix.needsUpdate = true;
          }
        }
        instances = objects.length;
        renderer.render(scene, camera);
      },
      stats() {
        // Three.js counts shadow-pass draws too; Riffglass's stats are reported as it counts them.
        const { calls, triangles } = renderer.info.render;
        return { calls, triangles, instances };
      },
      dispose() {
        for (const item of owned) item.dispose();
        sun.shadow.dispose?.();
        environment.dispose();
        renderer.dispose();
      },
    };
  }

  return { createRenderer, layouts };
}
