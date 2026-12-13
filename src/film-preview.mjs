// Quality is a view of one sampled frame, never a change to the timeline.
// In particular, sampling, masks, typography and the pose of glass, water and
// tilted instances stay on the same authored frame even in a nested insert.
export function previewScene(scene, quality = 'authored') {
  if (quality === 'authored') return scene;
  if (scene.kind === 'layered') return {
    ...scene, base: previewScene(scene.base, quality),
    layers: scene.layers.map(layer => ({ ...layer, scene: previewScene(layer.scene, quality) })),
  };
  const { view, tracing } = scene;
  if (scene.kind !== 'scene3d' || !tracing && !view.lens) return scene;
  if (quality === 'draft') {
    if (tracing) return { ...scene, tracing: { ...tracing,
      samples: Math.min(tracing.samples, 4), bounces: Math.min(tracing.bounces, 1), denoise: true,
      ...(tracing.photons && { photons: Math.min(tracing.photons, 8192) }),
    } };
    return { ...scene, view: { ...view, lens: { ...view.lens, samples: 4 } } };
  }
  if (quality !== 'layout') throw new RangeError('Unknown preview quality.');
  const layout = { ...scene, view: { ...view } };
  delete layout.view.lens;
  if (!tracing) return layout;
  delete layout.tracing;
  // Raster lighting cannot see an emissive panel as a light. Supply a
  // work light for interiors lit entirely by traced surfaces.
  const light = scene.light;
  const dark = !light.sunStrength && !light.skyStrength && !light.lamps?.some(lamp => lamp.strength) && !light.image;
  layout.light = { ...light, shadows: 0,
    ...(light.lamps && { lamps: light.lamps.map(lamp => ({ ...lamp, shadows: 0 })) }),
    ...(dark && { sky: '#f4f7ff', skyStrength: 0.65, sun: '#fff8e7', sunStrength: 1 }),
  };
  return layout;
}
