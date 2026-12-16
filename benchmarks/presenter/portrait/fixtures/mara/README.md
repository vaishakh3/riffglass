# Mara

[Reference portrait](mara.png) · [Manual landmarks and masks](landmarks.json)

Mara is a fictional, clothed 34-year-old adult created specifically for this
benchmark with OpenAI image generation on 16 December 2026. The generator
supplied one still. It provided no geometry, motion, reference video or
additional views. This example uses no picture of an actual speaker.

The request specified an 85 mm lens and a camera about 1.1 m away. These
were artistic directions. There is no calibrated lens, known metric depth
or ground-truth head behind this image. The pixel focal length in the
annotation initializes a bounded perspective fit. Coordinates are pixel centres
in the oriented 1122 × 1402 image. Subject right is image left.

Seven marked positions are reserved for comparison in the **geometry** solve.
The iris centres also set the unit of the error metric and mask size. Lip, lid
and nose outlines guide the later paint stage. Texture similarity to this
portrait is therefore an in-sample measurement. A single portrait cannot
validate the profile, relighting or identity under motion.

The prompt used for this fixture was

> Create one photorealistic photographic reference plate for a new original fictional adult digital actor called Mara, a woman aged 34, not based on a real person, public figure or character. One perfect high-detail real-world studio identification photograph, vertical 4:5, natural optical camera, near symmetrically facing dead straight into the lens, absolutely level with no roll yaw or tilt, head centered. Full top of her head, all hair including the low modest bun, both ears, neck and clothed shoulders visible. The face chin to hairline fills about 64 percent of the image height, eyes close to the image horizontal centerline. Soft warm medium-light olive beige skin, a warm brown iris with a hazel inner ring, dark brown naturally defined slightly asymmetrical brows, almond eyes with visible lid fold, subtle real pores and a very fine constellation of light cinnamon freckles across nose and upper cheeks, a tiny distinct beauty mark on her own right cheek (viewer left). High but gently rounded cheekbones, straight medium-width nose with softly rounded tip and both nostrils visible, well defined upper lip cupid’s bow, fuller rose lower lip, softly tapered round chin. Calm attentive neutral facial expression, lips touching in repose without smiling, no teeth. Realistic fine under-eye lines. No glasses, no ornaments, no facial hair. Espresso chestnut brown hair grows back from the forehead with natural loose wisps, brushed back and tied in a tidy bun behind the head, both ears uncovered, entire forehead hairline well defined and visible, no bangs. Fully clothed in a muted berry mauve high crew neck pullover, plain medium light warm gray studio backdrop, exact true colour, neutral white balance. Shot with an 85mm full-frame lens from eye height at ~1.1 metres. Both sides of face evenly and very softly illuminated by a huge diffused frontal softbox with gentle fill from either side at eye level. No rim light, no dramatic shadows, no intense reflections or hotspots. True human skin and native detail, no glamour lighting, no makeup or beauty smoothing, realistic photographic grain. Sharp focus throughout face, f8, no apparent lens distortion. No captions, reticle, text, borders, measurement marks, other people or other views. The portrait will be the reference for a manually annotated computer graphics head reconstruction.
