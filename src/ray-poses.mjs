import { skinPoint } from './skeleton.mjs';
import { poseIndex } from './ray-index.mjs';

// Framing only needs the distance to a hit. Discard texture and part
// references on a refit, keeping the small position-only hierarchy.
export function positionRays(faces) {
  return poseIndex(faces, skinPoint);
}
