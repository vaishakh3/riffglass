// Shared by the evaluator and the offline player. An unlit game can
// leave all of the lighting and shot override logic out of its page.
export function createLighting({ asNumber, fault, makePanel, cameraKeys, colorPattern, validId }) {
  return function lighting(node, target, values, clock) {
    const [a, b, c, d, e, f, g, h, i] = values;
    switch (node.name) {
      case 'lit': {
        const length = Math.hypot(a.x, a.y, a.z);
        if (!(length > 1e-6) || !Number.isFinite(length)) fault('RG308', 'The sun needs a direction: a point away from the origin.', node.loc);
        if (!colorPattern.test(b) || !colorPattern.test(d)) fault('RG308', 'Sun and sky colors need six-digit hex colors.', node.loc);
        if (![c, e].every(strength => Number.isFinite(strength) && strength >= 0 && strength <= 16)) {
          fault('RG308', 'Sun and sky strengths must be between 0 and 16.', node.loc);
        }
        return { ...target, light: { toSun: [a.x / length, a.y / length, a.z / length], sun: b, sunStrength: c, sky: d, skyStrength: e } };
      }
      case 'withLights': {
        if (!Number.isFinite(b) || b < 0) fault('RG308', 'Light gain must be finite and nonnegative.', node.loc);
        if (!(c >= 0 && c <= 1)) fault('RG308', 'Shadow strength must be between 0 and 1.', node.loc);
        // Imported local lights append. A directional light replaces the sun,
        // preserving any existing sky, fog, grade and local lights.
        const light = target.light ? { ...target.light } : {
          toSun: [0, 1, 0], sun: '#ffffff', sunStrength: 0, sky: '#ffffff', skyStrength: 0,
        };
        if (a.toSun) {
          const sunStrength = a.sunStrength * b;
          if (sunStrength > 16) fault('RG308', 'The imported sun exceeds strength 16. Lower the gain on withLights().', node.loc);
          Object.assign(light, { toSun: a.toSun, sun: a.sun, sunStrength, shadows: c });
        }
        if (a.lamps) {
          const lamps = [...(light.lamps ?? [])];
          if (lamps.length + a.lamps.length > 8) fault('RG308', 'A scene holds at most 8 lamps and spots.', node.loc);
          for (const lamp of a.lamps) {
            const strength = lamp.strength * b;
            if (strength > 4096) fault('RG308', 'An imported lamp exceeds strength 4096. Lower the gain on withLights().', node.loc);
            if (c > 0 && lamp.angle > 75) fault('RG308', 'A spot that casts shadows needs an angle of 75deg or less.', node.loc);
            lamps.push({ ...lamp, strength, ...(c > 0 && { shadows: c }) });
          }
          if (lamps.filter(lamp => lamp.shadows && lamp.toward).length > 4 ||
              lamps.filter(lamp => lamp.shadows && !lamp.toward).length > 2) {
            fault('RG308', 'Up to four spots and two point lights in a scene can cast shadows.', node.loc);
          }
          light.lamps = lamps;
        }
        return { ...target, light };
      }
      case 'withShadowMaps': {
        if (![256, 512, 1024, 2048].includes(a) || ![1, 2, 3].includes(b)) {
          fault('RG308', 'Sun shadow maps need 256, 512, 1024 or 2048 cells and 1–3 levels.', node.loc);
        }
        const shadowMaps = { size: a, levels: b };
        if (node.target.type === 'Scene3D') {
          if (!target.light) fault('RG308', 'Use lit() before choosing sun shadow maps.', node.loc);
          return { ...target, light: { ...target.light, shadowMaps } };
        }
        const stage = target.kind === 'take' && target.take.format === 'riffglass.stage-take/1';
        if (target.kind !== 'scene3d' && !stage) fault('RG305', 'Sun shadow maps need a scene shot or a captured 3D game clip.', node.loc);
        return { ...target, shadowMaps };
      }
      case 'withShadowSphere':
      case 'withShadows':
      case 'withGround':
      case 'withSkyImage':
      case 'underwater':
      case 'withFog':
      case 'withHaze':
      case 'withMist':
      case 'withLamp':
      case 'withSpot':
      case 'withPanel':
      case 'withPanelTrack':
      case 'withBloom':
      case 'graded': {
        const clip = node.target.type === 'Clip';
        if (clip && target.kind !== 'scene3d' && !(target.kind === 'take' && target.take.format === 'riffglass.stage-take/1')) {
          fault('RG305', 'Shot lighting needs a scene shot or a captured 3D game clip.', node.loc);
        }
        if (clip ? target.scene && !target.scene.light : !target.light) {
          fault('RG308', `${node.name}() needs a lit scene: call lit() first.`, node.loc);
        }
        const light = clip ? target.lighting ?? {} : target.light;
        const change = patch => {
          if (!clip) return { ...target, light: { ...light, ...patch } };
          return { ...target, lighting: { ...light, ...patch }, lightingLoc: node.loc };
        };
        if (node.name === 'withShadowSphere') {
          const radius = typeof b === 'number' ? b : asNumber(b);
          if (!validId(a)) fault('RG308', 'A shadow sphere needs an object ID.', node.loc);
          const scene = clip ? target.scene : target;
          if (scene && !scene.nodes.some(n => n.id === a && n.mesh)) {
            fault('RG308', `There is no mesh object named ${a} in this scene.`, node.loc);
          }
          if (!(radius >= 0.001 && radius <= 1000)) fault('RG308', 'Shadow sphere radius must be between 0.001m and 1000m.', node.loc);
          if (!(c >= 0 && c <= 1)) fault('RG308', 'Shadow sphere strength must be between 0 and 1.', node.loc);
          const spheres = (light.spheres ?? []).filter(s => s.subject !== a);
          if (spheres.length >= 8) fault('RG308', 'A scene holds at most eight shadow spheres.', node.loc);
          spheres.push({ subject: a, radius, strength: c });
          return change({ spheres });
        }
        if (node.name === 'withBloom') {
          if (!(a >= 0 && a <= 4)) fault('RG308', 'Bloom strength must be between 0 and 4.', node.loc);
          if (!(b >= 0 && b <= 64)) fault('RG308', 'Bloom threshold must be between 0 and 64.', node.loc);
          return change({ bloom: { strength: a, threshold: b } });
        }
        if (node.name === 'withPanel' || node.name === 'withPanelTrack') {
          const panels = light.panels ?? [];
          if (panels.length >= 4) fault('RG308', 'A scene holds at most four rectangular lights.', node.loc);
          const track = node.name === 'withPanelTrack';
          const space = track ? b : h;
          if (clip && !['world', 'camera', 'target'].includes(space)) fault('RG308', 'Choose panel space "world", "camera" or "target".', node.loc);
          if (track) cameraKeys(a, node.loc, 'panel');
          const panel = track ? { keys: a, origin: clock.origin, speed: clock.speed } : makePanel(a, b, c, d, e, f, g, node.loc);
          if (clip && space !== 'world') panel.space = space;
          return change({ panels: [...panels, panel] });
        }
        if (node.name === 'withLamp' || node.name === 'withSpot') {
          const spot = node.name === 'withSpot';
          const [color, strength, reachValue, angleValue, soft, shadows] = spot ? [c, d, e, f, g, h] : [b, c, d, 0, 0, e];
          const number = value => typeof value === 'number' ? value : asNumber(value);
          const reach = number(reachValue);
          const lamps = light.lamps ?? [];
          if (lamps.length >= 8) fault('RG308', 'A scene holds at most 8 lamps and spots.', node.loc);
          if (!colorPattern.test(color)) fault('RG308', 'A lamp needs a six-digit hex color.', node.loc);
          if (!(strength >= 0 && strength <= 4096)) fault('RG308', 'Lamp strength must be between 0 and 4096.', node.loc);
          if (!(reach > 0 && reach <= 50_000)) fault('RG308', 'Lamp reach must be above 0m and at most 50000m.', node.loc);
          const lamp = { at: [a.x, a.y, a.z], color, strength, reach };
          if (clip) {
            const space = spot ? i : f;
            if (!['world', 'camera', 'target'].includes(space)) fault('RG308', 'Choose lamp space "world", "camera" or "target".', node.loc);
            if (space !== 'world') lamp.space = space;
          }
          if (spot) {
            const aim = [b.x - a.x, b.y - a.y, b.z - a.z];
            const length = Math.hypot(...aim);
            const angle = number(angleValue);
            if (!(length > 1e-6)) fault('RG308', 'A spot needs a point to aim at away from its own position.', node.loc);
            if (!(angle > 0 && angle < 90)) fault('RG308', 'A spot angle must be above 0deg and below 90deg.', node.loc);
            if (!(soft >= 0 && soft <= 1)) fault('RG308', 'Spot softness must be between 0 and 1.', node.loc);
            Object.assign(lamp, { toward: aim.map(value => value / length), angle, soft });
            if (!(shadows >= 0 && shadows <= 1)) fault('RG308', 'Spot shadow strength must be between 0 and 1.', node.loc);
            if (shadows > 0) {
              if (angle > 75) fault('RG308', 'A spot that casts shadows needs an angle of 75deg or less.', node.loc);
              if (lamps.filter(other => other.shadows && other.toward).length === 4) fault('RG308', 'Up to four spots in a scene can cast shadows.', node.loc);
              lamp.shadows = shadows;
            }
          } else {
            if (!(shadows >= 0 && shadows <= 1)) fault('RG308', 'Lamp shadow strength must be between 0 and 1.', node.loc);
            if (shadows > 0) {
              if (lamps.filter(other => other.shadows && !other.toward).length === 2) fault('RG308', 'Up to two lamps in a scene can cast shadows.', node.loc);
              lamp.shadows = shadows;
            }
          }
          return change({ lamps: [...lamps, lamp] });
        }
        if (node.name === 'withShadows') {
          if (!(a >= 0 && a <= 1)) fault('RG308', 'Shadow strength must be between 0 and 1.', node.loc);
          return change({ shadows: a });
        }
        if (node.name === 'withSkyImage') {
          if (!(b > 0 && b <= 16)) fault('RG308', 'A sky image needs a strength above 0 and up to 16.', node.loc);
          if (a.width < 4 || a.height < 4) fault('RG308', 'A sky image needs at least 4 pixels each way.', node.loc);
          if (a.rgbe !== undefined && b > 4) fault('RG308', 'A sky file needs a strength above 0 and up to 4.', node.loc);
          if (!(d >= 0 && d <= 1)) fault('RG308', 'A shown sky image is blurred by 0 to 1.', node.loc);
          if (d > 0 && !c) fault('RG308', 'Only a shown sky image can be blurred.', node.loc);
          if (!(e >= 0 && e <= (a.rgbe !== undefined ? 4 : 16))) fault('RG308', 'A sky image is shown at a strength up to its limit as a light, or at 0 for the strength it lights with.', node.loc);
          if (e > 0 && !c) fault('RG308', 'Only a shown sky image has a strength it is shown at.', node.loc);
          return change({ image: { texture: a, strength: b, ...(c && { shown: true }), ...(d > 0 && { blur: d }), ...(e > 0 && e !== b && { shownAt: e }) } });
        }
        if (node.name === 'withGround') {
          if (!colorPattern.test(a)) fault('RG308', 'The ground needs a six-digit hex color.', node.loc);
          return change({ ground: a });
        }
        if (node.name === 'underwater') {
          const [surface, visibility, scale] = [a, b, f].map(value => typeof value === 'number' ? value : asNumber(value));
          if (!(Math.abs(surface) <= 50_000)) fault('RG308', 'Water surface height must be between -50000m and 50000m.', node.loc);
          if (!(visibility >= 0.01 && visibility <= 50_000)) fault('RG308', 'Water visibility must be between 0.01m and 50000m.', node.loc);
          if (!colorPattern.test(c)) fault('RG308', 'Water scatter needs a six-digit hex color.', node.loc);
          if (!(d >= 0 && d <= 4 && e >= 0 && e <= 4)) fault('RG308', 'Caustic and shaft strengths must be between 0 and 4.', node.loc);
          if (!(scale >= 0.1 && scale <= 10_000)) fault('RG308', 'Water light scale must be between 0.1m and 10000m.', node.loc);
          if (!(Math.abs(g) <= 16)) fault('RG308', 'Water speed must be between -16 and 16.', node.loc);
          const water = { surface, visibility, scatter: c, caustics: d, shafts: e, scale, speed: g };
          return change({ water });
        }
        if (node.name === 'withMist') {
          const [distance, level, fade] = [a, e, f].map(value => typeof value === 'number' ? value : asNumber(value));
          if (!(distance >= 0.01 && distance <= 50_000)) fault('RG308', 'Mist distance must be between 0.01m and 50000m.', node.loc);
          if (!colorPattern.test(b)) fault('RG308', 'Mist tint needs a six-digit hex color.', node.loc);
          if (!(c >= -0.9 && c <= 0.9)) fault('RG308', 'Mist anisotropy must be between -0.9 and 0.9.', node.loc);
          if (!Number.isInteger(d) || d < 1 || d > 64) fault('RG308', 'Mist needs 1–64 lighting steps.', node.loc);
          if (!(Math.abs(level) <= 50_000)) fault('RG308', 'Mist level must be between -50000m and 50000m.', node.loc);
          if (fade !== 0 && !(fade >= 0.01 && fade <= 50_000)) fault('RG308', 'Mist fade must be 0m or between 0.01m and 50000m.', node.loc);
          return change({ mist: { distance, tint: b, anisotropy: c, steps: d, level, fade } });
        }
        if (node.name === 'withHaze') {
          if (!colorPattern.test(a)) fault('RG308', 'Haze needs a six-digit hex color.', node.loc);
          if (!(b > 0 && b <= 10)) fault('RG308', 'Haze density must be above 0 and at most 10 a meter.', node.loc);
          if (!['linear', 'srgb', 'display'].includes(c)) fault('RG308', 'Haze space must be "linear", "srgb" or "display".', node.loc);
          return change({ fog: { color: a, density: b, ...(c !== 'linear' && { space: c }) } });
        }
        if (node.name === 'withFog') {
          const [start, end] = [b, c].map(value => typeof value === 'number' ? value : asNumber(value));
          if (!colorPattern.test(a)) fault('RG308', 'Fog needs a six-digit hex color.', node.loc);
          if (!(start >= 0 && end > start && end <= 50_000)) fault('RG308', 'Fog needs 0m <= start < end <= 50000m.', node.loc);
          if (!['linear', 'srgb', 'display'].includes(d)) fault('RG308', 'Fog space must be "linear", "srgb" or "display".', node.loc);
          if (!['linear', 'smooth'].includes(e)) fault('RG308', 'Fog falloff must be "linear" or "smooth".', node.loc);
          return change({ fog: { color: a, start, end,
            ...(d !== 'linear' && { space: d }), ...(e === 'smooth' && { falloff: e }) } });
        }
        if (!(a > 0 && a <= 64)) fault('RG308', 'Exposure must be above 0 and at most 64.', node.loc);
        if (!['none', 'aces', 'neutral'].includes(b)) fault('RG308', 'Tone must be "none", "aces" or "neutral".', node.loc);
        return change({ exposure: a, tone: b });
      }
    }
  };
}
