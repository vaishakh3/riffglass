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
        .withPanel({window})
        .withPanel(point3(-0.805m, 1.184m, -0.309m), point3(0m, 1.184m, -0.309m), 0.342m, 0.946m, "#f6f8ff", 1.25)
        .withPanel({bounce})
        .graded({exposure}, "aces")"""
_WINDOW = (
    'point3(-0.805m, 1.083m, 0.55m), point3(0m, 1.083m, 0.55m), 0.59m, 1.10m, "#e2f2ff", 9.80',
    'point3(0.602m, 1.20m, 0.925m), lightAim, 1.19m, 1.17m, "#fff2e9", 1.51',
)
# Cover the full height of the courtyard and upper sky. Fold the near-lens
# light into a low, broad reflector so we can keep the third panel on the hair.
_FILL = (
    'point3(-0.805m, 0.984m, 0.666m), point3(0m, 0.984m, 0.666m), 0.928m, 1.405m, "#e2f2ff", 4.70',
    'point3(0.44m, 0.891m, 0.962m), lightAim, 1.19m, 1.213m, "#fff8f2", 2.45',
)


def stage(studio, performer, *, fill=False):
    """Replace only the lighting of the editable presenter shot."""
    # Match the apartment's +0.267 EV offset between the two exposures.
    exposure = {"mira": 0.91, "ines": 1.095}
    if performer not in exposure:
        raise ValueError("Expected a named presenter")
    window, bounce = _FILL if fill else _WINDOW
    lights = _LIGHTS.format(window=window, bounce=bounce, exposure=exposure[performer])
    result, count = _STUDIO.subn(lights, studio)
    if count != 1:
        raise ValueError("Expected one three-panel presenter studio")
    return result
