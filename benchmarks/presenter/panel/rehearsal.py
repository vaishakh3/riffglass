"""Build a tiny pilot containing only moving colour swatches and test tones."""
import argparse
import json
from math import sin, tau
import os
from pathlib import Path
import struct
import wave

from panel_media import local, tool


def make(root):
    root = local(root)
    root.mkdir(mode=0o700)
    stage_count = 24

    def pair(number, still=False, audio=False):
        names = []
        for side in range(2):
            n = 2 * number + side
            path = root / (str(n) + (".png" if still else ".mp4"))
            color = "%06x" % ((0x2e5367 + n * 0x27255a) & 0xffffff)
            args = ["-nostdin", "-filter_threads", "1", "-f", "lavfi", "-i",
                    f"color=c=0x{color}:s=72x128:r=24", "-vf",
                    "drawbox=x=12:y=20:w=48:h=88:c=white:t=2,drawbox=x=27:y=40:w=18:h=40:c=black:t=fill:enable='gte(t,0.5)'",
                    "-frames:v", "1" if still else str(stage_count), "-threads:v", "1", "-n", str(path)]
            tool("ffmpeg", args)
            names.append(path.name)
        if audio:
            # A short quiet tone. No microphone, likeness or speech is needed.
            with wave.open(str(root / "tone.wav"), "wb") as track:
                track.setparams((2, 2, 48000, 0, "NONE", "none"))
                track.writeframes(b"".join(struct.pack("<h", int(400 * sin(tau * 440 * i / 48000))) * 2
                                          for i in range(48000)))
            names.append("tone.wav")
        return names

    trial = {"still": pair(0, still=True), "silent": pair(1), "speech": pair(2, audio=True)}
    spec = {"mode": "pilot", "width": 72, "frames": stage_count, "viewers": 2, "reserve": 0,
            "strata": [{"renderer": "native", "shot": "swatch", "pairs": [trial]}],
            "diagnostics": [{"kind": "earlier", "round": "still", "files": pair(3, still=True)},
                            {"kind": "neutral", "round": "silent", "files": pair(4)}]}
    path = root / "pilot.json"
    path.write_text(json.dumps(spec, indent=2), encoding="utf-8")
    return path


if __name__ == "__main__":
    os.umask(0o077)
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("new_directory", type=Path)
    print(make(cli.parse_args().new_directory))
