"""Rule-based search: no learning, used as a baseline and when no model is installed.

Every rule sees only what the agent itself knows (its own position, its own
fix on the person, its own map), exactly like the trained policy.
"""
import numpy as np

from sar_world import GRID, HOLD, N_AGENTS, _CX, _CY, steer


def _lanes(x0, x1, spacing):
    """Back-and-forth track over x0..x1, repeated so the search never runs out."""
    ys = np.arange(min(spacing / 2, 2.0), GRID, spacing)
    track = []
    for k, y in enumerate(ys):
        ends = [(x0, y), (x1, y)]
        track += ends if k % 2 == 0 else ends[::-1]
    return np.array((track + track[::-1]) * 3)


class _Rules:
    def reset(self, world, idx=None):
        pass

    def respond(self, world, actions):
        """Once an agent knows where the person is: boats go, spotter tracks, scouts hold."""
        known = world.fix_t >= 0
        to_fix = steer(world.fix - world.pos)
        near = np.linalg.norm(world.fix - world.pos, axis=-1) < np.maximum(0.6 * world._sight, 0.5)
        actions[:, 3:] = np.where(known[:, 3:], to_fix[:, 3:], actions[:, 3:])
        for a in (0, 1, 2):
            actions[:, a] = np.where(known[:, a], np.where(near[:, a], HOLD, to_fix[:, a]),
                                     actions[:, a])
        return actions


class Sweep(_Rules):
    """Parallel lanes. drones=2 is the classic two-scout lawnmower; drones=3 adds the spotter."""

    def __init__(self, drones=3):
        self.drones = drones

    def reset(self, world, idx=None):
        if idx is None or not hasattr(self, "tracks"):
            self.tracks = [[None] * 3 for _ in range(world.n)]
            self.at = np.zeros((world.n, 3), int)
            idx = range(world.n)
        order = [0, 2, 1] if self.drones == 3 else [0, 1]
        width = GRID / len(order)
        for i in idx:
            for lane, a in enumerate(order):
                s = world._sight[i, a]
                pad = min(s * 0.5, width / 3)
                self.tracks[i][a] = _lanes(lane * width + pad, (lane + 1) * width - pad,
                                           float(np.clip(1.4 * s, 0.7, 7.0)))
            self.at[i] = 0

    def act(self, world):
        act = np.full((world.n, N_AGENTS), HOLD)
        target = np.tile(np.array([GRID / 2, GRID / 2]), (world.n, N_AGENTS, 1))
        target[:, 3], target[:, 4] = (GRID * 0.3, GRID / 2), (GRID * 0.7, GRID / 2)
        for i in range(world.n):
            for a in range(3):
                track = self.tracks[i][a]
                if track is None:
                    continue
                k = self.at[i, a]
                while k < len(track) - 1 and np.abs(track[k] - world.pos[i, a]).max() < 1.1:
                    k += 1
                self.at[i, a] = k
                target[i, a] = track[k]
        act[:] = steer(target - world.pos)
        return self.respond(world, act)


class Greedy(_Rules):
    """Each drone heads for nearby water it believes is unsearched, away from its teammates."""

    def act(self, world):
        act = np.full((world.n, N_AGENTS), HOLD)
        centre = np.array([[GRID * 0.3, GRID / 2], [GRID * 0.7, GRID / 2]])
        act[:, 3:] = steer(centre - world.pos[:, 3:])
        for a in range(3):
            d = np.hypot(_CX - world.pos[:, a, 0, None, None], _CY - world.pos[:, a, 1, None, None])
            value = world.known_miss[:, a] ** 2 / (d + 3.0)
            for b in range(3):
                if b != a:
                    q = world.seen_pos[:, a, b]
                    away = np.hypot(_CX - q[:, 0, None, None], _CY - q[:, 1, None, None])
                    value = value * np.clip(away / 8.0, 0.2, 1)
            best = value.reshape(world.n, -1).argmax(1)
            goal = np.stack([_CX.ravel()[best], _CY.ravel()[best]], -1)
            act[:, a] = steer(goal - world.pos[:, a])
        return self.respond(world, act)


class RandomWalk(_Rules):
    def __init__(self, seed=0):
        self.rng = np.random.default_rng(seed)

    def act(self, world):
        return self.rng.integers(0, 9, (world.n, N_AGENTS))
