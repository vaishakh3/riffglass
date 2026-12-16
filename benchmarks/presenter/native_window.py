"""Optional native counterpart of the apartment lighting in cycles/atelier.py."""

import re


# Match just the generated studio light chain. Preserve the camera, narration,
# background and any following scene operations.
_STUDIO = re.compile(
    r"^        \.lit\(.*\)\n(?:        \.withPanel\(.*\)\n){3}        \.graded\(.*\)$", re.MULTILINE
)

# World space, Y up. Combine sky and courtyard in one west-facing opening,
# retain the narrow far pane, then aim the room bounce at the performer.
# The direct sun cannot see the seat. Ground warmth represents the floor.
_LIGHTS = """        .lit(point3(-0.45m, 0.31m, 1m), "#fff0d8", 0, "#eaf2ff", 0.15)
        .withGround("#af9782")
        .withPanel(point3(-0.805m, 1.083m, 0.55m), point3(0m, 1.083m, 0.55m), 0.59m, 1.10m, "#e2f2ff", 9.80)
        .withPanel(point3(-0.805m, 1.184m, -0.309m), point3(0m, 1.184m, -0.309m), 0.342m, 0.946m, "#f6f8ff", 1.25)
        .withPanel(point3(0.602m, 1.20m, 0.925m), lightAim, 1.19m, 1.17m, "#fff2e9", 1.51)
        .graded({exposure}, "aces")"""


def stage(studio, performer):
    """Replace only the lighting of the editable presenter shot."""
    # Match the apartment's +0.267 EV offset between the two exposures.
    exposure = {"mira": 0.91, "ines": 1.095}
    if performer not in exposure:
        raise ValueError("Expected a named presenter")
    result, count = _STUDIO.subn(_LIGHTS.format(exposure=exposure[performer]), studio)
    if count != 1:
        raise ValueError("Expected one three-panel presenter studio")
    return result
