import { skinPoint } from './skeleton.mjs';
import { poseIndex } from './ray-index.mjs';

// Discard texture and part references on a refit unless the caller also
// requests sampled part identities.
export function positionRays(faces, details = false) {
  return poseIndex(faces, skinPoint, details);
}
