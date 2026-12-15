// Keep v1's entire pose, export and edit contract. Add a diagnostic only.
// Hit counts reflect the five actual sampled poses. Sparse geometric rays
// cannot establish visual appeal, material opacity or legibility in the MP4.
import { signatures as frozen } from '../holdout/evidence.mjs';
import { briefs } from '../judge.mjs';
import { graphics } from '../../../src/artifacts.mjs';
import { core } from '../../../src/project.mjs';
import { inspectCamera } from '../../../src/framing.mjs';
import { positionRays } from '../../../src/ray-poses.mjs';
export { revisionErrors, verifyPaint } from '../holdout/evidence.mjs';

export function signatures(mesh, prepared, errors) {
  const result = frozen(mesh, prepared, errors);
  if (errors.length) return result;
  const { fps, last, width, height, timeline } = prepared;
  const rays = positionRays(graphics.faces, true), grid = [65, 37];
  const samples = briefs.trials.shots.map(fraction => {
    const frame = Math.floor(last * fraction);
    const scene = timeline.sample(core.frameTime(frame, fps));
    const slots = new Map(scene.objects[0].mesh.map((part, index) => [part, index]));
    const hits = mesh.map(() => 0);
    inspectCamera(scene, undefined, 0, grid, width, height, rays, undefined, hit => {
      const part = slots.get(hit.instance.mesh.parts?.[hit.triangle]);
      if (part !== undefined) hits[part]++;
    });
    return { frame, hits };
  });
  const missed = mesh.map((_, index) => index).filter(i => !samples.some(s => s.hits[i]));
  return { ...result, visibility: { grid, samples, missed } };
}
