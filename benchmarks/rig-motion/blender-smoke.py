"""python3 benchmarks/rig-motion/blender-smoke.py EMPTY_DIRECTORY [blender ... -P]

Generate a one-triangle GLB with two similarly named clips using only the
standard library. Exercise exact track selection, bind reset, shape weights,
axis conversion, subframes, missing-track handling and the fresh export.
"""
import json
from pathlib import Path
import struct
import subprocess
import sys


BASE = [(0.25, 0.5, 0.75), (1.25, 0.5, 0.75), (0.25, 2.5, 0.75)]
TIMES = [*range(0, 1000, 20), 999, 1000]


def fixture():
    data, views, accessors = bytearray(), [], []

    def add(kind, values, fmt="f", **bounds):
        data.extend(b"\0" * (-len(data) % 4))
        raw = struct.pack("<" + str(len(values)) + fmt, *values)
        views.append(dict(buffer=0, byteOffset=len(data), byteLength=len(raw)))
        data.extend(raw)
        components = {"SCALAR": 1, "VEC3": 3, "VEC4": 4, "MAT4": 16}[kind]
        accessors.append(dict(bufferView=len(views)-1, componentType={"f": 5126, "B": 5121}[fmt],
                              count=len(values)//components, type=kind, **bounds))
        return len(views)-1

    attributes = dict(POSITION=add("VEC3", sum(BASE, ()), min=BASE[0], max=[1.25, 2.5, 0.75]),
                      JOINTS_0=add("VEC4", [0]*12, "B"), WEIGHTS_0=add("VEC4", [1, 0, 0, 0]*3))
    morph = add("VEC3", [0, 0, 0.125]*3, min=[0, 0, 0.125], max=[0, 0, 0.125])
    primitive = dict(attributes=attributes, indices=add("SCALAR", [2, 0, 1], "B"),
                     material=0, targets=[{"POSITION": morph}])
    mesh = dict(primitives=[primitive], weights=[0], extras={"targetNames": ["open"]})
    bind = add("MAT4", [int(i % 5 == 0) for i in range(16)])
    times = add("SCALAR", [0, 0.5, 1], min=[0], max=[1])
    clips = []
    for name, peak in [("lifted", [0.25, 0, 0]), ("lift", [0, -0.5, 0])]:
        # The first action starts away from rest. Its weight and translation
        # must not leak into the bind pose or the second action.
        end = [0.0625, 0, 0] if name == "lifted" else [0, 0, 0]
        channels = [dict(sampler=0, target=dict(node=2, path="translation"))]
        samplers = [dict(input=times, output=add("VEC3", end + peak + end))]
        if name == "lifted":
            channels.append(dict(sampler=1, target=dict(node=0, path="weights")))
            samplers.append(dict(input=times, output=add("SCALAR", [0.4, 0.8, 0.4])))
        clips.append(dict(name=name, channels=channels, samplers=samplers))
    doc = dict(asset=dict(version="2.0"), scene=0, scenes=[dict(nodes=[0, 1])], meshes=[mesh],
               nodes=[dict(mesh=0, skin=0, name="Flag", extras={"testTag": "synthetic"}),
                      dict(name="Stand", children=[2]), dict(name="anchor")],
               skins=[dict(skeleton=1, joints=[2], inverseBindMatrices=bind)], animations=clips,
               materials=[dict(name="Clay")], buffers=[dict(byteLength=len(data))],
               bufferViews=views, accessors=accessors)
    header = json.dumps(doc).encode()
    header += b" " * (-len(header) % 4)
    return (struct.pack("<4s4I", b"glTF", 2, 28 + len(header) + len(data), len(header), 0x4E4F534A)
            + header + struct.pack("<I4s", len(data), b"BIN\0") + data)


def check(folder):
    report = json.loads((folder / "blender.json").read_text())
    assert report["returned"]["pass"], report
    glb = (folder / "returned.glb").read_bytes()
    doc = json.loads(glb[20:20+struct.unpack_from("<I", glb, 12)[0]])
    assert sorted(a["name"] for a in doc["animations"]) == ["lift", "lifted"]
    assert any(n.get("extras", {}).get("testTag") == "synthetic" for n in doc["nodes"])
    rows = report["clips"]
    assert not rows["lif"]["pass"] and "No armature track" in rows["lif"]["errors"][0]
    for name in ("lifted", "lift"):
        row = rows[name]
        mixed = name == "lifted"
        assert row["pass"] and row["samples"] == len(TIMES), row
        assert bool(row["morphAction"]) == mixed and row["armatureAction"]
        assert abs(row["morphWeights"]["open"] - (0.8 if mixed else 0)) < 1e-6
        raw = (folder / (name + ".bin")).read_bytes()
        assert len(raw) == 72 * (1 + len(TIMES))
        for i, ms in enumerate([None, *TIMES]):
            dx = dy = dz = 0
            if ms is not None:
                f = min(ms, 1000 - ms) / 500
                if mixed:
                    dx, dz = 0.0625 + 0.1875 * f, 0.05 + 0.05 * f
                else:
                    dy = -0.5 * f
            expected = [(x + dx, y + dy, z + dz) for x, y, z in BASE]
            actual = list(struct.iter_unpack("<3d", raw[72*i:72*i+72]))
            assert any(all(abs(a - b) < 1e-6 for point, ref in zip(actual, expected[j:] + expected[:j])
                           for a, b in zip(point, ref)) for j in range(3)), (name, ms, actual, expected)
    print("Verified both clips and the missing-track rejection in Blender", report["version"])


root = Path(sys.argv[1]).resolve()
root.mkdir(parents=True, exist_ok=True)
if any(root.iterdir()):
    raise ValueError("Supply an empty directory")
(root / "output").mkdir()
(root / "test.glb").write_bytes(fixture())
request = dict(input=str(root / "test.glb"), output=str(root / "output"),
               clips=[dict(name=n, triangles=1, period=1000, times=TIMES) for n in ("lifted", "lif", "lift")])
(root / "request.json").write_text(json.dumps(request))
command = sys.argv[2:] or ["blender", "-b", "-t", "1", "--factory-startup", "--python-exit-code", "1", "-P"]
subprocess.run(command + [str(Path(__file__).with_name("blender.py")), "--", str(root / "request.json")], check=True)
check(root / "output")
