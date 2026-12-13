"""The trained search policy: three small networks, run with numpy alone."""
import numpy as np

from sar_world import HOLD, N_AGENTS, OBS_DIM, ROLES


class LearnedSearch:
    """`path` is an .npz file with the layers of the scout, spotter and rescuer networks."""

    def __init__(self, path):
        with np.load(path, allow_pickle=False) as f:
            self.nets = {r: [(f[f"{r}_w{k}"], f[f"{r}_b{k}"]) for k in range(3)] for r in set(ROLES)}
        if self.nets["scout"][0][0].shape[1] != OBS_DIM:
            raise ValueError("this model was made for a different version of the simulator")

    def reset(self, world, idx=None):
        pass

    def act(self, world):
        obs = world.observe()
        out = np.full((world.n, N_AGENTS), HOLD)
        for a, role in enumerate(ROLES):
            x = obs[:, a]
            for k, (w, b) in enumerate(self.nets[role]):
                x = x @ w.T + b
                if k < 2:
                    x = np.tanh(x)
            out[:, a] = x.argmax(1)
        return out
