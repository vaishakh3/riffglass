"""Bake a seedable complexion on the portrait UVs. All maps move with the face."""

import numpy as np
from scipy.ndimage import distance_transform_edt, gaussian_filter
from meshfile import unit
from head import SOURCE
from cast import MIRA, INES
from throat import skin_part

SKIN = MIRA.skin
REGIONS = SOURCE["regions"]
LOOPS = SOURCE["rings"]
SIZE = 512
NORMAL_SCALE = 0.223


def norms(head, order, quads):
    p = np.array([head[i] for i in order])
    sums = np.zeros_like(p)
    a, b, c, d = p[quads].transpose(1, 0, 2)
    n = np.cross(c - a, d - b)
    for idx in quads.T:
        np.add.at(sums, idx, n)
    return unit(sums)


def atlas(s, t):
    # Keep most texels for the features. Both ears and the scalp are
    # compressed into the borders. Separate materials carry the interior.
    return [
        np.interp(1 - t, [0.17, 0.39, 0.45, 0.583, 0.645, 0.86], [0.01, 0.052, 0.16, 0.84, 0.948, 0.99]),
        np.interp(s, [0.636, 0.742, 0.79, 0.946, 0.979, 1], [0.01, 0.055, 0.217, 0.888, 0.96, 0.99]),
    ]


def samples(uv, faces, values):
    """Triangle interpolation in bounded strips, followed by edge dilation."""
    a, b, c = (uv[faces] * SIZE - 0.5).transpose(1, 0, 2)
    start = np.floor(np.minimum(a, np.minimum(b, c))).astype(int).clip(0, SIZE - 1)
    count = np.ceil(np.maximum(a, np.maximum(b, c))).astype(int).clip(0, SIZE - 1) - start + 1
    area = count.prod(axis=1)
    index = np.repeat(np.arange(len(area)), area)
    xy = np.arange(len(index)) - np.repeat(np.cumsum(area) - area, area)
    px = start[index, 0] + xy % count[index, 0]
    py = start[index, 1] + xy // count[index, 0]
    p = np.column_stack((px, py)) - a[index]
    u, v = b[index] - a[index], c[index] - a[index]

    def cross(s, t):
        return s[:, 0] * t[:, 1] - s[:, 1] * t[:, 0]

    det = cross(u, v)
    det[np.abs(det) < 1.0e-12] = np.nan
    k, j = cross(p, v) / det, cross(u, p) / det
    keep = (k >= -1.0e-7) & (j >= -1.0e-7) & (k + j <= 1.0000001)
    pts = faces[index[keep]]
    w = np.stack([1 - k - j, k, j], axis=1)[keep]
    fill = np.zeros((SIZE, SIZE, len(values[0])), dtype=np.float32)
    fill[py[keep], px[keep]] = np.einsum("ij,ijk->ik", w, values[pts])
    rows, cols = distance_transform_edt(fill[:, :, 1] == 0, return_distances=False, return_indices=True)
    return fill[rows, cols].transpose(2, 0, 1)


def _lining(ids):
    """Grade the nostril colour from the inner margin into the vestibule."""
    # These are the inner edge of each opening, the next ring and the six
    # controls closing its roof. Use the donor's geometric IDs so that UV
    # splits share one value. The last fraction tapers across the rim.
    margin = (349, 350, 351, 352, 353, 354, 355, 345, 348, 347, 346, 367)
    opposite = (7110, 7111, 7112, 7113, 7114, 7115, 7116, 7106, 7109, 7108, 7107, 7127)
    depth = dict.fromkeys(margin + opposite, 0.19)
    for base in (382, 7142):
        depth.update(dict.fromkeys(range(base, base + 12), 0.78))
        depth.update(dict.fromkeys(range(base + 12, base + 18), 1.0))
    return [depth.get(i, 0.0) for i in ids]


def paint(
    uv,
    tris,
    ids,
    head,
    cavity,
    seed,
    actor=MIRA,
    *,
    tissue=False,
    portrait_map=False,
    alar_roll=False,
    painted_brow=True
):
    rng = np.random.default_rng(seed)
    lips, lids = {}, {}
    for tag, shape, shares in [
        ("mouth", lips, [1.0, 1.0, 1.0, 1.0, 0.99, 0.886, 0.643, 0.214]),
        ("r-eye", lids, [1.0, 1.0, 1.0, 1.0, 0.82, 0.05, 0.0, 0.0]),
        ("l-eye", lids, [1.0, 1.0, 1.0, 1.0, 0.82, 0.05, 0.0, 0.0]),
    ]:
        for ring, value in zip(LOOPS[tag], shares):
            for i in ring:
                shape[i] = value
    att = np.array([[*head[i], lips.get(i, 0), lids.get(i, 0), cavity[i]] for i in ids])
    if tissue:
        depth = {i: 8 - k for k, row in enumerate(LOOPS["mouth"]) for i in row}
        att = np.column_stack((att, [depth.get(i, 0) for i in ids]))
    if alar_roll:
        att = np.column_stack((att, _lining(ids)))
    x, y, z, lip, lid, ao, *extra = samples(uv, tris, att)
    side = np.abs(x)

    def bell(t, width):
        return np.exp(-((t / width) ** 2))

    def spot(u, v, w, h):
        return bell(side - u, w) * bell(y - v, h)

    def noise(amount, sigma):
        v = rng.standard_normal(x.shape, dtype=np.float32)
        if sigma:
            v = gaussian_filter(v, sigma)
        return v * (amount / v.std())

    def rgb(hexcode):
        return np.array(list(bytes.fromhex(hexcode.lstrip("#"))), dtype=np.float32)

    def mix(base, col, weight):
        return base + (rgb(col) - base) * np.clip(weight, 0, 1)[..., None]

    front = np.clip((z - 0.78) * 2.4, 0, 1)
    glow = (
        0.26 * spot(0.025, 7.59, 0.44, 0.37)
        + 0.23 * spot(0.369, 7.065, 0.24, 0.16)
        + 0.24 * spot(0, 6.4, 0.22, 0.16)
    )
    color = mix(rgb(SKIN), "d6926f", front * glow)
    color = mix(
        color, "a64e41", 0.145 * spot(0.418, 7.003, 0.18, 0.14) + 0.13 * spot(0.0, 7.02, 0.147, 0.11)
    )
    color = mix(
        color, "d8996d", 0.27 * spot(0.0, 7.2, 0.064, 0.235) + 0.22 * spot(0.26, 7.155, 0.149, 0.063)
    )
    color = mix(
        color, "693936", 0.105 * spot(0.28, 7.24, 0.19, 0.076) + 0.110 * spot(0.162, 7.316, 0.079, 0.183)
    )
    tint = 0.51 * spot(0.082, 6.947, 0.053, 0.029) * np.clip((z - 1.39) * 14, 0, 1)
    recess = 0.10 * spot(0.11, 6.93, 0.063, 0.040)
    undertone = 0.33 * front * spot(0.095, 6.946, 0.051, 0.022)
    if alar_roll:
        # The old projection also reaches the nape. Keep the existing paint
        # everywhere except the front of the nose, clear of the mouth and lids.
        patch = np.clip((z - 1.30) * 9, 0, 1) * np.clip((0.27 - side) * 14, 0, 1)
        patch *= np.clip((0.14 - abs(y - 6.94)) * 15, 0, 1)
        lining = extra[-1]
        tint += patch * (0.64 * lining - tint)
        recess += patch * (0.155 * lining - recess)
        undertone += patch * (0.25 * lining - undertone)
    color = mix(color, "592422", tint)
    # Let light reveal the central groove instead of doubling it with pigment.
    columns = 1.0 - 0.68 * front if tissue else 1.0
    color = mix(color, "7b3827", 0.16 * columns * spot(0, 6.866, 0.050, 0.056))
    color = mix(color, "724138", 0.26 * spot(0.331, 7.348, 0.174, 0.062))
    color = mix(color, "d3946f", 0.34 * spot(0.31, 7.388, 0.143, 0.043))
    color = mix(color, "45242a", 0.51 * lid)
    # Model the shadows of the cheek plane and tear trough in the bind
    # frame. Their depth and hue vary along the fold and across the face.
    under = y - (7.169 + 0.86 * (side - 0.295) ** 2 + 0.054 * (side - 0.30) + 0.008 * x)
    top = y - (7.368 - 2.58 * (side - 0.314) ** 2 + 0.061 * (side - 0.32) + 0.008 * x)
    orbital = front * bell(side - 0.29, 0.163)
    cheek = 0.43 * spot(0.412, 7.032, 0.182, 0.137) + 0.16 * spot(0.225, 7.02, 0.125, 0.093)
    color = mix(color, "964438", 0.39 * cheek)
    color = mix(color, "663939", 0.23 * bell(under - 0.021, 0.056) * orbital)
    color = mix(color, "955b51", 0.32 * bell(under + 0.032, 0.037) * orbital)
    color = mix(color, "da947e", 0.37 * bell(under - 0.039, 0.018) * orbital)
    color = mix(color, "7f4235", 0.31 * bell(top - 0.01, 0.034) * orbital)
    color = mix(color, "d58a6b", 0.26 * bell(top + 0.009, 0.014) * orbital)
    color = mix(color, "ae4d44", 0.29 * front * spot(0.063, 6.998, 0.092, 0.085))
    color = mix(color, "72463b", undertone)
    color = mix(color, "913d31", 0.18 * front * spot(0.308, 6.693, 0.135, 0.112))
    color = mix(color, "7e3427", 0.19 * spot(0.712, 7.026, 0.062, 0.20))
    # Main oblique cheek fold and two partial creases under the eye.
    boundary = 0.132 + 0.56 * (6.952 - y) - 0.62 * (6.805 - y) ** 2 + 0.008 * np.sign(x)
    corner = side - boundary + 0.0022 * np.sin(50 * y + 4 * x)
    fold = 0.69 * front * bell(y - 6.808, 0.165)
    color = mix(color, "66332d", 0.135 * fold * bell(corner, 0.021))
    color = mix(color, "d18d6c", 0.25 * fold * bell(corner - 0.033, 0.030))
    color = mix(color, "ebac85", 0.34 * columns * spot(0.053, 6.858, 0.017, 0.081))
    color = mix(color, "713a35", 0.22 * columns * spot(0.011, 6.825, 0.025, 0.068))
    color = mix(color, "82382d", 0.13 * spot(0.023, 6.538, 0.17, 0.046))
    edge_lip = np.clip(0.43 * lip**2.1 + 0.57 * lip**0.7, 0, 1)
    upper = np.clip((y - 6.663 - 0.007 * x) * 49, 0, 1)
    edge = edge_lip * (0.79 + 0.12 * bell(side, 0.148))
    if tissue:
        from perioral import vermilion

        moisture = vermilion(color, x, y, lip, edge, extra[0], head, LOOPS["mouth"])
    else:
        moisture = 0.166 * lip
        color = mix(color, "ad5652", edge)
        color = mix(color, "8c414a", 0.28 * edge * upper)
        color = mix(color, "d87778", 0.38 * edge * spot(0.042, 6.63, 0.137, 0.038))
        color = mix(color, "852c37", 0.43 * edge * bell(y - 6.678, 0.012))
        color = mix(color, "441721", 0.57 * edge * np.clip((1.403 - z) * 12, 0, 1))
    corner_tint = 0.31 * (1 - front) if tissue else 0.31
    color = mix(color, "5e2725", corner_tint * spot(0.228, 6.681, 0.019, 0.015))
    # In adults, fine folds cross the forehead and fan out at the eyes.
    # All masks are sampled in rest geometry and follow each expression.
    wrinkle = np.zeros_like(x)
    for i in (-1, 0, 1):
        line = (
            y
            - 7.692
            - 0.053 * i
            - 0.079 * (x - 0.03) ** 2
            - 0.012 * np.sin(x * 14 + 3.8 * i)
            - 0.003 * np.sin(x * 43 + 2 * i)
        )
        wrinkle += bell(line, 0.005) * bell(x - 0.077 * i, 0.228) * 0.29
        crow = (
            y
            - 7.277
            - (side - 0.428) * (0.081 + 0.415 * i)
            - 0.009 * i
            + 0.004 * np.cos(47 * side + x * 12 + i)
        )
        wrinkle += bell(crow, 0.0043) * bell(side - 0.492, 0.059) * 0.76
    wrinkle += (
        0.91 * bell(under + 0.007, 0.0065) + 0.43 * bell(under + 0.032 + 0.005 * np.sin(32 * x), 0.005)
    ) * orbital
    wrinkle += 1.57 * bell(top, 0.007) * orbital
    wrinkle += 0.66 * fold * bell(corner - 0.006, 0.007)
    wrinkle *= front * (0.86 + noise(0.25, 1.42))
    color = mix(color, "592d25", 0.248 * wrinkle)
    # Individual tapered brow hairs lean away from the bridge.
    t = (side - 0.112) / 0.405
    base = (
        7.428
        + (0.010 if actor == INES else 0.030) * np.sin(2.93 * t)
        + 0.024 * t
        - 0.025 * t**4
        + x * 0.018
    )
    spread = 0.022 + 0.008 * np.sin(4.0 * t + 0.44) - 0.014 * t
    r = (y - base) / np.maximum(0.012, spread)
    feather = np.clip(np.minimum(t * 7 + 0.12, (1 - t) * 9), 0, 1) * front
    strand = np.sin(486 * side - 22 * r + 2 * np.sin(41 * side) + noise(0.81, 1))
    hairs = (0.176 + 0.062 * strand + noise(0.061, 0.34)) * np.exp(-((r * 0.96) ** 4))
    if painted_brow:
        color = mix(color, "2f1c18", feather * (0.091 * bell(r, 1.52) + 0.61 * hairs))
    # Pigment and very small marks remain in the UV frame, never in screen space.
    scatter = np.zeros_like(x)
    for _ in range(193):
        fx, fy = rng.uniform(-0.526, 0.526), rng.normal(7.032, 0.092)
        radius = rng.uniform(0.0034, 0.0115)
        scatter += rng.uniform(0.075, 0.312) * bell((x - fx), radius) * bell((y - fy), radius * 0.86)
    color = mix(color, "673024", scatter * front)
    if actor == INES:
        mark = 0.86 * bell(x + 0.266, 0.012) * bell(y - 7.069, 0.011)
    else:
        mark = 0.80 * bell(x - 0.397, 0.008) * bell(y - 6.824, 0.009)
    color = mix(color, "482120", mark * front)
    # Distribute melanin and flushing independently. On the cheeks a texel
    # spans roughly 0.4 mm. Small pores modulate relief more than pigment.
    patches = 0.122 * noise(1.0, 13.0) + 0.109 * noise(1.0, 3.56) + 0.047 * noise(1.0, 1.17)
    color += (
        patches[..., None]
        * np.array([10.0, -4.0, -9.0] if actor == INES else [3.0, -17.0, -18.0])
        * (1 + cheek)[..., None]
    )
    knots = np.maximum(0, noise(1.0, 0.49) - 1.22) ** 1.24
    pores = (
        gaussian_filter(knots, 0.415) * front * (0.46 + 0.7 * cheek + 0.45 * spot(0.015, 7.06, 0.11, 0.15))
    )
    grain = noise(2.1, 0.33) + noise(1.81, 1.1) + noise(2.41, 5.4) - pores * 11.2
    color += grain[..., None] * np.array([1, 0.88, 0.85])
    # Local cavity closure from the bind mesh. Fade into the neck swatch.
    shade = np.clip(
        1.0 - 0.171 * ao - 0.08 * spot(0.302, 7.286, 0.206, 0.067) - recess,
        0.44,
        1,
    )
    shade -= 0.19 * spot(0.35, 7.959, 0.517, 0.132) + 0.07 * spot(0.549, 7.54, 0.098, 0.382)
    shade -= 0.08 * spot(0.54, 6.72, 0.22, 0.41) + 0.26 * spot(0.766, 7.084, 0.076, 0.272)
    ear = np.clip((side - 0.65) * 19, 0, 1) * np.clip((0.70 - z) * 8, 0, 1)
    # Warm patches, cool capillaries near the eyelid, redness at the
    # nostril crease and fine unpigmented spots. No camera-space marks.
    red = 0.58 * spot(0.405, 6.94, 0.129, 0.127) + 0.52 * spot(0.172, 6.952, 0.08, 0.092)
    red += 0.28 * spot(0.009, 6.442, 0.168, 0.056) + 0.37 * spot(0.028, 7.748, 0.221, 0.072)
    flush = np.maximum(0.0, 1.0 + noise(0.41, 11.5) + noise(0.29, 3.21))
    color = mix(color, "a23f39", 0.242 * red * front * flush)
    color = mix(color, "75435b", 0.10 * front * bell(under - 0.022, 0.052) * orbital)
    color = mix(color, "bf7957", 0.076 * front * bell(y - 7.532, 0.25))
    freckles = np.maximum(0.0, noise(1.0, 0.76) - 1.74) ** 1.27
    color = mix(
        color, "603021", 0.252 * freckles * front * (0.17 + cheek + 0.25 * spot(0.096, 7.084, 0.14, 0.09))
    )
    spots = np.maximum(0.0, noise(1.0, 2.93) - 1.61)
    color = mix(color, "ecbf99", 0.097 * spots * front)
    color = mix(color, "a43c25", ear * (0.19 + 0.33 * bell(y - 7.113, 0.19)))
    shade -= 0.22 * ear * bell(z - 0.477, 0.092) * bell(y - 7.132, 0.098)
    color *= shade[..., None]
    # Tint the same painted features relative to each performer's neck,
    # preserving the vermilion contrast at the wet lip.
    if actor == INES:
        pigment = np.array([134 / 175.0, 80 / 113.0, 59 / 84.0], dtype=np.float32)
        pigment = pigment + (np.array([0.81, 0.68, 0.74]) - pigment) * edge[..., None]
        color = color * pigment
    elif actor.skin != SKIN:
        # Keep the tonal relationships on the eyelids and nose, grade the
        # wet vermilion more gently and meet the same neck swatch at the cut.
        ratio = rgb(actor.skin) / rgb(SKIN)
        color *= ratio + (ratio**0.82 - ratio) * edge[..., None]
    color = mix(color, actor.skin, (6.45 - y) * 4.0 * np.clip((1.1 - z) * 5, 0, 1))
    surface = np.zeros_like(color)
    wet = moisture + 0.074 * spot(0.027, 7.057, 0.175, 0.155) + 0.055 * spot(0.023, 7.425, 0.134, 0.211)
    wet += 0.054 * spot(0.044, 7.626, 0.27, 0.194) + 0.061 * spot(0.428, 7.118, 0.178, 0.072)
    wet += 0.034 * spot(0.033, 6.468, 0.18, 0.071)
    gloss = noise(0.027, 0.47) + noise(0.015, 3.4)
    surface[:, :, 1] = 255 * np.clip(0.532 - wet + gloss + 0.055 * pores, 0.286, 0.71)
    # Keep broad folds, individual pores and broken vertical lip grooves
    # at separate scales. Green slopes follow the upper-left glTF origin.
    skin = noise(0.122, 0.488) + noise(0.161, 1.28) + noise(0.13, 2.48) - 0.57 * pores
    grooves = np.sin(537 * x + 1.22 * np.sin(187 * x) + 16 * y + noise(0.16, 0.96))
    relief = np.clip(grooves + 0.09, 0, 1) ** 1.5 * (0.58 + noise(0.143, 1.68))
    bump = skin * (1 - 0.48 * lip) - relief * lip - 0.64 * wrinkle - 0.40 * fold * bell(corner, 0.015)
    dv, du = np.gradient(bump)
    n = unit(np.dstack((-du, dv, np.ones_like(du))))
    base = (
        np.uint8(np.rint(color.clip(0, 255))),
        np.uint8(np.rint(surface)),
        np.uint8(np.rint(127.5 * (n + 1))),
    )
    if portrait_map:
        from portrait_map import portrait_maps

        return portrait_maps(base, (x, y, z, lip, lid, mark), head, seed, NORMAL_SCALE)
    return base


def face(
    head,
    poses,
    seed=None,
    *,
    actor=MIRA,
    tissue=False,
    portrait_map=False,
    alar_roll=False,
    painted_brow=True
):
    if seed is None:
        seed = actor.seed
    order = list(head)
    idx = {v: k for k, v in enumerate(order)}
    quads = np.array([[idx[i] for i, j in q] for q in SOURCE["f"]])
    normals = norms(head, order, quads)
    target_normals = {k: norms(p, order, quads) for k, p in poses.items()}
    # Negative normal curvature darkens creases without baking in a light direction.
    edges = np.concatenate(
        (
            np.stack([quads, np.roll(quads, 1, axis=1)], axis=-1).reshape(-1, 2),
            np.stack([quads, np.roll(quads, -1, axis=1)], axis=-1).reshape(-1, 2),
        )
    )
    p = np.array([head[i] for i in order])
    delta = unit(p[edges[:, 1]] - p[edges[:, 0]])
    bend = np.einsum("ij,ij->i", delta, normals[edges[:, 0]])
    curvature = np.bincount(edges[:, 0], bend) / np.bincount(edges[:, 0])
    cavity = {i: max(0, min(1, curvature[idx[i]] * 2.05)) for i in order}
    vt = {j: atlas(s, t) for j, s, t in SOURCE["vt"]}
    parts = []
    for name, regions, color in [
        ("Face", ["skin"], "#ffffff"),
        ("Neck", ["neck"], actor.skin),
        ("Socket", ["r-eye", "l-eye"], "#491d21"),
        ("Mouth", ["mouth"], "#391d23"),
    ]:
        qs = [SOURCE["f"][i] for tag in regions for i in REGIONS[tag]]
        mapping = {v: k for k, v in enumerate(dict.fromkeys((i, j) for q in qs for i, j in q))}
        ids = [i for i, j in mapping]
        keys = [idx[i] for i in ids]
        q = np.array([[mapping[i, j] for i, j in quad] for quad in qs])
        tri = q[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
        part = dict(
            name=name, positions=p[keys], triangles=tri, color=color, normals=normals[keys], roughness=0.72
        )
        if name == "Face":
            uv = np.array([vt[j] for i, j in mapping])
            pigment, surface, bump = paint(
                uv,
                tri,
                ids,
                head,
                cavity,
                seed,
                actor,
                tissue=tissue,
                portrait_map=portrait_map,
                alar_roll=alar_roll,
                painted_brow=painted_brow,
            )
            part.update(
                uv=uv,
                texture=pigment,
                surface=surface,
                roughness=1.0,
                normalMap=bump,
                normalScale=NORMAL_SCALE,
            )
        part["poses"] = {}
        part["poseNormals"] = {}
        for tag, pose in poses.items():
            moved = np.array([pose[i] for i in ids])
            targets = target_normals[tag][keys]
            if np.max(np.abs(moved - p[keys])) > 1.0e-8 or np.max(np.abs(targets - normals[keys])) > 1.0e-6:
                part["poses"][tag] = moved
                part["poseNormals"][tag] = targets
        if name == "Neck":
            skin_part(part, actor.skin)
        parts.append(part)
    return parts
