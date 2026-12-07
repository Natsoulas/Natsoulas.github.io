// "Build a receiver" track: RINEX 2 parsers, the shared prelude, and reference solutions.
// Every reference function is self-contained apart from PRELUDE names and earlier exercises,
// because its source text is shown as the solution and injected into the grading worker.

// ---------- Prelude available to every exercise (also evaluated in the worker) ----------
export const PRELUDE = String.raw`
const C = 299792458;              // speed of light, m/s
const MU = 3.986005e14;           // WGS-84 GM used by IS-GPS-200, m^3/s^2
const OMEGA_E = 7.2921151467e-5;  // Earth rotation rate, rad/s
const F_REL = -4.442807633e-10;   // relativistic clock constant, s/sqrt(m)
const A_WGS = 6378137.0;          // WGS-84 semi-major axis, m
const F_WGS = 1 / 298.257223563;  // WGS-84 flattening
const F_L1 = 1575.42e6, F_L2 = 1227.60e6;
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const SEC_WEEK = 604800;

const sub = (a, b) => a.map((v, i) => v - b[i]);
const add = (a, b) => a.map((v, i) => v + b[i]);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const norm = (a) => Math.sqrt(dot(a, a));

// Solve the square system A x = b (Gaussian elimination with partial pivoting).
function solve(A, b) {
    const n = b.length, M = A.map((r, i) => [...r, b[i]]);
    for (let c = 0; c < n; c++) {
        let p = c;
        for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
        [M[c], M[p]] = [M[p], M[c]];
        for (let r = c + 1; r < n; r++) {
            const f = M[r][c] / M[c][c];
            for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
        }
    }
    const x = new Array(n).fill(0);
    for (let r = n - 1; r >= 0; r--) {
        let s = M[r][n];
        for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
        x[r] = s / M[r][r];
    }
    return x;
}

// Wrap a time difference into ±half a week (handles week crossovers).
function wrapWeek(dt) {
    if (dt > 302400) return dt - SEC_WEEK;
    if (dt < -302400) return dt + SEC_WEEK;
    return dt;
}

// The broadcast ephemeris for a PRN whose toe is closest to time t (GPS seconds of week).
function selectEph(nav, prn, t) {
    let best = null;
    for (const e of nav.eph) {
        if (e.prn !== prn) continue;
        if (!best || Math.abs(wrapWeek(t - e.toe)) < Math.abs(wrapWeek(t - best.toe))) best = e;
    }
    return best;
}
`;

// ---------- Reference solutions ----------
export const REF = {};

REF.gpsTime = function gpsTime(year, month, day, hour, min, sec) {
    // Days since the GPS epoch, 1980-01-06 00:00 (GPS time has no leap seconds).
    const days = (Date.UTC(year, month - 1, day) - Date.UTC(1980, 0, 6)) / 86400000;
    const week = Math.floor(days / 7);
    const tow = (days - week * 7) * 86400 + hour * 3600 + min * 60 + sec;
    return { week, tow };
};

REF.ecef2lla = function ecef2lla(r) {
    const [x, y, z] = r;
    const e2 = F_WGS * (2 - F_WGS);
    const p = Math.hypot(x, y);
    const lon = Math.atan2(y, x);
    let lat = Math.atan2(z, p * (1 - e2)), h = 0;
    for (let k = 0; k < 10; k++) {
        const N = A_WGS / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
        h = p / Math.cos(lat) - N;
        lat = Math.atan2(z, p * (1 - e2 * N / (N + h)));
    }
    return [lat * R2D, lon * R2D, h];
};

REF.azEl = function azEl(rx, sat) {
    const [lat, lon] = ecef2lla(rx).map((v, i) => (i < 2 ? v * D2R : v));
    const d = sub(sat, rx);
    const sl = Math.sin(lat), cl = Math.cos(lat), so = Math.sin(lon), co = Math.cos(lon);
    const e = -so * d[0] + co * d[1];
    const n = -sl * co * d[0] - sl * so * d[1] + cl * d[2];
    const u = cl * co * d[0] + cl * so * d[1] + sl * d[2];
    let az = Math.atan2(e, n) * R2D;
    if (az < 0) az += 360;
    return [az, Math.asin(u / norm(d)) * R2D];
};

REF.keplerE = function keplerE(M, e) {
    let E = M;
    for (let k = 0; k < 30; k++) {
        const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
        E -= dE;
        if (Math.abs(dE) < 1e-14) break;
    }
    return E;
};

REF.satPos = function satPos(eph, t) {
    const A = eph.sqrtA ** 2;
    const tk = wrapWeek(t - eph.toe);
    const n = Math.sqrt(MU / A ** 3) + eph.dn;
    const E = keplerE(eph.M0 + n * tk, eph.e);
    const v = Math.atan2(Math.sqrt(1 - eph.e ** 2) * Math.sin(E), Math.cos(E) - eph.e);
    const phi = v + eph.omega;
    const s2 = Math.sin(2 * phi), c2 = Math.cos(2 * phi);
    const u = phi + eph.cus * s2 + eph.cuc * c2;
    const r = A * (1 - eph.e * Math.cos(E)) + eph.crs * s2 + eph.crc * c2;
    const i = eph.i0 + eph.idot * tk + eph.cis * s2 + eph.cic * c2;
    const xp = r * Math.cos(u), yp = r * Math.sin(u);
    const Om = eph.OMEGA0 + (eph.OMEGAdot - OMEGA_E) * tk - OMEGA_E * eph.toe;
    return [
        xp * Math.cos(Om) - yp * Math.cos(i) * Math.sin(Om),
        xp * Math.sin(Om) + yp * Math.cos(i) * Math.cos(Om),
        yp * Math.sin(i),
    ];
};

REF.satClock = function satClock(eph, t) {
    const dt = wrapWeek(t - eph.toc);
    const tk = wrapWeek(t - eph.toe);
    const n = Math.sqrt(MU / eph.sqrtA ** 6) + eph.dn;
    const E = keplerE(eph.M0 + n * tk, eph.e);
    const rel = F_REL * eph.e * eph.sqrtA * Math.sin(E);
    return eph.af0 + eph.af1 * dt + eph.af2 * dt * dt + rel - eph.tgd;
};

REF.sagnac = function sagnac(pos, tau) {
    const th = OMEGA_E * tau;
    return [
        Math.cos(th) * pos[0] + Math.sin(th) * pos[1],
        -Math.sin(th) * pos[0] + Math.cos(th) * pos[1],
        pos[2],
    ];
};

REF.klobuchar = function klobuchar(ion, latDeg, lonDeg, azDeg, elDeg, tow) {
    // IS-GPS-200 §20.3.3.5.2.5; angles in semicircles.
    const E = elDeg / 180, A = azDeg * D2R;
    const psi = 0.0137 / (E + 0.11) - 0.022;
    let phiI = latDeg / 180 + psi * Math.cos(A);
    phiI = Math.max(-0.416, Math.min(0.416, phiI));
    const lamI = lonDeg / 180 + (psi * Math.sin(A)) / Math.cos(phiI * Math.PI);
    const phiM = phiI + 0.064 * Math.cos((lamI - 1.617) * Math.PI);
    let t = (4.32e4 * lamI + tow) % 86400;
    if (t < 0) t += 86400;
    let amp = 0, per = 0;
    for (let k = 0; k < 4; k++) { amp += ion.alpha[k] * phiM ** k; per += ion.beta[k] * phiM ** k; }
    amp = Math.max(amp, 0);
    per = Math.max(per, 72000);
    const x = (2 * Math.PI * (t - 50400)) / per;
    const F = 1 + 16 * (0.53 - E) ** 3;
    const T = Math.abs(x) < 1.57 ? F * (5e-9 + amp * (1 - x * x / 2 + x ** 4 / 24)) : F * 5e-9;
    return C * T;
};

REF.tropo = function tropo(latDeg, h, elDeg) {
    // Saastamoinen zenith delays with a standard atmosphere (RH 70%), 1/cos(z) mapping.
    if (elDeg <= 0 || h < -100 || h > 1e4) return 0;
    const hgt = Math.max(h, 0);
    const pres = 1013.25 * Math.pow(1 - 2.2557e-5 * hgt, 5.2568);
    const temp = 15 - 6.5e-3 * hgt + 273.16;
    const ew = 6.108 * 0.7 * Math.exp((17.15 * temp - 4684) / (temp - 38.45));
    const z = Math.PI / 2 - elDeg * D2R;
    const dry = (0.0022768 * pres) / (1 - 0.00266 * Math.cos(2 * latDeg * D2R) - 0.00028 * hgt / 1e3) / Math.cos(z);
    const wet = (0.002277 * (1255 / temp + 0.05) * ew) / Math.cos(z);
    return dry + wet;
};

REF.ionoFree = function ionoFree(p1, p2) {
    const g = (F_L1 * F_L1) / (F_L2 * F_L2);
    return (g * p1 - p2) / (g - 1);
};

REF.solvePvt = function solvePvt(meas, x0) {
    let x = x0 ? x0.slice() : [0, 0, 0, 0];
    for (let it = 0; it < 15; it++) {
        const HtH = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], Hty = [0, 0, 0, 0];
        for (const m of meas) {
            const d = sub(m.pos, x.slice(0, 3));
            const r = norm(d);
            const h = [-d[0] / r, -d[1] / r, -d[2] / r, 1];
            const y = m.rho - (r + x[3]);
            for (let a = 0; a < 4; a++) { Hty[a] += h[a] * y; for (let b = 0; b < 4; b++) HtH[a][b] += h[a] * h[b]; }
        }
        const dx = solve(HtH, Hty);
        x = add(x, dx);
        if (norm(dx) < 1e-4) break;
    }
    return x;
};

REF.fixEpoch = function fixEpoch(epoch, nav, mode) {
    let x = [0, 0, 0, 0];
    for (let pass = 0; pass < 4; pass++) {
        const meas = [];
        const lla = pass ? ecef2lla(x) : null;
        for (const s of epoch.sats) {
            const P = mode === 'IF' ? (s.P2 ? ionoFree(s.C1, s.P2) : null) : s.C1;
            if (!P) continue;
            const eph = selectEph(nav, s.prn, epoch.tow);
            if (!eph) continue;
            // Transmit time: receive time minus flight time, then the satellite clock.
            let tx = epoch.tow - P / C;
            // satClock includes −TGD, which is for single-frequency L1 users only; IF needs no TGD.
            const dts = satClock(eph, tx) + (mode === 'IF' ? eph.tgd : 0);
            tx -= dts;
            let pos = satPos(eph, tx);
            const tau = pass ? norm(sub(pos, x.slice(0, 3))) / C : P / C;
            pos = sagnac(pos, tau);
            let rho = P + C * dts;
            if (pass) {
                const [az, el] = azEl(x.slice(0, 3), pos);
                if (el < 10) continue;
                rho -= tropo(lla[0], lla[2], el);
                if (mode !== 'IF') rho -= klobuchar(nav.ion, lla[0], lla[1], az, el, epoch.tow);
            }
            meas.push({ pos, rho });
        }
        if (meas.length < 4) return null;
        x = solvePvt(meas, x);
    }
    return x;
};

// ---------- Chapter 14: raw dual-frequency measurements ----------
REF.slantTec = function slantTec(p1, p2) {
    // P2 − P1 = I2 − I1 = 40.3·TEC·(f1² − f2²)/(f1²f2²)  →  TEC in TECU (1e16 el/m²)
    const k = (F_L1 * F_L1 * F_L2 * F_L2) / (40.3 * (F_L1 * F_L1 - F_L2 * F_L2));
    return ((p2 - p1) * k) / 1e16;
};

REF.phaseTec = function phaseTec(l1, l2) {
    // Carrier phase (cycles) advances by the same amount the code is delayed: Φ1 − Φ2 = I2 − I1 + ambiguity
    const k = (F_L1 * F_L1 * F_L2 * F_L2) / (40.3 * (F_L1 * F_L1 - F_L2 * F_L2));
    return ((l1 * (C / F_L1) - l2 * (C / F_L2)) * k) / 1e16;
};

REF.levelArc = function levelArc(code, phase) {
    // Shift the precise-but-ambiguous phase TEC onto the noisy-but-absolute code TEC (mean offset).
    let s = 0, n = 0;
    code.forEach((c, i) => { if (c != null && phase[i] != null) { s += c - phase[i]; n++; } });
    const off = n ? s / n : 0;
    return phase.map((v) => (v == null ? null : v + off));
};

REF.ionoMap = function ionoMap(elDeg) {
    // Thin-shell obliquity factor, shell at 350 km
    const x = (6371 / (6371 + 350)) * Math.cos(elDeg * D2R);
    return 1 / Math.sqrt(1 - x * x);
};

REF.fitVtec = function fitVtec(obs) {
    // Least squares for STEC = M(el)·(a + b·t) + B over all satellites: vertical TEC trend + receiver bias.
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], y = [0, 0, 0];
    for (const o of obs) {
        const M = ionoMap(o.el);
        const h = [M, M * o.t, 1];
        for (let i = 0; i < 3; i++) { y[i] += h[i] * o.stec; for (let j = 0; j < 3; j++) A[i][j] += h[i] * h[j]; }
    }
    return solve(A, y);
};

REF.hatch = function hatch(P, L, M) {
    // Hatch filter (Kaplan eq. 8.105): P and L in meters, null breaks the arc.
    const out = [];
    let k = 0, prev = null;
    for (let i = 0; i < P.length; i++) {
        if (P[i] == null || L[i] == null) { out.push(null); k = 0; prev = null; continue; }
        k = Math.min(k + 1, M);
        prev = prev == null ? P[i] : P[i] / k + ((k - 1) / k) * (prev + L[i] - L[i - 1]);
        out.push(prev);
    }
    return out;
};

REF.satVel = function satVel(eph, t) {
    // ECEF velocity by central difference of the broadcast orbit
    const a = satPos(eph, t + 0.5), b = satPos(eph, t - 0.5);
    return sub(a, b);
};

REF.solveVel = function solveVel(meas, rx) {
    // Range rate ρ̇ = e·(v_s − v_u) + c·δṫ  →  rows [−eᵀ, 1], unknowns (v_u, c·δṫ)
    const A = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], y = [0, 0, 0, 0];
    for (const m of meas) {
        const d = sub(m.pos, rx), r = norm(d);
        const e = d.map((v) => v / r);
        const h = [-e[0], -e[1], -e[2], 1];
        const z = m.rr - dot(e, m.vel);
        for (let i = 0; i < 4; i++) { y[i] += h[i] * z; for (let j = 0; j < 4; j++) A[i][j] += h[i] * h[j]; }
    }
    return solve(A, y);
};

// ---------- RINEX 2 parsers ----------
const num = (s) => parseFloat(String(s).replace(/[dD]/, 'e')) || 0;

export function parseNav(text) {
    const lines = text.split(/\r?\n/);
    const ion = { alpha: [0, 0, 0, 0], beta: [0, 0, 0, 0] };
    let i = 0;
    for (; i < lines.length; i++) {
        const l = lines[i];
        const lab = l.slice(60).trim();
        if (lab === 'ION ALPHA') ion.alpha = [0, 1, 2, 3].map((k) => num(l.slice(2 + k * 12, 14 + k * 12)));
        if (lab === 'ION BETA') ion.beta = [0, 1, 2, 3].map((k) => num(l.slice(2 + k * 12, 14 + k * 12)));
        if (lab === 'END OF HEADER') { i++; break; }
    }
    const eph = [];
    const f = (l, k) => num(l.slice(3 + k * 19, 22 + k * 19));
    while (i + 7 < lines.length) {
        const L = lines.slice(i, i + 8);
        if (!L[0].trim()) { i++; continue; }
        const prn = parseInt(L[0].slice(0, 2), 10);
        const y = 2000 + parseInt(L[0].slice(3, 5), 10);
        const [mo, d, h, mi] = [5, 8, 11, 14].map((p) => parseInt(L[0].slice(p, p + 3), 10));
        const s = num(L[0].slice(17, 22));
        const toc = REF.gpsTime(y, mo, d, h, mi, s).tow;
        const v0 = [0, 1, 2].map((k) => num(L[0].slice(22 + k * 19, 41 + k * 19)));
        const row = (r) => [0, 1, 2, 3].map((k) => f(L[r], k));
        const [r1, r2, r3, r4, r5, r6] = [1, 2, 3, 4, 5, 6].map(row);
        eph.push({
            prn, toc, af0: v0[0], af1: v0[1], af2: v0[2],
            iode: r1[0], crs: r1[1], dn: r1[2], M0: r1[3],
            cuc: r2[0], e: r2[1], cus: r2[2], sqrtA: r2[3],
            toe: r3[0], cic: r3[1], OMEGA0: r3[2], cis: r3[3],
            i0: r4[0], crc: r4[1], omega: r4[2], OMEGAdot: r4[3],
            idot: r5[0], week: r5[2], health: r6[1], tgd: r6[2],
        });
        i += 8;
    }
    return { ion, eph: eph.filter((e) => e.health === 0) };
}

export function parseObs(text) {
    const lines = text.split(/\r?\n/);
    let types = [], approx = null, i = 0;
    for (; i < lines.length; i++) {
        const l = lines[i];
        const lab = l.slice(60).trim();
        if (lab === '# / TYPES OF OBSERV') types = types.concat(l.slice(6, 60).trim().split(/\s+/).filter(Boolean));
        if (lab === 'APPROX POSITION XYZ') approx = [0, 1, 2].map((k) => num(l.slice(k * 14, 14 + k * 14)));
        if (lab === 'END OF HEADER') { i++; break; }
    }
    const perLine = 5, nLines = Math.ceil(types.length / perLine);
    const epochs = [];
    while (i < lines.length) {
        const l = lines[i];
        if (!l.trim()) { i++; continue; }
        const y = 2000 + parseInt(l.slice(1, 3), 10);
        const [mo, d, h, mi] = [4, 7, 10, 13].map((p) => parseInt(l.slice(p, p + 3), 10));
        const sec = num(l.slice(15, 26));
        const flag = parseInt(l.slice(28, 29), 10);
        const n = parseInt(l.slice(29, 32), 10);
        let ids = l.slice(32, 68);
        let extra = 0;
        while (Math.ceil(ids.trimEnd().length / 3) < n) { extra++; ids += lines[i + extra].slice(32, 68); }
        i += 1 + extra;
        const prns = [];
        for (let k = 0; k < n; k++) prns.push(ids.slice(k * 3, k * 3 + 3));
        const sats = [];
        for (const id of prns) {
            let rec = '';
            for (let k = 0; k < nLines; k++) rec += (lines[i + k] || '').padEnd(80);
            i += nLines;
            if (id[0] !== 'G' && id[0] !== ' ') continue;
            const o = { prn: parseInt(id.slice(1), 10) };
            if (!(o.prn > 0)) continue;
            types.forEach((t, k) => { const v = num(rec.slice(k * 16, k * 16 + 14)); if (v) o[t] = v; });
            sats.push(o);
        }
        if (flag > 1) continue;
        const { week, tow } = REF.gpsTime(y, mo, d, h, mi, sec);
        epochs.push({ week, tow, sats });
    }
    return { approx, types, epochs };
}
