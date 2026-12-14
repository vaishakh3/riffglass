// Standard Three.js GLTFLoader, SkeletonUtils.clone and AnimationMixer.
// The optional batched control keeps the same animation path and BRDF.
// Only the mechanism for feeding transforms to the vertex shader changes.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';

function textureMaterial(source, data, bones, count) {
  const atlas = new THREE.DataTexture(data, bones * 4, count, THREE.RGBAFormat, THREE.FloatType);
  atlas.needsUpdate = true;
  const material = source.clone();
  material.defines = { ...material.defines, USE_SKINNING: 1 };
  material.onBeforeCompile = shader => {
    shader.uniforms.poses = { value: atlas };
    // The fixture uses identity bindMatrix. Each row has four texels
    // per joint, with a different row for every instance.
    shader.vertexShader = shader.vertexShader.replace('#include <skinning_pars_vertex>', `
      uniform highp sampler2D poses;
      const mat4 bindMatrix = mat4(1.0);
      const mat4 bindMatrixInverse = mat4(1.0);
      mat4 getBoneMatrix(float index) {
        ivec2 p = ivec2(int(index) * 4, gl_InstanceID);
        return mat4(texelFetch(poses, p, 0), texelFetch(poses, p + ivec2(1, 0), 0),
          texelFetch(poses, p + ivec2(2, 0), 0), texelFetch(poses, p + ivec2(3, 0), 0));
      }`);
  };
  return { material, upload() { atlas.needsUpdate = true; } };
}

function storageMaterial(source, data, bones, count, tsl) {
  const { Fn, attribute, instanceIndex, normalLocal, positionLocal, storage, vec4 } = tsl;
  const atlas = new THREE.StorageBufferAttribute(data, 16).setUsage(THREE.DynamicDrawUsage);
  const transforms = storage(atlas, 'mat4', bones * count).toReadOnly();
  const apply = Fn(() => {
    const joint = attribute('skinIndex', 'uvec4').add(instanceIndex.mul(bones));
    const share = attribute('skinWeight', 'vec4');
    const blend = transforms.element(joint.x).mul(share.x)
      .add(transforms.element(joint.y).mul(share.y))
      .add(transforms.element(joint.z).mul(share.z))
      .add(transforms.element(joint.w).mul(share.w)).toVar();
    positionLocal.assign(blend.mul(vec4(positionLocal, 1)).xyz);
    normalLocal.assign(blend.mul(vec4(normalLocal, 0)).xyz.normalize());
  }, 'void');
  // Apply the pose before NodeMaterial's standard instance transform.
  class ShoalMaterial extends THREE.MeshStandardNodeMaterial {
    setupPosition(builder) {
      apply();
      return super.setupPosition(builder);
    }
  }
  const { color, map, metalness, roughness, side } = source;
  const material = new ShoalMaterial({ color, map, metalness, roughness, side });
  // Keep the live binding on the material so Three's NodeMaterialObserver
  // updates the storage attribute when the instance matrices stay still.
  material.jointsNode = transforms;
  return { material, upload() { atlas.needsUpdate = true; } };
}

// A weights-only animation needs no scene traversal or skeleton. Use
// GLTFLoader's cubic interpolant directly for each playback phase and
// the standard Three.js instanced morph texture for one batched draw.
function flock(gltf, { instances, instanced }, world) {
  const source = gltf.scene.getObjectByProperty('isMesh', true);
  const clip = THREE.AnimationClip.findByName(gltf.animations, 'flight');
  if (clip.duration !== 0.25 || clip.tracks.length !== 1 || source.morphTargetInfluences.length !== 4) {
    throw new Error('Expected one four-target weight channel lasting a quarter second.');
  }
  const track = clip.tracks[0];
  const batch = instanced && new THREE.InstancedMesh(source.geometry, source.material, instances.length);
  if (batch) {
    batch.frustumCulled = false;
    world.add(batch);
  }
  const players = instances.map(({ position, yaw, scale, phase }, i) => {
    const actor = source.clone();
    const pose = new THREE.Matrix4().makeRotationY(yaw * Math.PI / 180)
      .scale(new THREE.Vector3().setScalar(scale)).setPosition(...position);
    if (batch) batch.setMatrixAt(i, pose);
    else {
      actor.frustumCulled = false;
      actor.matrixAutoUpdate = false;
      actor.matrix.copy(pose);
      world.add(actor);
    }
    const sampler = track.createInterpolant(new Float32Array(4));
    return { actor, pose, phase, sampler };
  });
  return {
    players,
    triangles: players.length * source.geometry.index.count / 3,
    pose(seconds) {
      for (let i = 0; i < players.length; i++) {
        const { actor, phase, sampler } = players[i];
        actor.morphTargetInfluences = sampler.evaluate((seconds + phase) % clip.duration);
        if (batch) batch.setMorphAt(i, actor);
      }
      if (batch) batch.morphTexture.needsUpdate = true;
    },
  };
}

function crowd(gltf, layout, world, tsl) {
  const { gpu, instances, instanced } = layout;
  const clip = THREE.AnimationClip.findByName(gltf.animations, 'cruise');
  const players = instances.map(({ position, yaw, scale, phase }) => {
    const root = clone(gltf.scene);
    const actor = root.getObjectByProperty('isSkinnedMesh', true);
    if (!actor.bindMatrix.equals(new THREE.Matrix4())) throw new Error('Expected identity bind matrix.');
    actor.frustumCulled = false; // Every actor must be visible in both renderers.
    const mixer = new THREE.AnimationMixer(root);
    mixer.clipAction(clip).play();
    const pose = new THREE.Matrix4().makeRotationY(yaw * Math.PI / 180)
      .scale(new THREE.Vector3().setScalar(scale)).setPosition(...position);
    if (!instanced) {
      root.matrixAutoUpdate = false;
      root.matrix.copy(pose);
      world.add(root);
    }
    return { root, mixer, phase, actor, pose };
  });
  const first = players[0].actor;
  const bones = first.skeleton.bones.length;
  let batch;
  if (instanced) {
    const count = players.length, skeletonSize = bones * 16;
    const data = new Float32Array(skeletonSize * count);
    batch = (gpu ? storageMaterial : textureMaterial)(first.material, data, bones, count, tsl);
    const mesh = new THREE.InstancedMesh(first.geometry, batch.material, count);
    mesh.frustumCulled = false;
    for (const [i, { actor, pose }] of players.entries()) {
      mesh.setMatrixAt(i, pose);
      actor.skeleton.boneMatrices = data.subarray(i * skeletonSize, (i + 1) * skeletonSize);
    }
    world.add(mesh);
  }
  return {
    players,
    triangles: players.length * first.geometry.index.count / 3,
    pose(seconds) {
      for (const { root, mixer, phase, actor } of players) {
        mixer.setTime(seconds + phase);
        if (batch) {
          root.updateMatrixWorld();
          actor.skeleton.update();
        }
      }
      batch?.upload();
    },
  };
}

export async function threePlayer(canvas, options, bytes, layout) {
  const { width, height, view, light, background, gpu } = layout;
  const gl = gpu ? undefined : canvas.getContext('webgl2', options);
  const renderer = gpu ? new THREE.WebGPURenderer({ canvas, alpha: false, antialias: true, powerPreference: 'high-performance' })
    : new THREE.WebGLRenderer({ context: gl, canvas, ...options });
  let ready, profile;
  if (gpu) {
    await renderer.init();
    if (!renderer.backend.isWebGPUBackend) throw new Error('Three.js could not initialize WebGPU.');
    renderer.info.autoReset = false;
    const { device } = renderer.backend, info = device.adapterInfo;
    profile = { backend: 'webgpu', get canvas() { return canvas.getContext('webgpu').getConfiguration().format; }, samples: renderer.samples,
      device: [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' / ') || 'WebGPU adapter' };
    ready = () => device.queue.onSubmittedWorkDone();
  }
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.setClearColor(background);
  const world = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(view.size, width / height, 0.05, 50000);
  camera.position.set(...view.eye);
  camera.lookAt(...view.target);
  const sun = new THREE.DirectionalLight(light.sun, Math.PI * light.sunStrength);
  sun.position.set(...light.toSun);
  world.add(sun, new THREE.HemisphereLight(light.sky, light.ground, Math.PI * light.skyStrength));
  // Engine imports, including both shader languages, precede model timing.
  const tsl = gpu && layout.instanced ? await import('three/tsl') : undefined;
  const begin = performance.now();
  const gltf = await new GLTFLoader().parseAsync(bytes, '');
  const decoded = performance.now();
  const group = layout.morph ? flock(gltf, layout, world) : crowd(gltf, layout, world, tsl);
  const end = performance.now();
  return {
    canvas, gl, ready, profile, revision: THREE.REVISION, setup: { modelMs: decoded - begin, copiesMs: end - decoded },
    draw(tick) {
      group.pose(tick / 60);
      if (gpu) renderer.info.reset();
      renderer.render(world, camera);
    },
    checkVertices(sample, expected, step) {
      const reference = new THREE.Vector3();
      let worst = 0, corners = 0;
      for (let i = 0; i < group.players.length; i += step) {
        const { actor, pose } = group.players[i];
        const { positions, indices } = expected(sample.objects[i].mesh);
        const order = actor.geometry.index;
        if (order.count !== indices.length) throw new Error('Mismatched geometry.');
        for (let j = 0; j < order.count; j++) {
          actor.getVertexPosition(order.getX(j), reference);
          // Both controls use the actor-local geometry. The standard
          // player also transforms its bones into world space.
          const point = new THREE.Vector3().fromArray(positions, indices[j] * 3).applyMatrix4(pose);
          reference.applyMatrix4(layout.instanced ? pose : actor.matrixWorld);
          worst = Math.max(worst, point.distanceTo(reference));
          corners++;
        }
      }
      return { worst, corners };
    },
    stats() {
      const { render } = renderer.info;
      const extra = render.triangles - group.triangles;
      if (extra < 0 || extra > +gpu) throw new Error('Unexpected triangle count ' + render.triangles);
      return { draws: gpu ? render.drawCalls : render.calls, triangles: group.triangles, extra };
    },
  };
}
