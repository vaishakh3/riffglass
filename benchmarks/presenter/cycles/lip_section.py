"""Reproduce Nari's fixed versus geometry-calibrated F section without Blender."""

import argparse
import json
from pathlib import Path
import sys

import numpy as np
from scipy.spatial import cKDTree

from bridge import Source
from clearance import near, require, unresolved
from crown_check import _distance


FRAME = 29
X_MM = -2.85


def section(points, faces, x=X_MM):
    """Cut a native triangle mesh at constant x. Return lines in depth and height."""
    triangles = points[faces]
    side = triangles[:, :, 0] < x
    triangles = triangles[side.any(1) & ~side.all(1)]
    edges = np.roll(triangles, 1, axis=1)
    cut = (triangles[:, :, 0] < x) != (edges[:, :, 0] < x)
    start, end = triangles[cut], edges[cut]
    t = (x - start[:, :1]) / (end[:, :1] - start[:, :1])
    return (start + t * (end - start))[:, 2:0:-1].reshape(-1, 2, 2)


def compare(shell, arch):
    """Nearest gap or count of intersecting triangle pairs in millimetres."""
    def bounds(t):
        return t.min(1), t.max(1)

    # A nearest vertex pair bounds the possible triangle gap from above.
    distance = cKDTree(arch.reshape(-1, 3)).query(shell.reshape(-1, 3))[0].min()
    pairs = near(bounds(shell), bounds(arch), distance + 1e-6)
    count = 0
    for i in range(0, len(pairs), 384):
        a, b = pairs[i:i + 384].T
        block = np.concatenate((shell[a], arch[b]), axis=1)
        contact = unresolved(block[:, :, None], np.ones((1, 1)), np.zeros((len(a), 6)), 0)
        count += int(contact.sum())
        if not count:
            distance = min(distance, _distance(shell[a], arch[b]))
    return dict(gapMm=0.0 if count else float(distance), intersectingPairs=count)


def study(project, capture):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from labiodental import PITCH, apply, pitch
    from validate_portrait import audit

    report = audit(project, capture)
    speech = json.loads((project / "speech.json").read_bytes())
    track = json.loads((project / "performance.json").read_bytes()).get("labiodental")
    require(
        report["identity"] and report["identity"]["id"] == "nari" and track
        and report["line"] == "Maybe Bob prefers blue."
        and any(
            p["phone"].lower() == "f" and p["startSample"] <= FRAME * 2000 < p["endSample"]
            and speech["words"][p["word"]]["word"].lower() == "prefers"
            for p in speech["phones"]
        ),
        "Expected Nari with aligned F in prefers and --labiodental",
    )
    source = Source(capture.read_bytes())
    face, oral = source.actors["face"], source.actors["oral"]
    pose = source.at(FRAME).poses
    head = pose["face"].joints["head"] @ face.inverse[1]
    origin = np.asarray(track["origin"])
    faces = np.vstack([p.faces for p in face.parts if p.name in ("Face", "Mouth")])
    move = face.shares[list(face.joints).index("lip")].ravel() > 0
    lip = faces[move[faces].any(axis=1)]
    (upper,) = [p.faces for p in oral.parts if p.name == "OralUpper"]

    def local(name):
        return (pose[name].vertices - head[:3, 3]) @ head[:3, :3]

    # Freeze the decoded weights. Remove the head transform for the
    # measured pose and recompute only the two counterfactual lip rotations.
    baseline = face.vertices.astype(float)
    for weight, (delta, _) in zip(pose["face"].weights.values(), face.deltas, strict=True):
        baseline += weight * delta
    fixed = apply(face.vertices, baseline, origin, PITCH["f"])
    arch = 1000 * (local("oral") - origin)
    curves, measures = [], []
    for points, degrees in zip(
        [baseline, fixed, local("face")], [0, PITCH["f"], pitch(track)[FRAME]], strict=True
    ):
        p = 1000 * (points - origin)
        curves.append(section(p, lip))
        measures.append(dict(pitchDeg=float(degrees), **compare(p[lip], arch[upper])))
    result = dict(
        frame=FRAME, sectionXmm=X_MM, take=report["take"], sdkSha256=report["seek"]["sdkSha256"],
        identitySha256=report["identity"]["sha256"], alignmentSha256=report["alignmentSha256"],
        settings=measures,
    )
    return section(arch, upper), curves, result


def chart(output, incisor, curves, result):
    import matplotlib
    matplotlib.use("Agg")
    from matplotlib.collections import LineCollection
    from matplotlib import pyplot as plt

    ink, faint = "#153040", "#879699"
    paper, coral, green = "#FAF9F6", "#BD4E2C", "#006F69"
    fig, axes = plt.subplots(1, 3, figsize=(13.2, 6.1), facecolor=paper)
    fig.subplots_adjust(left=.055, right=.975, top=.692, bottom=.239, wspace=.20)
    fig.text(.055, .916, 'RIFFGLASS     /     NARI     /     F IN “PREFERS”     /     FRAME 29 AT 24 FPS',
             fontsize=10, color=green, weight="bold")
    fig.text(.055, .836, "How close does the lower lip come to the incisors?",
             fontsize=21.5, weight="bold", color=ink)
    fig.text(.055, .777, "The same face, speech and camera with three settings for the lip joint",
             fontsize=12, color=ink)
    for j, (ax, curve, row) in enumerate(zip(axes, curves, result["settings"], strict=True)):
        gap, hits = row["gapMm"], row["intersectingPairs"]
        label = f"{gap:.3f} mm minimum gap" if gap > 0 else f"{hits} intersecting triangle pairs"
        degrees = f'{row["pitchDeg"]:.2f}°'.replace("-", "−")
        title = ["No correction", f"Fixed pitch  {degrees}", f"Fitted pitch  {degrees}"][j]
        color = coral if hits else green if j else ink
        ax.set_facecolor(paper)
        ax.set_title(title, loc="left", weight="bold", fontsize=12, pad=11, color=color)
        for side in ax.spines.values():
            side.set_visible(False)
        ax.grid(color="#E6E6E1", lw=.7)
        ax.set_xlim(-10, -4.5)
        ax.set_ylim(-5, 0)
        ax.set_aspect("equal")
        ax.set_xticks(range(-10, -4))
        ax.set_yticks(range(-5, 1))
        ax.tick_params(length=0, pad=5, labelsize=9, colors=faint)
        ax.add_collection(LineCollection(incisor, colors=ink, linewidths=2.1, capstyle="round", zorder=4))
        lip = coral if hits else green
        ax.add_collection(LineCollection(curve, colors=lip, linewidths=2.8, capstyle="round", zorder=4))
        if j == 0:
            ax.text(-9.65, -.8, "Upper incisor", fontsize=10, weight="bold", color=ink)
            ax.text(-7.05, -4.71, "Lower lip", fontsize=10, weight="bold", color=green)
        ax.text(0, -.22, label, fontsize=11, color=color, weight="bold", transform=ax.transAxes)
    fig.text(.055, .053, "Section at x = −2.85 mm. Axes show depth and height in mm. "
             "Gap and collision counts use the full 3D surfaces.", color="#435761", fontsize=11)
    fig.savefig(output, dpi=125, facecolor=paper, format="png")
    plt.close(fig)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("capture", type=Path)
    parser.add_argument("--chart", type=Path, help="write a fresh PNG using Matplotlib")
    args = parser.parse_args()
    incisor, curves, result = study(args.project, args.capture)
    if args.chart:
        with args.chart.open("xb") as output:
            chart(output, incisor, curves, result)
    print(json.dumps(result, indent=2, allow_nan=False))
