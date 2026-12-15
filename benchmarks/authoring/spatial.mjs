// The frozen v1 prompt, grammar, fallback and model adapters remain intact.
// Both arms see names and dependency order, which can imply a direction.
// The no-model reference may also attempt one bounded plan repaint.
import { grounded } from './grounded.mjs';
import { repaintModel } from '../../src/repaint.mjs';

function reference(ctx) {
  if (!ctx.parent) return grounded.reference(ctx);
  try {
    const { plan, id, before, after } = repaintModel(ctx.parent.plan, ctx.brief);
    return { plan, metadata: { operation: 'color', id, before, after } };
  } catch (error) {
    if (error.code !== 'RG448') throw error;
    return { plan: null, metadata: { reason: error.message } };
  }
}

export const spatial = {
  ...grounded,
  id: 'riffglass-fixed-inventory/2',
  files: [...grounded.files, 'benchmarks/authoring/spatial.mjs', 'src/repaint.mjs'],
  metadata: { ...grounded.metadata, inventory: 'dependency order, opposite faces split',
    reference: 'public description to plan, single control repaint on accepted parents' },
  reference,
};
