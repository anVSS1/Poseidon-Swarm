"""One search-and-rescue mission on a real map position.

Wraps SARWorld with everything a control room needs: geography, orders to
single vehicles, radio traffic, a log, alarms and a snapshot of the situation
after each step.

Every text shown to the operator is kept twice: as plain English (`text`) and as
a template with its values (`key`, `p`), so a console can show it in its own
language.
"""
import math
import os

import numpy as np

from drift import blend, formula_variance, observed_velocity, radius_90, stokes_speed
from safety import HEIGHT_M, MAX_WAVE, MAX_WIND, Safety, keep_in_sight
from sar_world import AGENTS, BOAT, CELL_M, GRID, MAX_STEPS, ROLES, STEP_S, UAV, SARWorld, steer
from search_patterns import Greedy, Sweep

NAMES = ("Scout 1", "Scout 2", "Spotter", "Boat 1", "Boat 2")
M_PER_DEG = 111_320.0
MODEL_PATH = os.environ.get("POSEIDON_MODEL", os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "..", "models", "search_policy.npz"))
SEA_RISK = {  # share of radio messages lost, chance a vehicle fails during the mission
    "Calm seas": (0.02, 0.0), "Choppy seas": (0.08, 0.03), "Storm": (0.18, 0.10)}


class MissionError(ValueError):
    """A request the operator can fix. The message is shown to them, in their own language."""
    def __init__(self, key, **p):
        super().__init__(key.format(**p))
        self.key, self.p = key, p


def trained_model_available():
    return os.path.exists(MODEL_PATH)


def make_search(method):
    if method == "trained":
        if not trained_model_available():
            raise MissionError("The trained model is not installed on this computer.")
        from learned_policy import LearnedSearch
        return LearnedSearch(MODEL_PATH)
    return {"adaptive": Greedy, "sweep": lambda: Sweep(3)}[method]()


def clock(seconds):
    return f"{int(seconds) // 60:02d}:{int(seconds) % 60:02d}"


def degrees(v, sides, width):
    """Degrees and decimal minutes, as on a chart: 30°25.20′N."""
    total = int(round(abs(v) * 6000))
    return f"{total // 6000:0{width}d}°{total % 6000 / 100:05.2f}′{sides[int(v < 0)]}"


def check_water(lat, lng):
    from global_land_mask import globe
    half = GRID * CELL_M / 2 / M_PER_DEG
    k = np.linspace(-1, 1, 7)
    la, lo = np.meshgrid(lat + k * half, lng + k * half / math.cos(math.radians(lat)))
    if globe.is_land(la, (lo + 180) % 360 - 180).any():
        raise MissionError("The search area touches land. Move the position at least 2 km off the coast.")


class Mission:
    def __init__(self, lat, lng, weather, method="adaptive", seed=0, check=True, last_seen_s=0):
        if not -70 <= lat <= 70:
            raise MissionError("Choose a position between 70° south and 70° north.")
        self.lat, self.lng, self.weather, self.method, self.seed = lat, lng, weather, method, seed
        self.datum = [lat, lng]            # last known position; the search starts where that has drifted to
        self.search = make_search(method)
        self.world = w = SARWorld(1, seed=seed)
        self.weather_log = [(0, weather)]  # every reading used, with the moment it arrived
        w.reset(self.sea(weather))
        if last_seen_s:
            self.lat, self.lng = self.offset(w.frame_v[0] * last_seen_s).values()
        if check:
            check_water(self.lat, self.lng)
        self.search.reset(w)
        self.safety = Safety(w, self.ashore)
        self.heading = [0, 0, 0, 180, 180]
        self.actions = np.full((1, 5), 8)
        self.watching = np.zeros(5, bool)      # drones staying with the person
        self.orders = {}
        self.log, self.stage, self.alerts = [], "searching", set()
        self.sightings = []      # (seconds, metres east and north of the last known position)
        self.radio = []          # every message: who sent it, what it said, who missed it
        self.quality = np.ones((5, 5))     # share of recent messages that got through, per pair
        self.saw = [None] * 5    # when each drone itself last saw the person
        self.note("info", "Search started. Two scouts and the spotter are searching, both boats stand by.")
        self.say(None, "Begin the search. Boats stand by.")
        if last_seen_s and radius_90(self.drift()[1], last_seen_s) > GRID * CELL_M / 2:
            self.note("warn", "Last seen {minutes} min ago. The person may have drifted out of the search area.",
                      minutes=round(last_seen_s / 60))
        if w._sight[0, 0] * CELL_M < 100:
            self.note("warn", "In this sea the drones only see a person within {metres} m. Expect a slow search.",
                      metres=round(float(w._sight[0, 0]) * CELL_M))

        self.warn_limits()

    # --------------------------------------------------------------- safety
    def ashore(self, cells):
        from global_land_mask import globe
        at = np.array([self.to_geo(*c) for c in cells])
        return globe.is_land(at[:, 0], (at[:, 1] + 180) % 360 - 180)

    def warn_limits(self):
        x = self.weather
        if x["wind_speed"] > MAX_WIND and "wind" not in self.alerts:
            self.alerts.add("wind")
            self.note("warn", "Wind {wind} kn is above the {limit} kn limit for the drones. Decide whether to call them back.",
                      wind=round(x["wind_speed"] * 1.94384), limit=round(MAX_WIND * 1.94384))
        if x["wave_height"] > MAX_WAVE and "waves" not in self.alerts:
            self.alerts.add("waves")
            self.note("warn", "Waves of {waves} m are above the {limit} m limit for the boats.",
                      waves=f"{x['wave_height']:.1f}", limit=f"{MAX_WAVE:.0f}")

    def recall(self, agent=None):
        """Call one drone, or all of them, back to where they were launched."""
        which = [AGENTS.index(agent)] if agent in AGENTS else list(range(5)) if agent is None else []
        which = [a for a in which if UAV[a] and self.world.alive[0, a] and not self.safety.recalled[0, a]]
        if not which:
            raise MissionError("No drone to call back.")
        for a in which:
            self.safety.recalled[0, a] = True
            self.orders.pop(a, None)
        if agent is None:
            self.note("order", "All drones called back.")
            self.say(None, "All drones, return to your launch point.")
        else:
            self.note("order", "{who} called back.", which[0])
            self.say(None, "{who}, return to your launch point.", who=NAMES[which[0]])

    # -------------------------------------------------------------- weather
    @staticmethod
    def sea(weather):
        loss, failure = SEA_RISK.get(weather.get("label"), SEA_RISK["Choppy seas"])
        return {k: np.array([float(v)]) for k, v in {
            "wind": weather["wind_speed"], "wind_from": weather["wind_dir"], "wave": weather["wave_height"],
            "period": weather.get("wave_period", 6), "current": weather["current_speed"],
            "current_to": weather["current_dir"], "visibility": weather.get("visibility_km", 10),
            "loss": loss, "failure": failure}.items()}

    def update_weather(self, weather):
        """A newer reading: the drift forecast, the vehicles and their sight follow it from now on."""
        old, self.weather = self.weather, weather
        self.weather_log.append((self.seconds, weather))
        self.world.change_weather(self.sea(weather))
        values = {"wind": f"{weather['wind_speed'] * 1.94384:.0f}", "waves": f"{weather['wave_height']:.1f}"}
        if weather["label"] != old["label"]:
            self.note("warn", "The sea has changed: {sea}. Wind {wind} kn, waves {waves} m.", sea=weather["label"], **values)
        elif abs(weather["wind_speed"] - old["wind_speed"]) > 1 or abs(weather["wave_height"] - old["wave_height"]) > 0.2:
            self.note("info", "Weather updated. Wind {wind} kn, waves {waves} m.", **values)
        self.warn_limits()

    # ------------------------------------------------------------ geography
    def to_geo(self, x, y):
        east = (x - GRID / 2) * CELL_M + self.world.frame_shift_m[0, 0]
        north = (y - GRID / 2) * CELL_M + self.world.frame_shift_m[0, 1]
        return (round(self.lat + north / M_PER_DEG, 6),
                round(self.lng + east / (M_PER_DEG * math.cos(math.radians(self.lat))), 6))

    def to_cell(self, lat, lng):
        north = (lat - self.lat) * M_PER_DEG - self.world.frame_shift_m[0, 1]
        east = (lng - self.lng) * M_PER_DEG * math.cos(math.radians(self.lat)) - self.world.frame_shift_m[0, 0]
        return np.array([east, north]) / CELL_M + GRID / 2

    # --------------------------------------------------------------- orders
    def order(self, agent, lat=None, lng=None):
        """Send one vehicle to a position, or hand it back to the search plan."""
        if agent not in AGENTS:
            raise MissionError("Unknown vehicle.")
        a = AGENTS.index(agent)
        if not self.world.alive[0, a]:
            raise MissionError("{who} is out of service.", who=NAMES[a])
        if lat is None:
            if self.safety.recalled[0, a] or self.orders.pop(a, None):
                self.safety.recalled[0, a] = False
                self.note("order", "{who} returned to the search plan.", a)
                self.say(None, "{who}, return to the search plan.", who=NAMES[a])
                self.say(a, "Understood, back to the search plan.")
            return
        c = self.to_cell(lat, lng)
        if not ((c >= 0) & (c <= GRID)).all():
            raise MissionError("That position is outside the search area.")
        if self.safety.returning[0, a]:
            raise MissionError("{who} must fly back now. Its battery only covers the way back.", who=NAMES[a])
        self.safety.recalled[0, a] = False
        self.orders[a] = (lat, lng)
        where = f"{degrees(lat, 'NS', 2)} {degrees(lng, 'EW', 3)}"
        self.note("order", "{who} ordered to {where}.", a, where=where)
        self.say(None, "{who}, go to {where}.", who=NAMES[a], where=where)
        self.say(a, "Understood, going to {where}.", where=where)

    # ----------------------------------------------------------------- time
    @property
    def seconds(self):
        return int(self.world.t[0] * STEP_S)

    @property
    def finished(self):
        return self.stage in ("rescued", "ended", "stopped")

    def note(self, kind, key, agent=None, **p):
        """Write to the log. `alarm` and `warn` entries wait for an operator to acknowledge them."""
        if agent is not None:
            p = {"who": NAMES[agent], **p}
        self.log.append({"t": self.seconds, "kind": kind, "text": key.format(**p), "key": key, "p": p,
                         "agent": None if agent is None else AGENTS[agent]})

    def say(self, sender, key, **p):
        """A radio message to everyone, from a vehicle or (None) from the control room."""
        missed = [] if sender is None else [
            AGENTS[j] for j in range(5) if self.world.alive[0, j] and not self.world.link_ok[0, sender, j]]
        self.radio.append({"t": self.seconds, "from": "control" if sender is None else AGENTS[sender],
                           "text": key.format(**p), "key": key, "p": p, "missed": missed})

    def where(self, a):
        lat, lng = self.to_geo(*self.world.pos[0, a])
        return f"{degrees(lat, 'NS', 2)} {degrees(lng, 'EW', 3)}"

    def talk(self, before):
        """Radio traffic of the last step: sightings, boats answering, routine reports, lost contact."""
        w, step = self.world, int(self.world.t[0])
        for a in range(5):
            if not w.alive[0, a]:
                continue
            if UAV[a] and self.saw[a] == self.seconds:
                lat, lng = self.offset((w.fix[0, a] - GRID / 2) * CELL_M + w.frame_shift_m[0]).values()
                spot = f"{degrees(lat, 'NS', 2)} {degrees(lng, 'EW', 3)}"
                if not any(m["from"] == AGENTS[a] and "{spot}" in m["key"] and m["t"] > self.seconds - 60
                           for m in self.radio[-40:]):
                    self.say(a, "Person in sight at {spot}.", spot=spot)
            elif BOAT[a] and before[a] < 0 <= w.fix_t[0, a]:
                self.say(a, "Position received. On our way.")
            elif step % 12 == 2 * a:
                self.say(a, "At {where}, battery {battery}%. {task}.", where=self.where(a),
                         battery=round(100 * float(w.battery[0, a])), task=self._task(a))
            silent = (step - np.delete(w.seen_t[0, :, a], a).max()) * STEP_S
            if silent >= 60 and ("silent", a) not in self.alerts:
                self.alerts.add(("silent", a))
                self.note("warn", "No radio contact with {who} for a minute.", a)
            elif silent == 0 and ("silent", a) in self.alerts:
                self.alerts.discard(("silent", a))
                self.note("info", "Radio contact with {who} is back.", a)

    def step(self):
        if self.finished:
            return
        w = self.world
        away = self.safety.returning | self.safety.recalled | np.isin(np.arange(5), list(self.orders))
        act, watching = keep_in_sight(w, self.search.act(w), away)
        self.watching = watching[0]
        for a, (lat, lng) in self.orders.items():
            act[0, a] = steer(self.to_cell(lat, lng) - w.pos[0, a])
        alive, before, going = w.alive[0].copy(), w.fix_t[0].copy(), self.safety.returning[0].copy()
        act = self.safety.check(w, act)
        w.step(act)
        self.actions = act
        seen = [w.fix[0, a] for a in np.flatnonzero(UAV) if w.fix_t[0, a] == w.t[0]]
        for a in np.flatnonzero(UAV):
            if w.spotted[0, a]:
                self.saw[a] = self.seconds
        if seen:
            at = (np.mean(seen, 0) - GRID / 2) * CELL_M + w.frame_shift_m[0]
            self.sightings.append((self.seconds, at))
        for a in range(5):
            if act[0, a] < 8:
                self.heading[a] = int(act[0, a]) * 45
            if self.safety.returning[0, a] and not going[a]:
                self.orders.pop(a, None)
                self.note("warn", "{who} is flying back while its battery still covers the way." if w.battery[0, a] < 0.5
                          else "{who} lost radio contact and is flying back.", a)
            if alive[a] and self.safety.landed[0, a]:
                self.note("info", "{who} is back at its launch point.", a)
            elif alive[a] and not w.alive[0, a]:
                flat = w.battery[0, a] <= 0
                self.orders.pop(a, None)
                self.note("alarm", "{who} ran out of battery and is out of service." if flat else
                          "{who} stopped responding and is out of service.", a)
            elif w.alive[0, a] and w.battery[0, a] < 0.2 and ("battery", a) not in self.alerts:
                self.alerts.add(("battery", a))
                self.note("alarm", "{who} is below 20% battery.", a)
        if self.stage == "searching" and w.detected_at[0] >= 0:
            self.stage = "found"
            a = int(np.argmax(w.fix_t[0]))
            self.note("alarm", "{who} found the person after {time}.", a, time=clock(self.seconds))
        if self.stage == "found" and self.sightings:
            unseen = self.seconds - self.sightings[-1][0]
            if unseen >= 60 and "unseen" not in self.alerts:
                self.alerts.add("unseen")
                self.note("warn", "The person has been out of sight for a minute. The drones are searching around the last position.")
            elif unseen == 0 and "unseen" in self.alerts:
                self.alerts.discard("unseen")
                self.note("info", "The person is in sight again.")
        for a in np.flatnonzero(BOAT):
            if before[a] < 0 <= w.fix_t[0, a]:
                self.note("info", "{who} received the position and is on its way.", int(a))
        self.quality = np.where(w.alive[0][:, None] & w.alive[0], 0.85 * self.quality + 0.15 * w.link_ok[0], 0)
        self.talk(before)
        if w.rescued_at[0] >= 0:
            self.stage = "rescued"
            a = 3 + int(np.argmin(np.linalg.norm(w.pos[0, 3:] - w.person[0], axis=-1)))
            self.note("success", "{who} recovered the person after {time}.", a, time=clock(self.seconds))
            self.say(a, "Person on board. Heading home.")
        elif w.done[0]:
            self.stage = "ended"
            self.note("alarm", "Time limit reached. The person was not recovered." if w.t[0] >= MAX_STEPS
                      else "Too few vehicles left to continue. The person was not recovered.")
        elif w.t[0] % 6 == 0 and "coast" not in self.alerts:
            k = np.linspace(0, GRID, 7)
            if self.ashore(np.stack(np.meshgrid(k, k), -1).reshape(-1, 2)).any():
                self.alerts.add("coast")
                self.note("warn", "The search area has drifted to the coast. The boats keep off the land.")

    # ---------------------------------------------------------------- drift
    def drift(self):
        """Best drift estimate: the formula, corrected once drones have followed the person."""
        x, v = self.weather, self.world.frame_v[0]
        var = formula_variance(x["wind_speed"], x["current_speed"],
                               stokes_speed(x["wave_height"], x.get("wave_period", 6)))
        recent = [s for s in self.sightings if s[0] > self.seconds - 900]
        if len(recent) >= 6 and recent[-1][0] - recent[0][0] >= 60:
            v, var = blend(v, var, *observed_velocity(*zip(*recent)))
        return v, var

    def offset(self, metres):
        return {"lat": round(float(self.lat + metres[1] / M_PER_DEG), 6),
                "lng": round(float(self.lng + metres[0] / (M_PER_DEG * math.cos(math.radians(self.lat)))), 6)}

    # ------------------------------------------------------------- snapshot
    def _task(self, a):
        w = self.world
        if self.safety.landed[0, a]:
            return "Back at its launch point"
        if not w.alive[0, a]:
            return "Out of service"
        if self.stage == "rescued":
            return "Holding"
        if self.safety.returning[0, a] or self.safety.recalled[0, a]:
            return "Flying back"
        if a in self.orders:
            return "Following your order"
        if w.fix_t[0, a] >= 0:
            if BOAT[a]:
                return "On its way to the person"
            near = np.linalg.norm(w.fix[0, a] - w.pos[0, a]) < 3
            if not self.watching[a] and not (near and w.fix_t[0, a] == w.t[0]):
                return "Standing by" if self.actions[0, a] == 8 else "Searching"
            return "Tracking the person" if near else "Flying to the person"
        if BOAT[a]:
            return "Standing by"
        return "Searching"

    def snapshot(self):
        w = self.world
        sighted = w.fix_t[0] >= 0
        v, var = self.drift()
        person = None
        if self.sightings:
            t, at = self.sightings[-1]
            age = self.seconds - t
            person = {"age_s": age, **self.offset(at + v * age), "forecast": [
                {"min": m, **self.offset(at + v * (age + m * 60)),
                 "radius_m": round(float(radius_90(var, age + m * 60)))} for m in (0, 1, 2, 5, 10)]}
        heard = w.seen_t[0] - 10_000 * np.eye(5, dtype=int)
        agents = []
        for a in range(5):
            i = int(np.argmax(heard[:, a]))
            lat, lng = self.to_geo(*w.seen_pos[0, i, a])
            eta = None
            if BOAT[a] and sighted[a] and w.alive[0, a] and self.stage == "found":
                d = np.linalg.norm(w.fix[0, a] - w.pos[0, a])
                eta = int(max(d - 1, 0) / max(w._speed[0, a], 0.1) * STEP_S)
            agents.append({"id": AGENTS[a], "name": NAMES[a], "role": ROLES[a], "lat": lat, "lng": lng,
                           "heading": self.heading[a], "battery": round(100 * float(w.battery[0, a])),
                           "in_service": bool(w.alive[0, a]), "landed": bool(self.safety.landed[0, a]),
                           "recalled": bool(self.safety.recalled[0, a]), "height_m": HEIGHT_M[a], "task": self._task(a),
                           "silent_s": int((w.t[0] - heard[i, a]) * STEP_S), "eta_s": eta,
                           "ordered_to": self.orders.get(a),
                           "saw_s": None if self.saw[a] is None else self.seconds - self.saw[a],
                           "sight_m": round(float(w._sight[0, a]) * CELL_M)})
        return {
            "stage": self.stage, "t": self.seconds, "limit_s": int(MAX_STEPS * STEP_S),
            "method": self.method, "agents": agents, "person": person,
            "area": [self.to_geo(0, 0), self.to_geo(GRID, 0), self.to_geo(GRID, GRID), self.to_geo(0, GRID)],
            "searched": "".join(map(str, np.clip((1 - w.miss[0].T) * 10, 0, 9).astype(int).ravel())),
            "searched_pct": round(100 * float(1 - w.miss[0].mean()), 1),
            "drift": {"speed": round(float(np.hypot(*v)), 2),
                      "towards": round(math.degrees(math.atan2(v[0], v[1])) % 360)},
            "truth": self.to_geo(*w.person[0]),
            # Radio link between every pair: share of recent messages heard, and whether the last one was.
            "links": [[i, j, round(100 * float(self.quality[i, j])), int(w.link_ok[0, i, j] and w.alive[0, i] and w.alive[0, j])]
                      for i in range(5) for j in range(i + 1, 5)],
            "radio": [m for m in self.radio if m["t"] == self.seconds],
        }

    def summary(self):
        w = self.world
        s = lambda k: int(k * STEP_S) if k >= 0 else None
        return {"stage": self.stage, "found_s": s(w.detected_at[0]), "rescued_s": s(w.rescued_at[0]),
                "searched_pct": round(100 * float(1 - w.miss[0].mean()), 1)}

    def run(self):
        """Play to the end and return every frame."""
        frames = [self.snapshot()]
        while not self.finished:
            self.step()
            frames.append(self.snapshot())
        return frames
