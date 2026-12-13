"""Fixed safety rules between the search method and the vehicles.

The search method, or an operator, proposes a move for every vehicle. These
rules have the last word. They need no training and work the same for every
search method:

1. Battery: a drone flies back while it can still reach its launch point with a reserve.
2. Lost radio: after two minutes without hearing anyone, a vehicle goes to where it last
   heard a teammate. After five, a drone flies back.
3. Distance: the two boats never come closer than 50 m to each other, and never go ashore.
   The drones cannot meet because each one keeps its own height.

`keep_in_sight` comes before them: it makes two drones stay with the person once found.
"""
import numpy as np

from sar_world import BOAT, DIRECTIONS, HOLD, N_AGENTS, START, STEP_S, UAV, steer

RESERVE = 0.15                  # battery that must be left on landing
LOST_S, GIVE_UP_S = 120, 300
BOAT_GAP = 0.5                  # cells, 50 m
HEIGHT_M = (120, 100, 60, 0, 0)
LOOK_AROUND = 2                 # steps without seeing the person before searching around
WATCHERS = 2                    # drones that stay with the person once found
MAX_WIND, MAX_WAVE = 15.0, 4.0  # m/s for the drones, m for the boats: warn the operator


def keep_in_sight(world, proposed, away=False):
    """Once a drone knows where the person is, the two nearest drones go there and stay.

    The second one covers for the first if waves hide the person or it has to leave. Each
    drone decides alone, from its own fix and where it last heard the others. Drones that
    are `away` (ordered elsewhere, flying back) do not count. Returns the moves and who watches.
    """
    act, drones = np.array(proposed), np.flatnonzero(UAV)
    away = np.broadcast_to(away, act.shape) | ~world.alive
    watching = np.zeros(act.shape, bool)
    for a in drones:
        to_fix = world.fix[:, a] - world.pos[:, a]
        far = np.linalg.norm(to_fix, axis=-1)
        nearer = np.zeros(world.n, int)
        for b in drones[drones != a]:
            theirs = np.linalg.norm(world.seen_pos[:, a, b] - world.fix[:, a], axis=-1)
            recent = world.t - world.seen_t[:, a, b] <= LOST_S / STEP_S
            nearer += recent & ~away[:, b] & ((theirs < far) | ((theirs == far) & (b < a)))
        on = watching[:, a] = (world.fix_t[:, a] >= 0) & ~away[:, a] & (nearer < WATCHERS)
        sight = world._sight[:, a]
        # Not seen for a while: look around the last position instead of hovering over it.
        lost, turn = world.t - world.fix_t[:, a], (world.t + 4 * a) % 8
        around = DIRECTIONS[turn] * (np.clip(0.1 * lost, 0, 1.5) * np.maximum(sight, 0.5))[:, None]
        goal = np.where((lost >= LOOK_AROUND)[:, None], to_fix + around, to_fix)
        there = (lost < LOOK_AROUND) & (far < np.maximum(0.6 * sight, 0.5))
        act[:, a] = np.where(on, np.where(there, HOLD, steer(goal)), act[:, a])
    # The third drone waits in reserve, and searches again if the person stays lost.
    spare = UAV & ~watching & ~away & (world.fix_t >= 0) & (world.t[:, None] - world.fix_t < LOST_S / STEP_S)
    return np.where(spare, HOLD, act), watching


def _closest(a0, a1, b0, b1):
    """Smallest distance between two vehicles that both move during one step. (n, 2) each."""
    p, v = a0 - b0, (a1 - a0) - (b1 - b0)
    u = np.clip(-(p * v).sum(-1) / np.maximum((v * v).sum(-1), 1e-9), 0, 1)
    return np.linalg.norm(p + u[:, None] * v, axis=-1)


class Safety:
    def __init__(self, world, ashore=None):
        """`ashore(points)` tells which points, in cells, are on land."""
        self.ashore = ashore
        self.recalled = np.zeros((world.n, N_AGENTS), bool)      # by the operator
        self.returning = np.zeros((world.n, N_AGENTS), bool)     # by rule 1 or 2
        self.landed = np.zeros((world.n, N_AGENTS), bool)

    def needed(self, world):
        """Battery each drone needs to get back and still have the reserve."""
        steps = np.linalg.norm(START - world.pos, axis=-1) / np.maximum(world._speed, 1e-6) + 1
        return steps / 360 * (1 + 0.03 * world.sc["wind"][:, None]) + RESERVE

    def check(self, world, proposed):
        act, flying = np.array(proposed), world.alive & UAV
        self.returning |= flying & (world.battery <= self.needed(world))

        heard = world.seen_t - 10 ** 6 * np.eye(N_AGENTS, dtype=int)
        silent = (world.t[:, None] - heard.max(2)) * STEP_S
        self.returning |= flying & (silent >= GIVE_UP_S)
        mate = np.take_along_axis(world.seen_pos, heard.argmax(2)[..., None, None], 2)[:, :, 0]
        act = np.where(silent >= LOST_S, steer(mate - world.pos), act)

        back = flying & (self.returning | self.recalled)
        way = START - world.pos
        there = back & (np.linalg.norm(way, axis=-1) <= np.maximum(world._speed, 0.5))
        act = np.where(back, steer(way), act)
        self.landed |= there
        world.pos = np.where(there[..., None], START, world.pos)
        world.alive &= ~there
        return self._keep_apart(world, act)

    def _keep_apart(self, world, act):
        """The boat closer to its target has right of way. The other takes the nearest safe heading."""
        boats, n, rows = np.flatnonzero(BOAT), world.n, np.arange(world.n)

        def end(b, a):
            move = DIRECTIONS[a] * world._speed[rows, b, None] + np.where((a == HOLD)[:, None], 0, world._carry[rows, b])
            return np.where(world.alive[rows, b, None], np.clip(world.pos[rows, b] + move, 0, 30), world.pos[rows, b])

        gap = np.where(world.fix_t[:, boats] >= 0, np.linalg.norm(world.fix[:, boats] - world.pos[:, boats], axis=-1), 99)
        first = boats[gap.argmin(1)]
        second = boats.sum() - first
        for b, other in ((first, None), (second, first)):
            wish = act[rows, b]
            options = np.repeat(np.arange(9)[None], n, 0)
            score = np.where(wish[:, None] == HOLD, options == HOLD, (DIRECTIONS[wish][:, None] * DIRECTIONS).sum(-1))
            score = score + (options == wish[:, None])
            for k in range(9):
                to = end(b, options[:, k])
                if other is not None:
                    now = np.linalg.norm(world.pos[rows, b] - world.pos[rows, other], axis=-1)
                    close = _closest(world.pos[rows, b], to, world.pos[rows, other], end(other, act[rows, other]))
                    # Already too close: anything that does not bring them nearer is fine.
                    score[:, k] -= 10 * (close < np.minimum(BOAT_GAP, now - 1e-6))
                if self.ashore is not None:
                    score[:, k] -= 100 * self.ashore(to)
            act[rows, b] = np.where(world.alive[rows, b], score.argmax(1), act[rows, b])
        return act


class WithSafety:
    """Any search method with every rule on top, as the dashboard flies it. For scoring."""

    def __init__(self, search):
        self.search = search

    def reset(self, world, idx=None):
        self.search.reset(world)
        self.rules = Safety(world)

    def act(self, world):
        act, _ = keep_in_sight(world, self.search.act(world), self.rules.returning)
        return self.rules.check(world, act)
