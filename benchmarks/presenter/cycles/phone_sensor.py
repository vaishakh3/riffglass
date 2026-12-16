"""Optional phone sensor for an opaque Cycles exposure in scene-linear RGB.

Run once on the integrated, path-filtered signal before Blender's view
transform. No display samples, reference images or inter-frame state.
"""

import math

import numpy as np


# An equivalent phone crop at one quarter of the bridge's linear gate size.
# Focal length and f-number scale together, preserving the entrance pupil.
CROP = 0.25
SITE_UM = 1.25
READ_E = 1.6
WAVELENGTH_UM = np.array([0.610, 0.545, 0.460])
BAYER = np.array([0.25, 0.50, 0.25])
# Broad daylight fractions reaching each site as photoelectrons. This folds
# in spectral passband and quantum efficiency. The reciprocal gains below
# restore a neutral scene without applying a second white balance or look.
EFFICIENCY = np.array([0.185, 0.235, 0.145])


def calibration(height, gate_mm, fstop, seconds):
    """Return per-channel Nyquist loss, electrons per unit and read variance."""
    pitch = CROP * gate_mm * 1000.0 / height
    number = CROP * fstop
    # Incoherent diffraction MTF of a circular pupil at 1/(2*pitch).
    u = np.minimum(1.0, WAVELENGTH_UM * number / (2.0 * pitch))
    transfer = 2.0 / math.pi * (np.arccos(u) - u * np.sqrt(1.0 - u * u))

    # Reference LED/daylight room. A diffuse 18% card under 250 lx has
    # luminance 250*.18/pi cd/m². The image-plane illumination is pi*L*T/(4N²)
    # with 80% lens transmission. Divide out reflectance to get unit response.
    lux = 250.0 * 0.80 / (4.0 * number**2)
    # White-light efficacy 300 lm/W, effective photon wavelength 550 nm.
    energy = 6.62607015e-34 * 299792458.0 / 550e-9
    photons = lux / 300.0 * seconds * (pitch * 1e-6) ** 2 / energy
    response = photons * BAYER * EFFICIENCY
    read_variance = READ_E**2 * BAYER * (pitch / SITE_UM) ** 2
    return tuple(a.astype(np.float32) for a in (1.0 - transfer, response, read_variance))


def _spread(a):
    """Separable 1:2:1 reconstruction, extending the boundary sample."""
    b = np.pad(a, ((1, 1), (1, 1), (0, 0)), mode="edge")
    row = (b[:, :-2] + 2.0 * b[:, 1:-1] + b[:, 2:]) * 0.25
    return (row[:-2] + 2.0 * row[1:-1] + row[2:]) * 0.25


def _convolve(a, loss):
    # Residual optical spread only. Cycles has already integrated the aperture,
    # the motion samples and the output pixel reconstruction kernel. Mixing
    # a delta with the separable footprint matches DC and axial Nyquist.
    return a + loss * (_spread(a) - a)


def capture(pixels, *, camera, index, fps, span=0.5):
    """One exposure. Both comparison filters get the same indexed variates.

    The 180-degree shutter is represented by one sample for --taps 1. The
    actual tap count and the number of traced paths never change sensor gain.
    """
    w, h, data = pixels
    gate = camera.sensor_height
    fstop = camera.dof.aperture_fstop
    lens = camera.lens
    if (
        camera.type != "PERSP"
        or camera.sensor_fit != "VERTICAL"
        or not all(math.isfinite(v) and v > 0 for v in (gate, lens, fstop, fps, span))
        or span > 1
        or type(index) is not int
        or index < 0
    ):
        raise ValueError("Expected a perspective presenter camera and a valid exposure")
    if (
        min(w, h) < 1
        or data.shape != (h * w * 4,)
        or data.dtype != np.float32
        or not np.isfinite(data).all()
        or np.max(np.abs(data[3::4] - 1)) > 1e-6
    ):
        raise ValueError("The phone sensor needs a finite opaque linear RGBA frame")

    loss, strength, read = calibration(h, gate, fstop, span / fps)
    field = gate / (lens * h)
    x2 = ((np.arange(w, dtype=np.float32) + 0.5 - 0.5 * w) * field) ** 2
    rgb = data.reshape(h, w, 4)[:, :, :3]
    result = np.empty((h, w, 4), dtype=np.float32)
    result[:, :, 3] = 1.0
    # Two rows of input halo for the two 3x3 operations. Bound temporary
    # storage even at high resolution. Seed by physical row for random access.
    band = max(1, 98304 // w)
    for first in range(0, h, band):
        end = min(first + band, h)
        a, b = max(0, first - 1), min(h, end + 1)
        lo, hi = max(0, a - 1), min(h, b + 1)
        signal = _convolve(rgb[lo:hi], loss)[a - lo : b - lo]
        np.maximum(signal, 0, out=signal)
        y2 = ((np.arange(a, b, dtype=np.float32) + 0.5 - 0.5 * h) * field) ** 2
        # cos(theta)^4 irradiance loss. Flat-field calibration restores the
        # mean while leaving physically higher uncertainty near the corners.
        sensitivity = strength / (1.0 + y2[:, None] + x2)[..., None] ** 2
        # Moment-matched shot and read statistics for summed photosites.
        # Draw in electron units, then invert the channel and flat-field gains.
        sigma = np.sqrt(signal * sensitivity + read) / sensitivity
        for y, row in enumerate(sigma, a):
            generator = np.random.Generator(np.random.PCG64([0x5247434D, index, w, h, y]))
            row *= generator.standard_normal(row.shape, dtype=np.float32)
        # Approximate the covariance of a phone ISP retaining full-band luma
        # and suppressing chroma noise. Never smooth the rendered detail here.
        luma = (0.2126 * sigma[..., 0] + 0.7152 * sigma[..., 1] + 0.0722 * sigma[..., 2])[..., None]
        measured = signal + luma + _spread(sigma - luma)
        np.maximum(measured[first - a : end - a], 0.0, out=result[first:end, :, :3])
    if not np.isfinite(result).all():
        raise ValueError("Invalid sensor charge")
    return w, h, result.ravel()
