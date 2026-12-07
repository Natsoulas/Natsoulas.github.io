"""Solve both LCVX problems from github.com/Natsoulas/lcvx-pdg and write data/lcvx-trajectory.json
for the landing visualization. Usage: python3 tools/export_lcvx_trajectory.py /path/to/lcvx-pdg"""
import json, sys
from pathlib import Path
import numpy as np

repo = Path(sys.argv[1] if len(sys.argv) > 1 else '../lcvx-pdg').resolve()
sys.path.insert(0, str(repo))
from src.system_parameters import SystemParameters  # noqa: E402
from src.solver import PoweredDescentGuidance  # noqa: E402

p = SystemParameters()
solver = PoweredDescentGuidance(p)

def pack(x, u, z, label):
    m = np.exp(z.value[0])
    acc = u.value  # thrust acceleration [m/s^2], frame: x = altitude, y/z = horizontal
    return {
        'label': label,
        'r': np.round(x.value[:3].T, 3).tolist(),
        'v': np.round(x.value[3:].T, 4).tolist(),
        'u': np.round(acc.T, 5).tolist(),
        'm': np.round(m, 3).tolist(),
        'thrust': np.round(np.linalg.norm(acc, axis=0) * m, 1).tolist(),
    }

st, x, u, g, z = solver.solve_minimum_error()
assert st in ('optimal', 'optimal_inaccurate'), st
min_err = pack(x, u, z, 'Minimum landing error')
dP3 = float(np.linalg.norm(p.E @ x.value[:3, -1]))
st, x, u, g, z = solver.solve_minimum_fuel(dP3)
assert st in ('optimal', 'optimal_inaccurate'), st
min_fuel = pack(x, u, z, 'Minimum fuel')

out = {
    'dt': p.dt, 'N': p.N, 'gravity': p.gravity.tolist(), 'm0': p.m0, 'mf': p.mf,
    'Tmax': p.Tmax, 'rho1': p.rho1, 'rho2': p.rho2,
    'glideslope_deg': p.glidelslope_angle, 'pointing_deg': p.theta_deg,
    'max_landing_error': round(dP3, 3),
    'solutions': {'min_error': min_err, 'min_fuel': min_fuel},
}
dest = Path(__file__).resolve().parent.parent / 'data' / 'lcvx-trajectory.json'
dest.write_text(json.dumps(out, separators=(',', ':')))
for k, s in out['solutions'].items():
    print(k, 'final r', s['r'][-1], 'final v', s['v'][-1], 'fuel', round(s['m'][0] - s['m'][-1], 1),
          'T range', min(s['thrust']), max(s['thrust']))
print('wrote', dest, dest.stat().st_size, 'bytes')
