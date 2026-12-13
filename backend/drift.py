"""Drift of a person in the water: the physics formula, corrected by what a drone observes.

Everything here is in SI units with x pointing east and y pointing north.
Weather services report compass bearings, so the two bearing helpers below are
the only places where bearings become vectors.
"""
import math

import numpy as np

MEAN_LEEWAY = 0.015      # share of the wind speed a person in the water picks up
LEEWAY_RANGE = (0.005, 0.025)
G = 9.81
FIX_NOISE_M = 20.0       # error of one drone sighting
WALK_VAR = 3.0           # random wandering, in m2 per second


def wind_vector(speed, from_deg):
    """Velocity of wind reported as blowing FROM a compass bearing."""
    a = np.radians(np.asarray(from_deg, dtype=float) + 180.0)
    return np.stack([speed * np.sin(a), speed * np.cos(a)], axis=-1)


def current_vector(speed, to_deg):
    """Velocity of a current reported as flowing TOWARDS a compass bearing."""
    a = np.radians(np.asarray(to_deg, dtype=float))
    return np.stack([speed * np.sin(a), speed * np.cos(a)], axis=-1)


def stokes_speed(wave_height, wave_period):
    """Surface Stokes drift of a deep-water wave, in m/s."""
    h, t = np.asarray(wave_height, float), np.maximum(np.asarray(wave_period, float), 2.0)
    return np.minimum(2 * math.pi ** 3 * h ** 2 / (G * t ** 3), 0.3)


def drift_velocity(wind, current, wave_height, wave_period, leeway=MEAN_LEEWAY, entrainment=1.0):
    """Expected drift velocity in m/s: leeway + current + Stokes drift."""
    wind, current = np.asarray(wind, float), np.asarray(current, float)
    speed = np.linalg.norm(wind, axis=-1, keepdims=True)
    downwind = wind / np.maximum(speed, 1e-9)
    stokes = np.asarray(stokes_speed(wave_height, wave_period))[..., None] * downwind
    return (np.asarray(leeway)[..., None] * wind + np.asarray(entrainment)[..., None] * current
            + stokes)


def observed_velocity(times_s, positions_m):
    """Straight line through the sightings: velocity in m/s and the variance of each component."""
    t, p = np.asarray(times_s, float), np.asarray(positions_m, float)
    x = t - t.mean()
    sxx = (x ** 2).sum()
    v = (x[:, None] * (p - p.mean(0))).sum(0) / sxx
    return v, FIX_NOISE_M ** 2 / sxx + 1.2 * WALK_VAR / (t[-1] - t[0])


def formula_variance(wind_speed, current_speed, stokes):
    """How far off the formula can be: unknown leeway, current forecast error, unknown waves."""
    spread = (LEEWAY_RANGE[1] - LEEWAY_RANGE[0]) ** 2 / 24
    return wind_speed ** 2 * (spread + (0.3 * MEAN_LEEWAY) ** 2) + (0.16 * current_speed) ** 2 + (0.3 * stokes) ** 2


def blend(formula, formula_var, observed, observed_var):
    """Weigh two velocity estimates by how certain each one is."""
    w = np.asarray(formula_var / (formula_var + observed_var))
    return formula * (1 - w[..., None]) + observed * w[..., None], formula_var * (1 - w)


def radius_90(velocity_var, seconds):
    """Radius in metres that holds the person 9 times out of 10."""
    return 2.146 * np.sqrt(FIX_NOISE_M ** 2 + velocity_var * seconds ** 2 + WALK_VAR * seconds)
