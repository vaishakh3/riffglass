"""Create a private, offline page for editing an annotated portrait."""

import argparse
from base64 import b64encode
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path

from PIL import Image

from portrait import source


TEMPLATE = Path(__file__).with_name("portrait") / "trace.html"
TOKEN = "__RIFFGLASS_TRACE__"


def _notes(ann):
    """Treat optional detector notes as text only. Preserve the full draft in marks."""
    draft = ann.get("draft")
    notes = draft.get("review") if isinstance(draft, dict) else None
    if not isinstance(notes, list):
        return []
    return [s for s in notes if isinstance(s, str) and s.strip() and len(s) <= 1024][:32]


def emit_page(photo, marks, out):
    """Validate both inputs, then write a new HTML file without replacing any file."""
    if out.suffix.lower() != ".html":
        raise ValueError("Choose a new .html file for the portrait editor")
    pixels, info, _ = source.load(photo, marks)
    # The loader supplies defaults such as groom. Preserve omissions as well
    # as optional provenance, and never embed a different, unvalidated revision.
    original = source.read_bytes(marks, 131072)
    if sha256(original).hexdigest() != info["landmarksSha256"]:
        raise ValueError("Landmarks changed during validation")
    ann = source.decode(original)
    template = source.read_bytes(TEMPLATE, 131072).decode("utf-8")
    if template.count(TOKEN) != 1:
        raise ValueError("Expected exactly one portrait payload slot in trace.html")
    # Fresh, oriented RGB pixels contain neither camera metadata nor location tags.
    png = BytesIO()
    Image.fromarray(pixels).save(png, "PNG", compress_level=1)
    image = "data:image/png;base64," + b64encode(png.getbuffer()).decode("ascii")
    payload = json.dumps(
        dict(image=image, marks=ann, review=_notes(ann)), allow_nan=False, separators=(",", ":")
    )
    # HTML recognizes </script> even in an inert JSON script element.
    page = template.replace(TOKEN, payload.replace("<", r"\u003c"))
    with open(out, "x", encoding="utf-8", newline="\n", opener=lambda p, flags: os.open(p, flags, 0o600)) as f:
        f.write(page)
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("photo", type=Path, metavar="PHOTO")
    parser.add_argument("marks", type=Path, metavar="MARKS")
    parser.add_argument("out", type=Path, metavar="NEW.html")
    args = parser.parse_args()
    try:
        emit_page(args.photo, args.marks, args.out)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(f"Open {args.out} locally. This file contains the portrait.")


if __name__ == "__main__":
    main()
