import { readFileSync, writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

// The exporter uses the browser FileReader API to read its own binary blob.
globalThis.FileReader = class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend();
  }
};

const product = new THREE.Group();
product.name = 'product';
for (const { id, shape, size, at, color } of JSON.parse(readFileSync('input.json')).parts) {
  const [r, h] = size;
  const geometry = shape === 'box' ? new THREE.BoxGeometry(...size)
    : shape === 'cylinder' ? new THREE.CylinderGeometry(r, r, h, 24)
    : new THREE.SphereGeometry(r, 24, 12);
  const material = new THREE.MeshStandardMaterial({ name: id, color, roughness: 0.36 });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = id;
  mesh.position.set(...at);
  product.add(mesh);
}

const scene = new THREE.Scene();
scene.add(product);
const times = [0, 0.5, 1, 1.5, 2];
const rotations = times.flatMap(t => [0, Math.sin(Math.PI * t / 2), 0, Math.cos(Math.PI * t / 2)]);
const track = new THREE.QuaternionKeyframeTrack('product.quaternion', times, rotations);
const turn = new THREE.AnimationClip('Film', 2, [track]);
for (const [file, animations] of [['model.glb', []], ['turn.glb', [turn]]]) {
  const bytes = await new GLTFExporter().parseAsync(scene, { binary: true, trs: true, animations });
  writeFileSync(file, Buffer.from(bytes));
}
