// Exercise definitions for the "Build a receiver" track. Each exercise names the function the
// reader writes, the earlier functions it may call, a starter, and test cases built from real data.
// Expected values are computed by the reference solution inside the grading worker.

export const EXERCISES = [
    // ------------------------------------------------------------------ Chapter 10: time & frames
    {
        ch: 'ch-time', name: 'gpsTime', xp: 30, title: 'GPS week and time of week',
        tol: 1e-6, deps: [],
        prompt: String.raw`<p>Every GNSS computation runs on <b>GPS time</b>: a continuous count from 1980-01-06 00:00 with no leap seconds, reported as a <b>week number</b> and <b>seconds of week</b> (TOW, Sunday 00:00 = 0). RINEX epochs are written as calendar dates in GPS time, so this is the first thing a receiver's software does.</p>
<p>Return <code>{ week, tow }</code> for a GPS calendar date. Use the full week count (don't apply the 1024-week rollover). <span class="dim">Kaplan §2.7.2, §3.5.2.</span></p>`,
        starter: `function gpsTime(year, month, day, hour, min, sec) {
    // month is 1–12. Hint: Date.UTC gives milliseconds since 1970 for a calendar date.
    // TODO
    return { week: 0, tow: 0 };
}`,
        hint: 'days = (Date.UTC(y, m−1, d) − Date.UTC(1980, 0, 6)) / 86400000; week = floor(days / 7).',
        cases: () => [
            { label: 'GPS epoch', args: [1980, 1, 6, 0, 0, 0] },
            { label: 'First epoch of our data', args: [2005, 4, 2, 0, 0, 0] },
            { label: 'Week 1024 (first rollover)', args: [1999, 8, 22, 0, 0, 0] },
            { label: 'Mid-week, fractional seconds', args: [2026, 12, 9, 13, 45, 12.5] },
            { label: 'Last epoch of our data', args: [2005, 4, 2, 0, 59, 30] },
        ],
    },
    {
        ch: 'ch-time', name: 'ecef2lla', xp: 40, title: 'ECEF → geodetic latitude, longitude, height',
        tol: 1e-6, deps: [],
        prompt: String.raw`<p>The navigation solution lives in ECEF (WGS-84) Cartesian coordinates, but people want latitude, longitude and ellipsoidal height. Longitude is easy; latitude is not, because the ellipsoid normal doesn't pass through Earth's center. With \(e^2 = f(2-f)\), \(p = \sqrt{x^2+y^2}\) and prime-vertical radius \(N = a/\sqrt{1 - e^2\sin^2\phi}\):</p>
<p class="equation">$$h = \frac{p}{\cos\phi} - N, \qquad \phi = \operatorname{atan2}\!\left(z,\ p\left(1 - e^2\frac{N}{N+h}\right)\right)$$</p>
<p>Iterate from \(\phi_0 = \operatorname{atan2}(z, p(1-e^2))\). Return <code>[latDeg, lonDeg, h]</code>. Constants <code>A_WGS</code>, <code>F_WGS</code>, <code>R2D</code> are provided. <span class="dim">Kaplan §2.2.5.</span></p>`,
        starter: `function ecef2lla(r) {
    const [x, y, z] = r;
    const e2 = F_WGS * (2 - F_WGS);
    // TODO: longitude, then iterate latitude and height
    return [0, 0, 0];
}`,
        hint: 'Ten iterations of the fixed-point update converge to well below a millimeter.',
        cases: (d) => [
            { label: 'Station 0759 (Japan)', args: [d.obs.approx] },
            { label: 'Equator, prime meridian', args: [[6378137, 0, 0]] },
            { label: 'Near the south pole, 1 km up', args: [[1000, 2000, -6357752]] },
            { label: 'A GPS satellite (20,000 km altitude)', args: [[-11e6, 22e6, 9e6]] },
        ],
    },
    {
        ch: 'ch-time', name: 'azEl', xp: 40, title: 'Azimuth and elevation of a satellite',
        tol: 1e-6, deps: ['ecef2lla'],
        prompt: String.raw`<p>Rotate the line of sight \(\mathbf{d} = \mathbf{s} - \mathbf{r}\) into the receiver's local East-North-Up frame:</p>
<p class="equation">$$\begin{bmatrix} e\\ n\\ u\end{bmatrix} = \begin{bmatrix} -\sin\lambda & \cos\lambda & 0\\ -\sin\phi\cos\lambda & -\sin\phi\sin\lambda & \cos\phi\\ \cos\phi\cos\lambda & \cos\phi\sin\lambda & \sin\phi \end{bmatrix}\mathbf{d}$$</p>
<p>Return <code>[azDeg, elDeg]</code> with azimuth clockwise from north in [0, 360) and elevation \(\arcsin(u/\lVert\mathbf{d}\rVert)\). Use your <code>ecef2lla</code> for \(\phi, \lambda\) (geodetic). <span class="dim">Kaplan §2.2.3.</span></p>`,
        starter: `function azEl(rx, sat) {
    const [latDeg, lonDeg] = ecef2lla(rx);
    const d = sub(sat, rx);
    // TODO: ENU components, then azimuth and elevation in degrees
    return [0, 0];
}`,
        hint: 'az = atan2(e, n); add 360 if negative.',
        cases: (d) => d.someSats.map((s) => ({ label: `Station → PRN ${s.prn}`, args: [d.obs.approx, s.pos] })),
    },

    // ------------------------------------------------------------------ Chapter 11: broadcast orbits
    {
        ch: 'ch-eph', name: 'keplerE', xp: 30, title: "Kepler's equation",
        tol: 1e-10, deps: [],
        prompt: String.raw`<p>The broadcast ephemeris gives a Keplerian orbit plus perturbations. Its first step is solving Kepler's equation for the eccentric anomaly \(E\):</p>
<p class="equation">$$M = E - e\sin E$$</p>
<p>Use Newton's method, \(E_{k+1} = E_k - \frac{E_k - e\sin E_k - M}{1 - e\cos E_k}\), starting from \(E_0 = M\). GPS orbits have \(e < 0.03\), but your solver should also handle \(e = 0.9\). <span class="dim">Kaplan §2.3.1.</span></p>`,
        starter: `function keplerE(M, e) {
    let E = M;
    // TODO: Newton iterations until |ΔE| < 1e-14
    return E;
}`,
        hint: 'Stop after ~30 iterations or when |ΔE| < 1e-14.',
        cases: () => [[0.5, 0.01], [3.0, 0.02], [-2.2, 0.0067], [1.0, 0.5], [3.1, 0.9], [0, 0]].map(([M, e]) => ({ label: `M = ${M}, e = ${e}`, args: [M, e] })),
    },
    {
        ch: 'ch-eph', name: 'satPos', xp: 80, title: 'Satellite position from the broadcast ephemeris',
        tol: 1e-3, deps: ['keplerE'],
        prompt: String.raw`<p>This is the IS-GPS-200 user algorithm (Table 20-IV), the same one in every GPS receiver. Given ephemeris <code>eph</code> and GPS seconds of week <code>t</code>:</p>
<ol class="steps">
<li>\(A = \sqrt{A}^2\), \(t_k = t - t_{oe}\) (wrap ±302,400 s: <code>wrapWeek</code>), \(n = \sqrt{\mu/A^3} + \Delta n\), \(M = M_0 + n t_k\), solve for \(E\).</li>
<li>True anomaly \(\nu = \operatorname{atan2}(\sqrt{1-e^2}\sin E,\ \cos E - e)\); argument of latitude \(\Phi = \nu + \omega\).</li>
<li>Second-harmonic corrections: \(\delta u = c_{us}\sin 2\Phi + c_{uc}\cos 2\Phi\), \(\delta r = c_{rs}\sin 2\Phi + c_{rc}\cos 2\Phi\), \(\delta i = c_{is}\sin 2\Phi + c_{ic}\cos 2\Phi\).</li>
<li>\(u = \Phi + \delta u\), \(r = A(1 - e\cos E) + \delta r\), \(i = i_0 + \delta i + \dot{i}\,t_k\). In-plane: \(x' = r\cos u\), \(y' = r\sin u\).</li>
<li>Corrected longitude of the ascending node, <b>in ECEF</b>: \(\Omega = \Omega_0 + (\dot\Omega - \dot\Omega_e)t_k - \dot\Omega_e t_{oe}\).</li>
<li>\(x = x'\cos\Omega - y'\cos i\sin\Omega\), \(y = x'\sin\Omega + y'\cos i\cos\Omega\), \(z = y'\sin i\).</li>
</ol>
<p>Ephemeris fields: <code>sqrtA, e, M0, dn, omega, OMEGA0, OMEGAdot, i0, idot, cuc, cus, crc, crs, cic, cis, toe</code>. Use <code>MU</code> and <code>OMEGA_E</code> exactly as given — the ICD values matter at the meter level. <span class="dim">Kaplan §3.8.1.</span></p>`,
        starter: `function satPos(eph, t) {
    const A = eph.sqrtA ** 2;
    const tk = wrapWeek(t - eph.toe);
    // TODO: mean motion, Kepler, true anomaly, harmonic corrections, node, rotate to ECEF
    return [0, 0, 0];
}`,
        hint: 'A common bug: using Ω̇ instead of (Ω̇ − Ω̇e), or forgetting the −Ω̇e·toe term. Both put the satellite thousands of km off.',
        cases: (d) => d.someEph.flatMap((e) => [0, 3600, -5400].map((dt) => ({ label: `PRN ${e.prn}, toe ${dt >= 0 ? '+' : '−'} ${Math.abs(dt)} s`, args: [e, e.toe + dt] }))),
    },
    {
        ch: 'ch-eph', name: 'satClock', xp: 50, title: 'Satellite clock correction',
        tol: 1e-12, deps: ['keplerE'],
        prompt: String.raw`<p>The satellite's clock is not GPS time either. The broadcast polynomial, plus a relativistic term for the eccentric orbit, plus the L1 group-delay differential, gives the offset to subtract from the transmit time:</p>
<p class="equation">$$\Delta t_{sv} = a_{f0} + a_{f1}(t - t_{oc}) + a_{f2}(t - t_{oc})^2 + F e\sqrt{A}\sin E - T_{GD}$$</p>
<p>with \(F = -4.442807633\times10^{-10}\) s/√m (<code>F_REL</code>) and \(E\) from the same Kepler solution as <code>satPos</code>. Return seconds. The \(-T_{GD}\) term is <b>only</b> for single-frequency L1 users — remember that in Chapter 12. <span class="dim">Kaplan §10.2.1, §10.2.3.</span></p>`,
        starter: `function satClock(eph, t) {
    const dt = wrapWeek(t - eph.toc);
    // TODO: polynomial + relativistic term − TGD
    return 0;
}`,
        hint: 'The relativistic term is up to ~23 ns (~7 m). Fields: af0, af1, af2, toc, tgd.',
        cases: (d) => d.someEph.flatMap((e) => [0, 1800, -3600].map((dt) => ({ label: `PRN ${e.prn}, toc ${dt >= 0 ? '+' : '−'} ${Math.abs(dt)} s`, args: [e, e.toc + dt] }))),
    },

    // ------------------------------------------------------------------ Chapter 12: corrections
    {
        ch: 'ch-corr', name: 'sagnac', xp: 30, title: 'Earth rotation during signal flight',
        tol: 1e-6, deps: [],
        prompt: String.raw`<p><code>satPos</code> gives the satellite in the ECEF frame <em>at transmit time</em>. But the receiver measures in the ECEF frame <em>at receive time</em>, and Earth rotates during the ~70 ms flight. Rotate the satellite about \(z\) by \(\theta = \dot\Omega_e\tau\):</p>
<p class="equation">$$\mathbf{s}' = \begin{bmatrix} \cos\theta & \sin\theta & 0\\ -\sin\theta & \cos\theta & 0\\ 0&0&1\end{bmatrix}\mathbf{s}$$</p>
<p>Skip it and you'll see tens of meters of error, mostly east–west. <span class="dim">Kaplan §10.2.3 (Sagnac).</span></p>`,
        starter: `function sagnac(pos, tau) {
    // TODO
    return pos;
}`,
        hint: 'θ = OMEGA_E · tau; the rotation is the frame catching up, so the satellite moves westward (negative sense).',
        cases: (d) => d.someSats.slice(0, 4).map((s, k) => ({ label: `PRN ${s.prn}, τ = ${(0.067 + k * 0.004).toFixed(3)} s`, args: [s.pos, 0.067 + k * 0.004] })),
    },
    {
        ch: 'ch-corr', name: 'klobuchar', xp: 70, title: 'Klobuchar ionosphere model',
        tol: 1e-6, deps: [],
        prompt: String.raw`<p>Single-frequency receivers correct the ionosphere with the 8 broadcast coefficients \(\alpha_n, \beta_n\) (in the RINEX nav header). Angles are in <b>semicircles</b> (π rad = 1):</p>
<ol class="steps">
<li>Earth angle \(\psi = \frac{0.0137}{E + 0.11} - 0.022\) (E = elevation in semicircles).</li>
<li>Pierce point: \(\phi_i = \phi_u + \psi\cos A\) clamped to ±0.416; \(\lambda_i = \lambda_u + \psi\sin A / \cos(\pi\phi_i)\).</li>
<li>Geomagnetic latitude \(\phi_m = \phi_i + 0.064\cos(\pi(\lambda_i - 1.617))\); local time \(t = 4.32\times10^4\lambda_i + t_{GPS}\) mod 86400.</li>
<li>\(\mathrm{AMP} = \sum \alpha_n\phi_m^n\) (≥ 0), \(\mathrm{PER} = \sum \beta_n\phi_m^n\) (≥ 72,000), \(x = 2\pi(t - 50400)/\mathrm{PER}\), \(F = 1 + 16(0.53 - E)^3\).</li>
<li>\(T_{iono} = F\left[5\times10^{-9} + \mathrm{AMP}(1 - \frac{x^2}{2} + \frac{x^4}{24})\right]\) if \(|x| < 1.57\), else \(F\cdot 5\times10^{-9}\).</li>
</ol>
<p>Return the L1 delay in <b>meters</b> (\(c\,T_{iono}\)). <code>ion = { alpha: [4], beta: [4] }</code>. <span class="dim">IS-GPS-200 §20.3.3.5.2.5; Kaplan §10.2.4.</span></p>`,
        starter: `function klobuchar(ion, latDeg, lonDeg, azDeg, elDeg, tow) {
    const E = elDeg / 180;          // semicircles
    const A = azDeg * D2R;          // azimuth stays in radians for cos/sin
    // TODO
    return 0;
}`,
        hint: 'Night-time floor is 5 ns × F ≈ 1.5 m × F. Midday peak (t = 50400 s local) is where AMP matters.',
        cases: (d) => [[90, 30, 0], [0, 85, 18000], [200, 10, 50400], [315, 45, 40000], [150, 5, 70000]].map(([az, el, tow]) => ({ label: `az ${az}°, el ${el}°, TOW ${tow}`, args: [d.nav.ion, 35.16, 139.61, az, el, tow] })),
    },
    {
        ch: 'ch-corr', name: 'tropo', xp: 40, title: 'Saastamoinen troposphere',
        tol: 1e-6, deps: [],
        prompt: String.raw`<p>The neutral atmosphere is not dispersive, so it must be modeled. Use a standard atmosphere at height \(h\) (m): \(P = 1013.25(1 - 2.2557\times10^{-5}h)^{5.2568}\) hPa, \(T = 15 - 6.5\times10^{-3}h + 273.16\) K, water-vapor pressure \(e = 6.108\cdot 0.7\cdot\exp\!\left(\frac{17.15T - 4684}{T - 38.45}\right)\) hPa. With zenith angle \(z = 90° - el\):</p>
<p class="equation">$$T_{dry} = \frac{0.0022768\,P}{(1 - 0.00266\cos 2\phi - 0.00028\,h_{km})\cos z}, \qquad T_{wet} = \frac{0.002277\,(1255/T + 0.05)\,e}{\cos z}$$</p>
<p>Return \(T_{dry} + T_{wet}\) in meters (0 if \(el \le 0\) or \(h\) outside −100 m…10 km; clamp negative \(h\) to 0). This is the model RTKLIB uses by default. <span class="dim">Kaplan §10.2.4.2.</span></p>`,
        starter: `function tropo(latDeg, h, elDeg) {
    if (elDeg <= 0 || h < -100 || h > 1e4) return 0;
    const hgt = Math.max(h, 0);
    // TODO
    return 0;
}`,
        hint: 'At sea level and zenith you should get about 2.4 m.',
        cases: () => [[35, 70, 90], [35, 70, 30], [35, 70, 10], [0, 0, 5], [60, 2000, 45], [-30, -50, 20]].map(([la, h, el]) => ({ label: `lat ${la}°, h ${h} m, el ${el}°`, args: [la, h, el] })),
    },
    {
        ch: 'ch-corr', name: 'ionoFree', xp: 20, title: 'Ionosphere-free combination',
        tol: 1e-6, deps: [],
        prompt: String.raw`<p>The first-order ionospheric delay scales as \(1/f^2\). Eliminate it with \(\gamma = (f_1/f_2)^2\):</p>
<p class="equation">$$P_{IF} = \frac{\gamma P_1 - P_2}{\gamma - 1}$$</p>
<p>(Our data has C/A on L1 and P(Y) on L2; we'll ignore the small C1–P1 bias.) <span class="dim">Kaplan §10.2.4.1.</span></p>`,
        starter: `function ionoFree(p1, p2) {
    // TODO
    return p1;
}`,
        hint: 'γ = (F_L1 / F_L2)² ≈ 1.647.',
        cases: (d) => d.epoch0.sats.filter((s) => s.P2).slice(0, 5).map((s) => ({ label: `PRN ${s.prn}`, args: [s.C1, s.P2] })),
    },

    // ------------------------------------------------------------------ Chapter 13: the fix
    {
        ch: 'ch-fix', name: 'solvePvt', xp: 60, title: 'Least-squares position and clock',
        tol: 1e-3, deps: [],
        prompt: String.raw`<p>Back to Chapter 1, now in 3D with real geometry. Each measurement is <code>{ pos: [x,y,z], rho }</code> where <code>rho</code> is a fully corrected pseudorange. Iterate Gauss–Newton on \(\mathbf{x} = (x, y, z, c\,\delta t)\):</p>
<p class="equation">$$\mathbf{h}_i = \left[-\frac{(\mathbf{s}_i - \mathbf{r})^T}{\lVert\mathbf{s}_i - \mathbf{r}\rVert},\ 1\right], \quad y_i = \rho_i - \lVert\mathbf{s}_i - \mathbf{r}\rVert - c\,\delta t, \quad (H^TH)\,\delta\mathbf{x} = H^T\mathbf{y}$$</p>
<p>Start from <code>x0</code> (or the origin) and stop when \(\lVert\delta\mathbf{x}\rVert < 10^{-4}\) m. Use the provided <code>solve(A, b)</code> for the 4×4 system. Return the 4-vector. <span class="dim">Kaplan §2.5.2; Appendix A.</span></p>`,
        starter: `function solvePvt(meas, x0) {
    let x = x0 ? x0.slice() : [0, 0, 0, 0];
    // TODO: build HᵀH and Hᵀy, solve, update, repeat
    return x;
}`,
        hint: 'Starting from Earth\'s center converges in ~6 iterations.',
        cases: (d) => d.pvtCases,
    },
    {
        ch: 'ch-fix', name: 'fixEpoch', xp: 120, title: 'Capstone: a fix from real pseudoranges',
        tol: 0.5, deps: ['ecef2lla', 'azEl', 'keplerE', 'satPos', 'satClock', 'sagnac', 'klobuchar', 'tropo', 'ionoFree', 'solvePvt'],
        prompt: String.raw`<p>Put it together. <code>epoch = { week, tow, sats: [{ prn, C1, P2, L1, L2 }] }</code> is one RINEX epoch; <code>nav = { ion, eph }</code> is the parsed nav file; <code>mode</code> is <code>'L1'</code> (C1 + Klobuchar) or <code>'IF'</code> (iono-free C1/P2). For each satellite:</p>
<ol class="steps">
<li>Pick the ephemeris: <code>selectEph(nav, prn, epoch.tow)</code>.</li>
<li>Transmit time \(t_{tx} = t_{rx} - P/c\), then subtract the satellite clock: \(t_{tx} \mathrel{-}= \Delta t_{sv}\). In <code>'IF'</code> mode, add back <code>eph.tgd</code>: the iono-free combination has no TGD.</li>
<li>Satellite position at \(t_{tx}\), rotated for Earth rotation over the flight time.</li>
<li>Corrected pseudorange \(\rho = P + c\,\Delta t_{sv} - I - T\), where the atmospheric terms need an <em>a priori</em> position — so do it in passes: first pass with no atmosphere from Earth's center, then 2–3 passes using the previous fix, with a 10° elevation mask.</li>
</ol>
<p>Return <code>[x, y, z, cδt]</code>, or <code>null</code> with fewer than 4 satellites. Graded against the reference within 0.5 m — then run it over the whole hour below. <span class="dim">Kaplan §2.5, Ch. 10.</span></p>`,
        starter: `function fixEpoch(epoch, nav, mode) {
    let x = [0, 0, 0, 0];
    for (let pass = 0; pass < 4; pass++) {
        const meas = [];
        for (const s of epoch.sats) {
            const P = mode === 'IF' ? (s.P2 ? ionoFree(s.C1, s.P2) : null) : s.C1;
            if (!P) continue;
            const eph = selectEph(nav, s.prn, epoch.tow);
            if (!eph) continue;
            // TODO: transmit time, satellite clock, position, Sagnac, corrections, elevation mask
        }
        if (meas.length < 4) return null;
        x = solvePvt(meas, x);
    }
    return x;
}`,
        hint: 'If you are ~100 km off, check the sign of the satellite clock; ~30 m east–west, Sagnac; ~5–10 m vertical, the atmosphere passes.',
        cases: (d) => d.fixCases,
    },

    // ------------------------------------------------------------------ Chapter 14: raw measurements
    {
        ch: 'ch-raw', name: 'slantTec', xp: 30, title: 'Slant TEC from two code measurements',
        tol: 1e-6, deps: [],
        prompt: String.raw`<p>The ionosphere delays code by \(I_i = 40.3\,\mathrm{TEC}/f_i^2\). Difference the two frequencies and geometry, clocks and troposphere all cancel:</p>
<p class="equation">$$P_2 - P_1 = I_2 - I_1 = 40.3\,\mathrm{TEC}\,\frac{f_1^2 - f_2^2}{f_1^2 f_2^2} \;\Rightarrow\; \mathrm{TEC} = (P_2 - P_1)\,\frac{f_1^2f_2^2}{40.3\,(f_1^2 - f_2^2)}$$</p>
<p>Return slant TEC in <b>TECU</b> (\(10^{16}\) electrons/m²). One TECU of difference is only about 0.105 m of \(P_2 - P_1\), so code TEC is noisy — and, you'll see, biased. <span class="dim">Kaplan §10.2.4.1.</span></p>`,
        starter: `function slantTec(p1, p2) {
    // TODO
    return 0;
}`,
        hint: 'k = F_L1²·F_L2² / (40.3·(F_L1² − F_L2²)); divide by 1e16 for TECU.',
        cases: (d) => d.epoch0.sats.filter((x) => x.P2).slice(0, 5).map((x) => ({ label: `PRN ${x.prn}`, args: [x.C1, x.P2] })),
    },
    {
        ch: 'ch-raw', name: 'phaseTec', xp: 30, title: 'Phase TEC: precise but ambiguous',
        tol: 1e-6, deps: [],
        prompt: String.raw`<p>Carrier phase is <em>advanced</em> by exactly the amount code is delayed, and is a thousand times less noisy — but each arc carries an unknown integer ambiguity. RINEX phases are in cycles; convert with \(\lambda_i = c/f_i\):</p>
<p class="equation">$$\lambda_1\Phi_1 - \lambda_2\Phi_2 = I_2 - I_1 + \text{const} \;\Rightarrow\; \mathrm{TEC}_\Phi = (\lambda_1\Phi_1 - \lambda_2\Phi_2)\,\frac{f_1^2f_2^2}{40.3\,(f_1^2-f_2^2)} + \text{const}$$</p>
<p>Return TECU. The absolute value is meaningless; its <em>changes</em> are good to ~0.01 TECU.</p>`,
        starter: `function phaseTec(l1, l2) {
    // l1, l2 in cycles
    // TODO
    return 0;
}`,
        hint: 'Same constant as slantTec, applied to λ1·L1 − λ2·L2.',
        cases: (d) => d.epoch0.sats.filter((x) => x.L2).slice(0, 5).map((x) => ({ label: `PRN ${x.prn}`, args: [x.L1, x.L2] })),
    },
    {
        ch: 'ch-raw', name: 'levelArc', xp: 40, title: 'Leveling phase TEC to code TEC',
        tol: 1e-6, deps: [],
        prompt: String.raw`<p>Get the best of both: over one continuous arc (no cycle slips), shift the phase TEC by the <b>mean</b> of (code TEC − phase TEC). The result keeps the phase's smoothness and the code's absolute level.</p>
<p>Inputs are equal-length arrays; entries can be <code>null</code> (missing). Use only epochs where both exist to compute the offset, and return an array the same length as <code>phase</code> with <code>null</code> where phase is missing.</p>`,
        starter: `function levelArc(code, phase) {
    // TODO: mean of (code − phase) over epochs with both, then add it to phase
    return phase;
}`,
        hint: 'Leveling error shrinks as 1/√N with arc length — short arcs near the horizon are the weak spot.',
        cases: (d) => d.raw.levelCases,
    },
    {
        ch: 'ch-raw', name: 'ionoMap', xp: 20, title: 'Thin-shell mapping function',
        tol: 1e-9, deps: [],
        prompt: String.raw`<p>Model the ionosphere as a thin shell at \(h_I = 350\) km. Slant TEC relates to vertical TEC at the pierce point by the obliquity factor</p>
<p class="equation">$$M(el) = \left[1 - \left(\frac{R_E\cos el}{R_E + h_I}\right)^2\right]^{-1/2}, \qquad R_E = 6371\ \text{km}$$</p>
<p>Return \(M\) (≈ 1 at zenith, ≈ 3 near the horizon).</p>`,
        starter: `function ionoMap(elDeg) {
    // TODO
    return 1;
}`,
        hint: 'cos takes radians: multiply by D2R.',
        cases: () => [90, 60, 30, 15, 5, 0].map((e) => ({ label: `el = ${e}°`, args: [e] })),
    },
    {
        ch: 'ch-raw', name: 'fitVtec', xp: 70, title: 'Single-station vertical TEC and receiver bias',
        tol: 1e-6, deps: ['ionoMap'],
        prompt: String.raw`<p>Leveled code TEC is still biased by the receiver's inter-frequency hardware delay \(B\) (here, many nanoseconds!). Satellite biases are removed with the broadcast \(T_{GD}\) (done for you). Over a short window, model every satellite's slant TEC as</p>
<p class="equation">$$\mathrm{STEC}_{k} = M(el_k)\,(a + b\,t_k) + B$$</p>
<p>— one vertical TEC trend \(a + bt\) (t in hours) shared by all satellites, plus one receiver bias. Because \(M\) differs between low and high satellites, \(B\) and the vertical TEC separate. <code>obs</code> is an array of <code>{ stec, el, t }</code>; solve the 3-parameter least-squares problem and return <code>[a, b, B]</code>. Use <code>solve</code> and your <code>ionoMap</code>.</p>`,
        starter: `function fitVtec(obs) {
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], y = [0, 0, 0];
    // TODO: accumulate the normal equations, then solve
    return solve(A, y);
}`,
        hint: 'Row h = [M, M·t, 1]; A += hᵀh, y += hᵀ·stec.',
        cases: (d) => d.raw.fitCases,
    },
    {
        ch: 'ch-raw', name: 'hatch', xp: 50, title: 'Carrier smoothing (Hatch filter)',
        tol: 1e-6, deps: [],
        prompt: String.raw`<p>Average the code's noise down using the carrier's precise <em>changes</em> (Kaplan eq. 8.105):</p>
<p class="equation">$$\hat P_k = \frac{1}{n}P_k + \frac{n-1}{n}\left(\hat P_{k-1} + L_k - L_{k-1}\right), \qquad n = \min(k, M)$$</p>
<p>with \(\hat P_1 = P_1\). <code>P</code> and <code>L</code> are arrays in meters (L = λ·Φ); a <code>null</code> in either breaks the arc — output <code>null</code> there and restart the filter after it. Return the smoothed array.</p>
<p>Watch for <b>code–carrier divergence</b>: the ionosphere delays code and advances phase, so \(L_k - L_{k-1}\) carries \(-\Delta I\) while \(P\) carries \(+\Delta I\). A long window drags a lag of up to \(2\Delta I\).</p>`,
        starter: `function hatch(P, L, M) {
    const out = [];
    // TODO
    return out;
}`,
        hint: 'Keep a counter n that resets to 0 on a null, and the previous smoothed value.',
        cases: (d) => d.raw.hatchCases,
    },
    {
        ch: 'ch-raw', name: 'satVel', xp: 30, title: 'Satellite velocity',
        tol: 1e-6, deps: ['keplerE', 'satPos'],
        prompt: String.raw`<p>Velocity needs the satellite's ECEF velocity. The broadcast orbit can be differentiated analytically, but a central difference is accurate to well under 1 mm/s:</p>
<p class="equation">$$\mathbf{v}_s(t) \approx \mathbf{s}(t + 0.5) - \mathbf{s}(t - 0.5)$$</p>
<p>Return m/s in ECEF (this includes the apparent motion from Earth's rotation — which is what an ECEF receiver needs).</p>`,
        starter: `function satVel(eph, t) {
    // TODO: use your satPos
    return [0, 0, 0];
}`,
        hint: 'GPS satellites move at about 3.9 km/s inertially; ECEF speed is a bit less.',
        cases: (d) => d.someEph.flatMap((e) => [0, 2400].map((dt) => ({ label: `PRN ${e.prn}, toe + ${dt} s`, args: [e, e.toe + dt] }))),
    },
    {
        ch: 'ch-raw', name: 'solveVel', xp: 70, title: 'Velocity and clock drift from carrier phase',
        tol: 1e-6, deps: [],
        prompt: String.raw`<p>Differencing carrier phase over \(\Delta t\) removes the ambiguity and gives a range-rate (Kaplan §8.10.2, delta pseudorange): \(\dot\rho = \lambda_1(\Phi_{k+1} - \Phi_k)/\Delta t\). With unit LOS \(\mathbf{e} = (\mathbf{s} - \mathbf{r})/\lVert\mathbf{s}-\mathbf{r}\rVert\):</p>
<p class="equation">$$\dot\rho_i = \mathbf{e}_i^T(\mathbf{v}_{s,i} - \mathbf{v}_u) + c\,\dot{\delta t} \;\Rightarrow\; \dot\rho_i - \mathbf{e}_i^T\mathbf{v}_{s,i} = \begin{bmatrix}-\mathbf{e}_i^T & 1\end{bmatrix}\begin{bmatrix}\mathbf{v}_u\\ c\,\dot{\delta t}\end{bmatrix}$$</p>
<p>Same geometry matrix as position (Chapter 1). <code>meas = [{ pos, vel, rr }]</code>, <code>rx</code> = receiver ECEF. It's linear — one least-squares solve, no iteration. Return <code>[vx, vy, vz, c·δṫ]</code> in m/s.</p>`,
        starter: `function solveVel(meas, rx) {
    // TODO
    return [0, 0, 0, 0];
}`,
        hint: 'The station is bolted down: your answer on real data should be a few mm/s.',
        cases: (d) => d.raw.velCases,
    },
];

export const LESSON_ORDER = EXERCISES.map((e) => e.name);
