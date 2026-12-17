# Which parts of a speaking portrait can we reuse?

**Use the existing mesh for editable performances.** Fit once, preserve the
[template and its attachments](source/README.md), and store speech, acting
and camera movement separately. A learned estimator could supply additional
observations during fitting. Playback should still work without it.

## Evidence from Riffglass

The [published study](../../docs/benchmarks/portrait/README.md) used three
generated fictional adults. The [CPU fitter](PORTRAIT.md) used 22 hand-traced
points per portrait. On seven reserved points, mean error relative to pupil
spacing fell from 4.28% to 2.56% for Mara, 6.20% to 2.92% for Nari and 3.34% to
2.41% for Simone. Only 29–36% of the mapped skin texels came directly from
the portrait. All three actors influenced development. The ±15° views are
renders. Depth and reflectance remain uncertain.

The [paired Mara films](PAIR.md) use Flite speech and the software renderer at
432 × 768, 24 fps. The six model hashes matched across scripts. All six M/B/P
contacts in the first line survived. In the [recorded Linux run](../../docs/benchmarks/portrait/measurements.json),
the fit, maps and review took 25.86 seconds. The two five-second films each
took over 23 minutes to render while running concurrently.
The 720 × 1280 stills use Cycles and a learned denoiser. Compare frame 21 in [software](../../docs/benchmarks/portrait/mara-a21-native.png)
and [Cycles](../../docs/benchmarks/portrait/mara-a21.png). The pronounced
lower lids and lighter neck persist in [the turn](../../docs/benchmarks/portrait/mara-right15.png).

## What the external evidence changes

Source review, 17 December 2026. We ran no external reconstruction, learned
speech inference or neural video generator in this comparison.

| Candidate | Decision and constraints |
| --- | --- |
| [eos][eos] and [MPFB][mpfb] | Reconsider contour correspondences as pose changes. Keep the CC0 MakeHuman data. [eos code is Apache-2.0][eos-terms] and its bundled Surrey model is noncommercial. MPFB separates GPLv3+ code and CC0 bundled assets. |
| [MeshLAM](https://arxiv.org/abs/2604.22865v1) | Test progressive shape refinement and visible texture reprojection. The [project link][meshlink] leads to [LAM’s report announcement][news]. We could not verify a runnable MeshLAM checkpoint there. |
| [RealDenseFace][dense] | A newer candidate for one-time fitting. Test its dense correspondences and relative depth, weighting by predicted uncertainty. [Checkpoints are published][dense-setup]. [Code][dense-terms] and [model card][dense-card] say MIT. Check the backbone and other assets separately. The reference fit requires CUDA and standard FLAME 2023. |
| [MICA][mica] and [DECA][deca] | Separate neutral shape from expression-dependent detail. Both [MICA][mica-terms] and [DECA][deca-terms] restrict software and models to specified noncommercial uses. |
| [LAM][lam] | Preserve the complete splat archive, including offsets, ordering and rig data. [Apache-2.0 code][lam-terms]. Apply the [CC BY-NC 4.0 weight terms][lam-weights] confirmed by the [maintainer][lam-confirm] despite [conflicting metadata][lam-card]. |
| [GAGAvatar][gag], [SadTalker][sad] and [LivePortrait][live] | Reserve for visual comparisons. GAGAvatar upsamples each output with a network. Its [MIT license][gag-terms] leaves separate [tracking][tracker] and [rasterizer][raster] restrictions on commercial use. Match SadTalker by elapsed time at 25 fps and check [component exceptions][sad-terms]. LivePortrait needs driving motion and flags [InsightFace model restrictions][live-terms]. |

The [FLAME terms](https://flame.is.tue.mpg.de/modellicense.html) distinguish
the noncommercial 2023 model from 2023 Open. The latter allows commercial
use with credit, a license link, change notices and content restrictions. Verify compatibility
before substitution. [Texture rights](https://flame.is.tue.mpg.de/texturelicense.html)
are separate. Check the [project status](../../README.md) and
[third-party notices](../../THIRD_PARTY_NOTICES.md) before distribution.

## Two experiments to run next

1. **Hold back a second view.** Compare untextured fits from the same front
   portrait with and without depth estimates. Score the unseen profile and
   eye contours. Move the light to expose baked shadows. For a Gaussian
   comparison, [WebRender's 262-joint skin](WEB-RENDER.md) now fits with
   `compactSkin = true`. The ten retained joints and 170,435 influences
   matched an independent reduction. Default target order omitted jaw
   opening and both blinks. Named selection recovered their sparse offsets. Seven independent imports
   preserved all 51 channels across 119,712 triangle corners each. Three
   synthetic blends matched the independent reference exactly in bind space.
   The runtime still accepts eight active shapes per mesh.
   The separate 30 Hz track passed shuffled seeking at 24 Hz. We did not
   render the external avatar or benchmark its speed.
2. **Keep the same voice and rig.** Compare [phoneme overlap][coart] and
   [expression priorities][vrm] against [LAM Audio2Expression][a2e] or
   [Audio2Face][a2f]. NVIDIA separates SDK, motion and emotion terms. LAM’s
   [speech code][a2e-code] and [model card][a2e-card] say Apache-2.0. Check
   the encoder separately. LAM’s [postprocessing][a2e-run] symmetrizes channels
   and adds random blinks.
   Keep the raw channels, timestamps, model revision and audio digest. Use
   native blink and seal controls for the comparison. The existing
   [synthetic test](EXPRESSIONS.md) moved Mara’s face by up to 2.436 mm
   while retaining all six contacts. Check F/V, tooth flashes and eyelid
   closure in the final frames. [Ask viewers](panel/LIKENESS.md) about
   resemblance, human appearance, timing and naturalness separately.

[eos]: https://github.com/patrikhuber/eos/blob/ce984207a51c2edd2e7568a64fec9b98ef61aeed/include/eos/fitting/fitting.hpp#L359-L432
[eos-terms]: https://github.com/patrikhuber/eos/blob/ce984207a51c2edd2e7568a64fec9b98ef61aeed/README.md#L131-L133
[mpfb]: https://github.com/makehumancommunity/mpfb2/blob/232321450cb8f1090efb30dd70465c6749dc94d6/LICENSE.md#L26-L89
[deca]: https://github.com/yfeng95/DECA/blob/a11554ae2a2b0f3998cf1fa94dd4db03babb34a2/decalib/deca.py#L211-L246
[deca-terms]: https://github.com/yfeng95/DECA/blob/a11554ae2a2b0f3998cf1fa94dd4db03babb34a2/LICENSE#L20-L44
[mica]: https://github.com/Zielon/MICA/blob/af22e7a5810d474bc28a1433db533723d6bd2b07/micalib/models/mica.py#L73-L102
[mica-terms]: https://github.com/Zielon/MICA/blob/af22e7a5810d474bc28a1433db533723d6bd2b07/LICENSE#L20-L44
[meshlink]: https://github.com/meshlam/meshlam.github.io/blob/e9a7b6bc8426eb0b2726c32a4f0f265f4ee06fbd/index.html#L471-L473
[news]: https://github.com/aigc3d/LAM/blob/339573649dd93df4cba8093a964e85a80d1b61f3/README.md#L42-L47
[dense]: https://github.com/LinzhouLi/RealDenseFace/blob/7d855a29931c95cc9016f75d49cead60adbcf0a3/tracker/inference/realdenseface_inferencer.py#L99-L116
[dense-terms]: https://github.com/LinzhouLi/RealDenseFace/blob/7d855a29931c95cc9016f75d49cead60adbcf0a3/LICENSE
[dense-setup]: https://github.com/LinzhouLi/RealDenseFace/blob/7d855a29931c95cc9016f75d49cead60adbcf0a3/README.md#L24-L75
[lam]: https://github.com/aigc3d/LAM/blob/339573649dd93df4cba8093a964e85a80d1b61f3/app_lam.py#L188-L200
[lam-terms]: https://github.com/aigc3d/LAM/blob/339573649dd93df4cba8093a964e85a80d1b61f3/LICENSE
[lam-weights]: https://github.com/aigc3d/LAM/blob/339573649dd93df4cba8093a964e85a80d1b61f3/LICENSE_WEIGHT
[gag]: https://github.com/xg-chu/GAGAvatar/blob/8aa3ddfcd4416aa2434a0ef4c533fd2a6570bbb6/gagavatar/models/GAGAvatar/models.py#L30-L88
[gag-terms]: https://github.com/xg-chu/GAGAvatar/blob/8aa3ddfcd4416aa2434a0ef4c533fd2a6570bbb6/LICENSE
[tracker]: https://github.com/xg-chu/GAGAvatar_track/blob/76fdabf901cff2552dd0b9b1c7b6b36257309b7d/LICENSE
[raster]: https://github.com/xg-chu/diff-gaussian-rasterization/blob/1ebbb7cfcb907a57a9bb6bf31c5d516f922d1d17/LICENSE.md#L31-L37
[sad]: https://github.com/OpenTalker/SadTalker/blob/cd4c0465ae0b54a6f85af57f5c65fec9fe23e7f8/src/facerender/animate.py#L202-L222
[live]: https://github.com/KlingAIResearch/LivePortrait/blob/9b294b3d0536135442ea73cb01e6cb3ca7029dd3/src/live_portrait_pipeline.py#L106-L137
[live-terms]: https://github.com/KlingAIResearch/LivePortrait/blob/9b294b3d0536135442ea73cb01e6cb3ca7029dd3/LICENSE#L1-L30
[coart]: https://github.com/OpenFaceFX/OpenFaceFX/blob/7333dc2ffa844e8b3efdecdcfdc813162aea673a/src/openfacefx/coarticulation.py#L1-L20
[vrm]: https://github.com/pixiv/three-vrm/blob/52e006029a3180f004a3fcbcdbfe2cb8ee193d89/packages/three-vrm-core/src/expressions/VRMExpressionManager.ts#L215-L269
[a2e]: https://github.com/aigc3d/LAM_Audio2Expression/blob/02a703c3ea7d8e360eb43098eca85ee98a083529/configs/lam_audio2exp_config_streaming.py#L1-L46
[a2e-run]: https://github.com/aigc3d/LAM_Audio2Expression/blob/02a703c3ea7d8e360eb43098eca85ee98a083529/engines/infer.py#L159-L257
[a2f]: https://github.com/NVIDIA/Audio2Face-3D/blob/4d61b6b81ad7b5108512ea0eab10d8712ea4a236/README.md#L34-L106
[a2e-code]: https://github.com/aigc3d/LAM_Audio2Expression/blob/02a703c3ea7d8e360eb43098eca85ee98a083529/LICENSE#L1-L5
[sad-terms]: https://github.com/OpenTalker/SadTalker/blob/cd4c0465ae0b54a6f85af57f5c65fec9fe23e7f8/LICENSE#L1-L7
[dense-card]: https://huggingface.co/LinzhouLi/RealDenseFace/blob/0a74d1d328ed6f47da5ec3632991c02a0266adca/README.md
[lam-confirm]: https://github.com/aigc3d/LAM/issues/107#issuecomment-4670125309
[lam-card]: https://huggingface.co/3DAIGC/LAM-20K/blob/f489b1a8cc06ad48e9833c0324f3f4708c38dbd5/README.md
[a2e-card]: https://huggingface.co/3DAIGC/LAM_audio2exp/blob/0fe5f4dbb283ec7d9c01688681e6e4b6ac314858/README.md
