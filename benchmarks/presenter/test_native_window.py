"""Check the native window rig without building the six portrait assets."""

import json
from pathlib import Path
import subprocess
import unittest

from cast import PHONE, STUDIO
from direct import HEAD, MOUTH, direct
import handheld
import native_window


HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
SOURCE = (HERE / "studio.rg").read_text(encoding="utf-8")


class NativeWindow(unittest.TestCase):
    def test_preserves_the_performance(self):
        keys = [(0, *PHONE.eye, *PHONE.aim[:2]), (5000, 0.038, *PHONE.eye[1:], *PHONE.aim[:2])]
        for performer in ("mira", "ines"):
            window = native_window.stage(SOURCE, performer)
            self.assertEqual(window.split(".lit(")[0], SOURCE.split(".lit(")[0])
            self.assertEqual(window.split("\n}")[1:], SOURCE.split("\n}")[1:])
            self.assertEqual(
                handheld.stage(window, keys),
                native_window.stage(handheld.stage(SOURCE, keys), performer),
            )

    def test_refuses_unrecognized_or_ambiguous_rigs(self):
        for bad in ("", SOURCE + SOURCE, SOURCE.replace(".withPanel", ".withLamp", 1)):
            with self.assertRaises(ValueError):
                native_window.stage(bad, "mira")
        with self.assertRaises(ValueError):
            native_window.stage(SOURCE, "unknown")

    def test_native_fill_materials_preserve_rig_and_other_parts(self):
        keys = {k: [(0, 0), (5, 1)] for k in (*MOUTH, *HEAD, "brow", "blink", "look", "up", "breath")}
        original = direct(keys)
        shaded = direct(keys, native_shade=True)
        lead, tail = original.split("\nconst presenterFace")
        self.assertTrue(shaded.startswith(lead))
        self.assertEqual(
            shaded.split("\nconst presenterFace")[1],
            tail.replace(", eyesRig,", ", shadedEyes,").replace(", oralRig,", ", shadedOral,"),
        )
        # Apply the actual generated material declarations to tiny moving rigs.
        source = """
            const origin = point3(0m, 0m, 0m)
            const neck = skeleton([joint("head", origin)])
            fn piece(id: String) -> Mesh {
                return box(0.01m, 0.01m, 0.01m).namedPart(id).paint("#808080").vertexColors()
            }
            fn rig(mesh: Mesh) -> Mesh {
                return mesh.withShape("pose", mesh.at(0m, 0.002m, 0m)).skinned(neck)
                    .withShapeClip("line", "pose", [shapeKey(0s, 0), shapeKey(5s, 1)])
            }
            fn accent(id: String, tint: String) -> Mesh {
                return box(0.01m, 0.01m, 0.01m).namedPart(id).paint(tint).material(roughness = 0.56)
            }
            const eyesRig = rig(merge([
                piece("EyeR"), piece("EyeL"),
                accent("EyeCatchR", "#fff4dc"), accent("EyeCatchL", "#fff4dc"),
                accent("EyeUpperR", "#2e1a17"), accent("EyeUpperL", "#2e1a17"),
                accent("EyeLowerR", "#44261e"), accent("EyeLowerL", "#44261e")
            ]))
            const oralRig = rig(merge([
                piece("OralUpper"), piece("OralLower"), piece("OralTongue")
            ]))
        """ + shaded[len(lead):].split("\nconst presenterFace")[0]
        script = """
            import assert from 'node:assert/strict';
            import { readFileSync } from 'node:fs';
            import { compile } from './src/compiler.mjs';
            import { core } from './src/project.mjs';
            import { createGraphics } from './src/graphics.mjs';
            const { stageGeometry } = createGraphics();
            const { declarations } = compile('main.rg', () => readFileSync(0, 'utf8'));
            const evaluator = core.createEvaluator([...declarations]);
            const get = name => evaluator.evaluate('main.rg#' + name);
            const [right, left, ...accents] = get('shadedEyes');
            const [upper, lower, tongue] = get('shadedOral');
            for (const [part, base] of [[right, get('eyesRig')[0]], [left, get('eyesRig')[1]]]) {
              assert.equal(part.color, '#ffffff');
              assert.equal(part.material.roughness, 0.87);
              const ratio = part.colors[0][0].map((v, i) => v / base.colors[0][0][i]);
              assert(ratio.every(v => v > 0.48 && v < 0.60));
              assert(ratio[0] > ratio[1] && ratio[1] > ratio[2]);
              assert.deepEqual(part.skin, base.skin);
              assert.deepEqual(part.shapes, base.shapes);
              assert.deepEqual(part.shapeClips, base.shapeClips);
            }
            // Non-white catchlights and lashes move from base tint into vertex paint.
            for (const [i, accent] of accents.entries()) {
              const before = stageGeometry([get('eyesRig')[i + 2]]);
              const after = stageGeometry([accent]);
              assert.equal(after.stride, before.stride);
              assert.equal(after.vertices.length, before.vertices.length);
              for (let j = 6; j < before.vertices.length; j += before.stride) {
                assert.deepEqual(after.vertices.slice(j, j + 3), before.vertices.slice(j, j + 3));
              }
            }
            assert.equal(upper.color, '#c3c3c3');
            assert.equal(lower.color, '#dbdbdb');
            const reset = [upper, lower, tongue].map(part => ({ ...part, color: '#ffffff' }));
            assert.deepEqual(reset, get('oralRig'));
            assert.deepEqual(tongue, get('oralRig')[2]);
        """
        subprocess.run(["node", "--input-type=module", "-e", script], cwd=REPO, input=source, text=True, check=True)

    def test_native_lighting(self):
        # Replace only the cast and voice. Evaluate real Riffglass source,
        # then sample incident panel light at two corresponding cheek planes.
        shots = []
        for name, lens, fill in (("mira", STUDIO, False), ("ines", PHONE, False), ("mira", PHONE, True)):
            source = native_window.stage(SOURCE, name, fill=fill).replace("// CAMERA", lens.source())
            lead, rest = source.split("bodyRoot,")
            _, tail = rest.split("presenterOral")
            box = 'object3d("face", box(0.1m, 0.15m, 0.1m), lightAim)'
            shots.append((lead + box + tail).replace(".narrate(voice, at = 0s)", ""))

        script = """
            import { readFileSync } from 'node:fs';
            import { compile } from './src/compiler.mjs';
            import { core } from './src/project.mjs';
            import { createGraphics } from './src/graphics.mjs';
            import { panelTools } from './src/panels.mjs';
            const { linear } = createGraphics();
            const values = JSON.parse(readFileSync(0, 'utf8')).map(source => {
              const { declarations } = compile('main.rg', () => source);
              const movie = core.timeline(core.createEvaluator([...declarations]).evaluate('main.rg#Mira'));
              const { light } = movie.sample(core.decimal(0));
              const add = panelTools.prepare(light.panels, linear);
              const cheeks = [-1, 1].map(side => {
                const rgb = [0, 0, 0];
                add(rgb, [side * 0.04, 0.70, 0.12], [side * 0.6, 0, 0.8], [0, 0, 1], [1, 1, 1]);
                return rgb;
              });
              return { light, cheeks };
            });
            console.log(JSON.stringify(values));
        """
        data = subprocess.check_output(
            ["node", "--input-type=module", "-e", script],
            cwd=REPO, input=json.dumps(shots), text=True,
        )
        mira, ines, filled = json.loads(data)
        for shot in (mira, ines):
            light = shot["light"]
            self.assertEqual(len(light["panels"]), 3)
            self.assertEqual(light["sunStrength"], 0)
            self.assertNotEqual(light["sky"], light["ground"])
            self.assertEqual(light["tone"], "aces")
            left, right = shot["cheeks"]
            self.assertGreater(left[2], left[0])
            self.assertGreater(right[0], right[2])
            for window, bounce in zip(left, right, strict=True):
                self.assertGreater(window, 2 * bounce)
                self.assertGreater(bounce, 0)
        # Fill the shadow cheek without re-exposing the whole image or
        # sacrificing the far pane. Keep some modelling on the face.
        panels = filled["light"]["panels"]
        self.assertEqual(len(panels), 3)
        self.assertEqual(panels[1], mira["light"]["panels"][1])
        self.assertEqual(filled["light"], dict(mira["light"], panels=panels))
        for base, new in zip(mira["cheeks"][0], filled["cheeks"][0], strict=True):
            self.assertAlmostEqual(new / base, 1, delta=0.08)
        for base, new in zip(mira["cheeks"][1], filled["cheeks"][1], strict=True):
            self.assertGreater(new, 2 * base)
        for left, right in zip(*filled["cheeks"], strict=True):
            self.assertTrue(1.3 < left / right < 2)
        ratio = ines["light"].pop("exposure") / mira["light"].pop("exposure")
        self.assertAlmostEqual(ratio, 2**0.267, places=3)
        self.assertEqual(mira["light"], ines["light"])


if __name__ == "__main__":
    unittest.main()
