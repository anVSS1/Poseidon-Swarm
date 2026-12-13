"""Sea weather for a mission: live from Open-Meteo, or a simulated sea state.

Returned values are always SI units. `wind_dir` is the compass bearing the wind
blows from; `current_dir` is the bearing the current flows towards.
"""
import json
import random
import urllib.parse
import urllib.request
from datetime import datetime, timezone

SEA_STATES = {
    #           wind m/s      waves m     current m/s  visibility km
    "calm":   ((1.0, 5.0),   (0.2, 1.0), (0.1, 0.4), (10, 30), "Calm seas"),
    "choppy": ((5.5, 10.5),  (1.2, 2.4), (0.2, 0.9), (8, 25),  "Choppy seas"),
    "storm":  ((11.0, 17.0), (2.5, 4.5), (0.3, 1.2), (3, 12),  "Storm"),
}
ALIASES = {"easy": "calm", "medium": "choppy", "hard": "storm"}


def describe(wind, wave):
    if wind >= 10.8 or wave >= 2.5:
        return SEA_STATES["storm"][4]
    if wind < 5.5 and wave < 1.25:
        return SEA_STATES["calm"][4]
    return SEA_STATES["choppy"][4]


def _get(url, **params):
    req = urllib.request.Request(f"{url}?{urllib.parse.urlencode(params)}",
                                 headers={"User-Agent": "sea-weather-client/1.0"})
    with urllib.request.urlopen(req, timeout=6) as r:
        return json.load(r)


class WeatherService:
    @staticmethod
    def get_simulated_weather(difficulty: str) -> dict:
        key = ALIASES.get(difficulty.lower(), difficulty.lower())
        wind, wave, current, vis, label = SEA_STATES.get(key, SEA_STATES["choppy"])
        height = random.uniform(*wave)
        return {
            "wind_speed": round(random.uniform(*wind), 1),
            "wind_dir": random.randrange(360),
            "wave_height": round(height, 2),
            "wave_period": round(4.0 + 1.6 * height, 1),
            "current_speed": round(random.uniform(*current), 2),
            "current_dir": random.randrange(360),
            "visibility_km": round(random.uniform(*vis), 1),
            "label": label, "difficulty_label": label, "source": "simulated",
        }

    @staticmethod
    def read_live(lat: float, lng: float) -> dict:
        """The newest reading for this position. Raises when there is none."""
        air = _get("https://api.open-meteo.com/v1/forecast", latitude=lat, longitude=lng,
                   current="wind_speed_10m,wind_direction_10m,visibility", wind_speed_unit="ms")["current"]
        reply = _get("https://marine-api.open-meteo.com/v1/marine", latitude=lat, longitude=lng,
                     current="wave_height,wave_period,ocean_current_velocity,ocean_current_direction")
        sea, units = reply["current"], reply["current_units"]
        # Open-Meteo gives ocean currents in km/h unless told otherwise.
        to_ms = 1 / 3.6 if units["ocean_current_velocity"] == "km/h" else 1.0
        wind, wave = float(air["wind_speed_10m"]), float(sea["wave_height"])
        label = describe(wind, wave)
        return {
            "wind_speed": round(wind, 1), "wind_dir": round(air["wind_direction_10m"]),
            "wave_height": round(wave, 2), "wave_period": round(float(sea["wave_period"]), 1),
            "current_speed": round(float(sea["ocean_current_velocity"]) * to_ms, 2),
            "current_dir": round(float(sea["ocean_current_direction"])),
            "visibility_km": round(float(air.get("visibility") or 10000) / 1000, 1),
            "label": label, "difficulty_label": label, "source": "live",
            "read": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }

    @staticmethod
    def get_live_weather(lat: float, lng: float) -> dict:
        try:
            return WeatherService.read_live(lat, lng)
        except Exception as e:
            # Places without marine data (inland, some coasts) land here too. Say so
            # instead of passing simulated numbers off as live ones.
            print(f"[weather] live data unavailable ({type(e).__name__}); using simulated weather")
            return {**WeatherService.get_simulated_weather("choppy"), "source": "simulated (live data unavailable)"}
