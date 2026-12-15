import * as THREE from 'three';

export function build({
    a = 0.09, b = "#36cfa2", c = 0.14, d = 0.32, e = "#fff1cb",
    f = 0.09, g = 0.14, h = "#36cfa2", i = 0.09, j = "#fff1cb",
    k = 0.32, l = 0.14, m = "#fff1cb"
} = {}) {
  const product = new THREE.Group();
  product.name = 'product';

  function add(id, geometry, color, x, y, z) {
    const material = new THREE.MeshStandardMaterial({ name: id, color, roughness: 0.36 });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = id;
    mesh.position.set(x, y, z);
    product.add(mesh);
  }

  add('chassis', new THREE.BoxGeometry(1.20, 0.20, 0.72), '#253957', 0, 0.10, 0);
  add('pad_left', new THREE.BoxGeometry(k, 0.05, 0.14), b, -0.30, 0.225, -0.20);
  add('pad_right', new THREE.BoxGeometry(d, 0.05, 0.14), h, 0.30, 0.225, -0.20);
  add('dial_left', new THREE.CylinderGeometry(f, f, 0.12, 24), j, -0.35, 0.26, l);
  add('dial_mid', new THREE.CylinderGeometry(i, i, 0.12, 24), e, 0, 0.26, c);
  add('dial_right', new THREE.CylinderGeometry(a, a, 0.12, 24), m, 0.35, 0.26, g);
  return product;
}

// Export
import { readFileSync, writeFileSync } from 'node:fs';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

globalThis.FileReader = class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend();
  }
};

const scene = new THREE.Scene();
const edits = process.argv.includes('--literal') ? JSON.parse(readFileSync('override.json')) : {};
scene.add(build(edits));
const times = Array.from({ length: 49 }, (_, frame) => frame / 24);
const quaternions = times.flatMap(t => [0, Math.sin(Math.PI * t / 2), 0, Math.cos(Math.PI * t / 2)]);
const track = new THREE.QuaternionKeyframeTrack('product.quaternion', times, quaternions);
const clip = new THREE.AnimationClip('Film', 2, [track]);
for (const [file, animations] of [['model.glb', []], ['turn.glb', [clip]]]) {
  const glb = await new GLTFExporter().parseAsync(scene, { binary: true, trs: true, animations });
  writeFileSync(file, Buffer.from(glb));
}
