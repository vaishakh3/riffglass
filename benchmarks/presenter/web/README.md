# Play a speaking presenter in a browser

To retime an expression or split captions without loading a 3D model, open the [offline word editor](WORDS.md). It exports the reviewed Riffglass source. To see that performance, put the edited source in a project copy and build its player.

[Export selected PNGs or a five-second MP4](EXPORT.md) from the original pack or a shared pair. The [frame API](OFFLINE.md) returns the caption, sample index and renderer settings at any frame.

Generate a static portrait player from a [presenter project](../README.md). Run these commands at the repository root after building the project. The web output directory must be new.

```sh
node --expose-gc --max-old-space-size=1680 benchmarks/presenter/web/pack.mjs ../mira ../mira-site
python3 -m http.server --directory ../mira-site --bind 127.0.0.1 8071
```

For Inés, use the Inés project's directory and a fresh site directory in the same commands. The packer reads `performance.json` to label the title, heading, video and canvas. A [fitted portrait](../PORTRAIT.md) uses the identity ID with the first letter capitalized. The player preserves `portraitId` separately from the shared Mira rig, so the name survives a missing display label. Stock projects use **Mira** or **Inés**. Earlier projects without labels default to Mira. All use the Riffglass target `Mira`. The footer identifies a supplied recording when `speech.json` specifies `"voice": "supplied"`.

Open [the player](http://127.0.0.1:8071). Choose **Play** for the five-second performance, drag the timeline to seek, or use the two arrow buttons to move one frame at a time. On frame 104, move **Smile** between 0% and 100%. The face, eyes and mouth use the same adjustment. At a closed M, the lip smile stays zero. With `--independent-cheeks` the cheeks and lids can still respond.

If the edit exports [timed captions](WORDS.md#play-timed-captions), **CC** switches them on or off across live 3D and both video editions. The button only appears for a captioned take. Captions start on, remain visible while muted and follow the playback clock between frame boundaries.

The player needs a current browser with WebGL2, Web Audio and gzip decompression. The hosted directory contains the scene, sound and runtime. It needs no external scripts, services or asset downloads. Serve it over HTTPS or on localhost to verify SHA-256 in the browser. Opening the HTML directly from disk blocks module and data requests in many browsers.

## Play the rendered movie on slower devices

A software graphics adapter can take seconds to draw one live frame. Attach a rendered MP4 from the **same project revision** before publishing.

```sh
node --expose-gc --max-old-space-size=1680 benchmarks/presenter/web/render-proxy.mjs ../mira ../mira-proxy
node benchmarks/presenter/web/proxy.mjs ../mira-site ../mira-proxy/build/native.mp4
```

Keep the complete [native delivery](NATIVE.md) together through attachment, including its manifest, WAV master and any selected posters. The command checks the site data, compares the renderer’s project fingerprint and audio checksum with the packer’s, then verifies the delivery and decodes all 120 frames and the soundtrack. A changed pose fails even when the transcript, duration and audio match. Repack older sites that lack these checksums. The command copies the verified MP4 byte for byte, checks its SHA-256 and refuses to replace an existing movie. Only the generated site directory needs to be served.

With that file present, the player starts in **Rendered video** mode. The 3D scene loads on demand. Choose **Open live 3D** or change **Smile** to pause and open the same frame in WebGL2. **Reset smile and use rendered video** restores the authored expression explicitly. Browsers without WebGL2 can still play the supplied video. The video and WebGL images can differ in lighting, edge treatment and texture filtering.

## Compare the same frame under two renderers

[Attach a Cycles movie](STUDIO.md) to the same site. With both movies installed the player opens in **Studio**. Scrub to a frame, choose **Native**, and switch back to inspect the same expression. The switch pauses playback and retains the frame and mute setting. Opening live 3D preserves that selection for the return to the rendered version. Both videos play the same take. The studio adds physical lighting, strand hair, lens blur and a room.

The player fetches each selected MP4 in full, checks its hash against the trusted configuration, decodes it and checks its duration and dimensions. A failed check shows a warning and tries the remaining movie, then live WebGL2. A single valid edition needs no selector. Older native-only sites with no digest keep their original unverified playback path. For those sites, repack and attach the verified movie before sharing.

## Scope

This demonstration follows one panel-lit shot. With `--camera phone --handheld`, the player samples the camera position and aim at every frame. Rebuild the player with the take so it can read the moving camera. Its live path uses Riffglass’s WebGL2 stage. It carries the six indexed meshes, all authored target channels, joint matrices, camera, materials and stereo mix. Breathing includes both the body lift and the outfit’s signed `inhale` weight, with its position, normal and tangent changes. It samples the timeline at 24 fps. The audio clock advances through the performance even when drawing is slow, so live playback can skip pictures. Seeking remains frame-based.

**Smile** scales the recorded smile from zero to its authored amount. Edit head sway, gaze, breathing or the spoken line in the project and repack. This player has no source editor. The scene data is specific to this demonstration and its copied runtime. Keep them together. The exporter rejects unsupported shots and materials instead of dropping effects.

## Check the transfer

```sh
node --test benchmarks/presenter/web/stream.test.mjs benchmarks/presenter/web/pack.test.mjs
RIFFGLASS_MEDIA_TEST=1 node --test benchmarks/presenter/web/pack.test.mjs
```

The first command exercises a synthetic six-actor stage, a tiny jointed-box project, both names, stale takes and damaged files. It compares the GPU palette, signed breath and gaze, texture maps, indexed geometry and synchronized smile weights after seeks. The second adds a full-length synthetic proxy attachment using FFmpeg and FFprobe. One constant PNG supplies all frame packets, so it requires no portrait assets.

See [browser playback checks](SMOKE.md) for seek, caption, layout and fallback tests on a generated site. The [comparison test](COMPARE.md) checks decoded frame numbers and both movies using a synthetic animation.
