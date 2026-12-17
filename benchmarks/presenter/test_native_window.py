"""Check the native window rig without building the six portrait assets."""

import json
from pathlib import Path
import subprocess
import unittest

from cast import PHONE, STUDIO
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
