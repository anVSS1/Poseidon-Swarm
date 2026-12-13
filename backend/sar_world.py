"""The search-and-rescue world: sea, person, fleet, sensors and radio.

One class simulates many missions at once (first axis of every array), so the
dashboard, with a single mission, and large evaluations run the same code.

Units: 1 cell = 100 m, 1 step = 10 s, search area 3 km x 3 km. x is east, y is
north. The search area moves with the *forecast* drift, as a rescue centre
moves its search datum. What remains is the part nobody can forecast, and that
is what makes the person hard to find.
"""
import math

import numpy as np

from drift import LEEWAY_RANGE, MEAN_LEEWAY, current_vector, drift_velocity, wind_vector

CELL_M = 100.0
STEP_S = 10.0
GRID = 30
MAX_STEPS = 240                     # 40 minutes

AGENTS = ("scout_1", "scout_2", "spotter_1", "rescuer_1", "rescuer_2")
ROLES = ("scout", "scout", "spotter", "rescuer", "rescuer")
N_AGENTS = 5
UAV = np.array([True, True, True, False, False])
BOAT = ~UAV
SPEED = np.array([20.0, 20.0, 15.0, 15.0, 15.0]) * STEP_S / CELL_M     # cells per step
# How far to each side a swimmer can be seen in perfect conditions, in cells. A camera
# at 120 m altitude with an 84 degree lens covers about 110 m to each side looking
# straight down, and roughly 200 m with the gimbal sweeping. The spotter flies lower.
SIGHT = np.array([2.0, 2.0, 1.5, 0.0, 0.0])
START = np.array([[2.0, 2.0], [28.0, 2.0], [15.0, 2.0], [5.0, 28.0], [25.0, 28.0]])
RESCUE_RADIUS = 1.0
RADIO_RANGE = 25.0

_D = np.array([[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 0]], float)
DIRECTIONS = _D / np.maximum(np.linalg.norm(_D, axis=1, keepdims=True), 1)   # N, NE, E ... NW, hold
HOLD = 8
OBS_DIM = 74

_CENTRES = np.arange(GRID) + 0.5
_CX, _CY = np.meshgrid(_CENTRES, _CENTRES, indexing="ij")


def steer(delta):
    """Compass action that best points along `delta` (..., 2); hold when already there."""
    delta = np.asarray(delta, float)
    best = np.argmax(delta @ DIRECTIONS[:8].T, axis=-1)
    return np.where(np.linalg.norm(delta, axis=-1) < 0.5, HOLD, best)


def sight_factor(wind, wave, visibility_km):
    """How much sea state shortens the distance at which a swimmer is seen.

    Same idea as the weather correction factors in the IAMSAR manual (1 in calm
    water, 0.5, then 0.25 for small targets), interpolated smoothly.
    """
    f_wind = np.interp(wind, [7.5, 11.0, 16.0], [1.0, 0.5, 0.25])
    f_wave = np.interp(wave, [1.0, 2.25, 4.0], [1.0, 0.5, 0.25])
    return np.minimum(f_wind, f_wave) * np.clip(np.asarray(visibility_km) / 2.0, 0.2, 1.0)


def _segment_distance(a, b, px, py):
    """Distance from points to the segments a->b. a, b: (M, 2); px, py broadcast to (M, ...)."""
    extra = (None,) * (np.ndim(px) - 1)
    ab = b - a
    ax, ay = a[:, 0][(slice(None),) + extra], a[:, 1][(slice(None),) + extra]
    bx, by = ab[:, 0][(slice(None),) + extra], ab[:, 1][(slice(None),) + extra]
    t = np.clip(((px - ax) * bx + (py - ay) * by) / np.maximum(bx * bx + by * by, 1e-9), 0, 1)
    return np.hypot(px - ax - t * bx, py - ay - t * by)


class SARWorld:
    def __init__(self, n=1, seed=0, perfect_radio=False):
        self.n = n
        self.rng = np.random.default_rng(seed)
        self.perfect_radio = perfect_radio
        self.sc = {}
        z = lambda *s, **k: np.zeros((n, *s), **k)
        self.pos, self.battery = z(N_AGENTS, 2), z(N_AGENTS)
        self.alive = z(N_AGENTS, dtype=bool)
        self.person, self.person_slip = z(2), z(2)
        self.frame_v = z(2)
        self.frame_shift_m = z(2)                        # how far the search area has moved
        self.t = z(dtype=int)
        self.detected_at, self.rescued_at = z(dtype=int) - 1, z(dtype=int) - 1
        self.miss = np.ones((n, GRID, GRID))             # chance a person here was missed so far
        self.known_miss = np.ones((n, N_AGENTS, GRID, GRID))   # the same, as each agent knows it
        self.fix, self.fix_t = z(N_AGENTS, 2), z(N_AGENTS, dtype=int) - 1
        self.seen_pos, self.seen_t = z(N_AGENTS, N_AGENTS, 2), z(N_AGENTS, N_AGENTS, dtype=int)
        self.effort, self.wasted = z(), z()
        self._luck = z(4)
        self._carry, self._speed, self._sight = z(N_AGENTS, 2), z(N_AGENTS), z(N_AGENTS)
        self.spotted = z(N_AGENTS, dtype=bool)           # which drones saw the person in the last step
        self.link_ok = np.ones((n, N_AGENTS, N_AGENTS), bool)  # who heard whom in the last step

    # ---------------------------------------------------------------- setup
    def reset(self, scenarios, idx=None):
        """Start missions. `scenarios` is a dict of arrays, one entry per mission in idx."""
        idx = np.arange(self.n) if idx is None else np.asarray(idx)
        m = len(idx)
        if not self.sc:
            self.sc = {k: np.zeros((self.n, *np.shape(v)[1:])) for k, v in scenarios.items()}
        for k, v in scenarios.items():
            self.sc[k][idx] = v
        r = self.rng
        # What nobody at the rescue centre can know: the angle at which this person drifts
        # off the wind, the error in the current forecast, their leeway, their depth.
        self._luck[idx] = np.stack([r.uniform(-0.5, 0.5, m), r.normal(0, 0.2, m),
                                    r.uniform(*LEEWAY_RANGE, m), r.uniform(0.8, 1.2, m)], -1)
        self._apply_weather(idx)
        self.person[idx] = r.uniform(2, GRID - 2, (m, 2))
        self.pos[idx], self.battery[idx], self.alive[idx] = START, 1.0, True
        self.frame_shift_m[idx] = 0
        self.t[idx] = 0
        self.detected_at[idx] = self.rescued_at[idx] = -1
        self.miss[idx] = 1
        self.known_miss[idx] = 1
        self.fix[idx], self.fix_t[idx] = 0, -1
        self.seen_pos[idx], self.seen_t[idx] = START[None], 0
        self.effort[idx] = self.wasted[idx] = 0

    def change_weather(self, scenarios):
        """New wind, waves or current while missions are running."""
        for k, v in scenarios.items():
            self.sc[k][:] = v
        self._apply_weather(np.arange(self.n))

    def _apply_weather(self, idx):
        """Drift, vehicle speed and sight that follow from the sea state."""
        s, m = {k: v[idx] for k, v in self.sc.items()}, len(idx)
        angle, current_error, leeway, depth = self._luck[idx].T
        wind = wind_vector(s["wind"], s["wind_from"])
        current = current_vector(s["current"], s["current_to"])
        self.frame_v[idx] = drift_velocity(wind, current, s["wave"], s["period"],
                                           np.full(m, MEAN_LEEWAY), np.ones(m))
        turn = lambda v, a: np.stack([v[:, 0] * np.cos(a) - v[:, 1] * np.sin(a),
                                      v[:, 0] * np.sin(a) + v[:, 1] * np.cos(a)], -1)
        true_v = drift_velocity(turn(wind, angle), turn(current, current_error), s["wave"], s["period"],
                                leeway, depth)
        self.person_slip[idx] = (true_v - self.frame_v[idx]) * STEP_S / CELL_M
        # Boats float in the current; drones do not.
        current_rel = (current - self.frame_v[idx]) * STEP_S / CELL_M
        self._carry[idx] = np.where(BOAT[None, :, None], current_rel[:, None],
                                    (-self.frame_v[idx] * STEP_S / CELL_M)[:, None])
        wind_s, wave = np.asarray(s["wind"])[:, None], np.asarray(s["wave"])[:, None]
        self._speed[idx] = SPEED * np.where(UAV, np.clip(1 - 0.02 * wind_s, 0.5, 1),
                                            np.clip(1 - 0.12 * wave, 0.35, 1))
        self._sight[idx] = SIGHT * sight_factor(s["wind"], s["wave"], s["visibility"])[:, None]

    # ----------------------------------------------------------------- step
    @property
    def done(self):
        no_eyes = ~self.alive[:, UAV].any(1) & (self.detected_at < 0)
        no_boats = ~self.alive[:, BOAT].any(1)
        return (self.rescued_at >= 0) | (self.t >= MAX_STEPS) | no_eyes | no_boats

    def step(self, actions):
        """Advance every mission by 10 s. Returns the cells newly searched, per agent."""
        n, r = self.n, self.rng
        actions = np.where(self.alive, actions, HOLD)
        self.t += 1
        self.frame_shift_m += self.frame_v * STEP_S
        self.person = np.clip(self.person + self.person_slip
                              + r.normal(0, 0.055, (n, 2)), 0, GRID)

        before = self.pos.copy()
        move = DIRECTIONS[actions] * self._speed[..., None]
        # Vehicles correct for the moving search area when holding station.
        carry = np.where((actions == HOLD)[..., None], 0, self._carry)
        self.pos = np.where(self.alive[..., None], np.clip(self.pos + move + carry, 0, GRID), self.pos)

        wind = self.sc["wind"][:, None]
        drain = np.where(UAV, 1 / 360 * (1 + 0.03 * wind), 1 / 900) * np.where(actions == HOLD, 0.8, 1)
        self.battery = np.where(self.alive, np.maximum(self.battery - drain, 0), self.battery)
        p_fail = 1 - (1 - self.sc["failure"][:, None]) ** (1 / MAX_STEPS)
        self.alive &= (self.battery > 0) & (r.random((n, N_AGENTS)) >= p_fail)

        new = np.zeros((n, N_AGENTS))
        decay = 0.997                                      # old searches slowly lose value
        self.miss = 1 - (1 - self.miss) * decay
        self.known_miss = 1 - (1 - self.known_miss) * decay
        for a in np.flatnonzero(UAV):
            sight = np.maximum(self._sight[:, a], 1e-6)
            live = self.alive[:, a]
            d = _segment_distance(before[:, a], self.pos[:, a], _CX[None], _CY[None])
            p = 0.8 * np.clip(1 - (d / sight[:, None, None]) ** 2, 0, 1) * live[:, None, None]
            new[:, a] = (self.miss * p).sum((1, 2))
            self.effort += p.sum((1, 2))
            self.wasted += ((1 - self.miss) * p).sum((1, 2))
            self.miss = self.miss * (1 - p)
            self.known_miss[:, a] *= 1 - p
            dp = _segment_distance(before[:, a], self.pos[:, a],
                                   self.person[:, 0], self.person[:, 1])
            seen = live & (r.random(n) < 0.8 * np.clip(1 - (dp / sight) ** 2, 0, 1))
            self.spotted[:, a] = seen
            noise = np.where(self.fix_t[:, a] >= 0, 0.2, 0.5)[:, None]
            sighting = np.clip(self.person + r.normal(0, 1, (n, 2)) * noise, 0, GRID)
            self.fix[:, a] = np.where(seen[:, None], sighting, self.fix[:, a])
            self.fix_t[:, a] = np.where(seen, self.t, self.fix_t[:, a])
            self.detected_at = np.where(seen & (self.detected_at < 0), self.t, self.detected_at)

        self._radio()
        # A boat only picks someone up if its crew has been told where to look.
        close = np.linalg.norm(self.pos - self.person[:, None], axis=-1) <= RESCUE_RADIUS
        got = (close & BOAT & self.alive & (self.fix_t >= 0)).any(1)
        self.rescued_at = np.where(got & (self.rescued_at < 0), self.t, self.rescued_at)
        return new

    def _radio(self):
        """Share positions, sightings and searched areas over a lossy link."""
        n = self.n
        d = np.linalg.norm(self.pos[:, :, None] - self.pos[:, None], axis=-1)
        loss = np.clip(self.sc["loss"][:, None, None] + 0.5 * (d / RADIO_RANGE) ** 2, 0, 0.95)
        u = self.rng.random((n, N_AGENTS, N_AGENTS))
        u = np.triu(u, 1)
        ok = (u + u.transpose(0, 2, 1)) >= loss
        if self.perfect_radio:
            ok[:] = True
        ok &= self.alive[:, :, None] & self.alive[:, None]
        ok[:, np.arange(N_AGENTS), np.arange(N_AGENTS)] = True
        self.link_ok = ok
        fix, fix_t, miss = self.fix.copy(), self.fix_t.copy(), self.known_miss.copy()
        for i in range(N_AGENTS):
            self.seen_pos[:, i] = np.where(ok[:, i, :, None], self.pos, self.seen_pos[:, i])
            self.seen_t[:, i] = np.where(ok[:, i], self.t[:, None], self.seen_t[:, i])
            age = np.where(ok[:, i], fix_t, -1)
            j = age.argmax(1)
            newer = age.max(1) > self.fix_t[:, i]
            self.fix[:, i] = np.where(newer[:, None], fix[np.arange(n), j], self.fix[:, i])
            self.fix_t[:, i] = np.where(newer, age.max(1), self.fix_t[:, i])
            for k in range(N_AGENTS):
                if k != i:
                    got = ok[:, i, k]
                    self.known_miss[got, i] = np.minimum(self.known_miss[got, i], miss[got, k])

    # -------------------------------------------------------------- sensing
    def observe(self):
        """What each agent knows, as (n, 5, OBS_DIM) numbers of roughly unit size."""
        n, g = self.n, float(GRID)
        o = np.zeros((n, N_AGENTS, OBS_DIM), np.float32)
        o[..., 0:2] = 2 * self.pos / g - 1
        o[..., 2] = 2 * self.battery - 1
        o[..., 3] = (1 - 2 * self.t / MAX_STEPS)[:, None]
        o[..., 4] = np.array([-1, 1, 0, -1, 1])
        known = self.fix_t >= 0
        delta = np.where(known[..., None], self.fix - self.pos, 0)
        o[..., 5] = np.where(known, 1, -1)
        # Direction and distance apart, so the direction stays clear at close range.
        far = np.linalg.norm(delta, axis=-1)
        o[..., 6:8] = delta / np.maximum(far, 0.5)[..., None]
        o[..., 8] = far / g
        o[..., 9] = np.where(known, np.minimum((self.t[:, None] - self.fix_t) / 30, 1), 0)
        sc = self.sc
        wf, ct = np.radians(sc["wind_from"]), np.radians(sc["current_to"])
        env = np.stack([sc["wind"] / 10 - 1, np.sin(wf), np.cos(wf), sc["wave"] / 2 - 1,
                        self._sight[:, 0] - 1, sc["current"] - 0.5, np.sin(ct), np.cos(ct)], -1)
        o[..., 10:18] = env[:, None]
        for i in range(N_AGENTS):
            mates = [j for j in range(N_AGENTS) if j != i]
            rel = (self.seen_pos[:, i, mates] - self.pos[:, i, None]) / g
            age = np.minimum((self.t[:, None] - self.seen_t[:, i, mates]) / 30, 1)
            o[:, i, 18:30] = np.concatenate([rel, age[..., None]], -1).reshape(n, 12)
        coarse = self.known_miss.reshape(n, N_AGENTS, 6, 5, 6, 5).mean((3, 5))
        o[..., 30:66] = 2 * coarse.reshape(n, N_AGENTS, 36) - 1
        o[..., 66:74] = 2 * self.lookahead() - 1
        return o

    def lookahead(self, reach=(1.5, 3.5, 5.5)):
        """Share of unsearched water ahead in each of the 8 directions, as known by the agent."""
        out = np.zeros((self.n, N_AGENTS, 8))
        b, a = np.arange(self.n)[:, None, None], np.arange(N_AGENTS)[None, :, None]
        for d in reach:
            p = self.pos[:, :, None] + DIRECTIONS[:8] * d
            inside = ((p >= 0) & (p < GRID)).all(-1)
            c = np.clip(p.astype(int), 0, GRID - 1)
            out += np.where(inside, self.known_miss[b, a, c[..., 0], c[..., 1]], 0)
        return out / len(reach)

    # -------------------------------------------------------------- results
    def results(self):
        return {"detected": self.detected_at >= 0, "rescued": self.rescued_at >= 0,
                "detect_step": self.detected_at.copy(), "rescue_step": self.rescued_at.copy(),
                "searched": 1 - self.miss.mean((1, 2)),
                "overlap": self.wasted / np.maximum(self.effort, 1e-9)}
