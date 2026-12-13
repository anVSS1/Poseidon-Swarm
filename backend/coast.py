"""Which coast a position is on: the nearest coastal town, and open water in front of it.

Works without any outside service. Towns come from GeoNames (CC BY 4.0), the
coastline from global_land_mask.
"""
import json
import os
from functools import lru_cache

import numpy as np

KM_PER_DEG = 111.32
HERE = os.path.dirname(os.path.abspath(__file__))


@lru_cache(1)
def towns():
    with open(os.path.join(HERE, "coast_towns.json"), encoding="utf8") as f:
        rows = json.load(f)
    return [r[0] for r in rows], np.array([r[1:] for r in rows])


def distance_km(lat, lng, la, lo):
    dx = ((lo - lng + 180) % 360 - 180) * np.cos(np.radians((la + lat) / 2))
    return KM_PER_DEG * np.hypot(la - lat, dx)


def open_water(lat, lng, clear_km=4.0):
    """The nearest point with nothing but sea for `clear_km` to each side, or None."""
    from global_land_mask import globe
    turn = np.radians(np.arange(0, 360, 15))
    east, north = (v.ravel() for v in np.meshgrid(*[np.linspace(-clear_km, clear_km, 25)] * 2))
    for away in (*np.arange(0, 40, 2), *np.arange(40, 400, 10)):
        for a in turn:
            la = lat + away * np.cos(a) / KM_PER_DEG
            lo = lng + away * np.sin(a) / (KM_PER_DEG * np.cos(np.radians(lat)))
            las, los = la + north / KM_PER_DEG, lo + east / (KM_PER_DEG * np.cos(np.radians(la)))
            if abs(las).max() < 80 and not globe.is_land(las, (los + 180) % 360 - 180).any():
                return [round(float(la), 4), round(float((lo + 180) % 360 - 180), 4)]
    return None


def near(lat, lng):
    names, at = towns()
    d = distance_km(lat, lng, at[:, 0], at[:, 1])
    # The largest place within 10 km, so a district never stands in for its city.
    close = np.flatnonzero(d < 10)
    k = int(close[at[close, 2].argmax()] if len(close) else d.argmin())
    # At sea or close to the coast, search from where we are. Further inland, from the town.
    from global_land_mask import globe
    start = (lat, lng) if d[k] < 60 or not globe.is_land(lat, lng) else tuple(at[k, :2])
    return {"name": names[k], "port": at[k, :2].tolist(), "away_km": round(float(d[k]), 1), "sea": open_water(*start)}
