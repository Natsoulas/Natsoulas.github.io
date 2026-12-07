// Idealized GPS constellation, geodesy and DOP. Units: meters, seconds, radians.
import { matInv, matMul, matT, store } from './common.js';

export const MU = 3.986004418e14;
export const OMEGA_E = 7.2921151467e-5;
export const R_E = 6378137;
export const F_WGS = 1 / 298.257223563;
export const GPS_A = 26559700;
export const GPS_INC = 55 * Math.PI / 180;
export const N_MOTION = Math.sqrt(MU / GPS_A ** 3); // ≈ 1.4585e-4 rad/s → 11 h 58 min period

const D2R = Math.PI / 180;

// Walker-delta 24/6/1: six planes 60° apart in RAAN, four slots per plane, 15° phasing between planes.
export const SATS = [];
for (let p = 0; p < 6; p++) {
    for (let s = 0; s < 4; s++) {
        SATS.push({ prn: SATS.length + 1, plane: p, raan: p * 60 * D2R, u0: (s * 90 + p * 15 + 7) * D2R });
    }
}

// Inertial (ECI) position of a satellite at time t.
export function satEci(sat, t) {
    const u = sat.u0 + N_MOTION * t;
    const cu = Math.cos(u), su = Math.sin(u), cO = Math.cos(sat.raan), sO = Math.sin(sat.raan);
    const ci = Math.cos(GPS_INC), si = Math.sin(GPS_INC);
    return [GPS_A * (cu * cO - su * ci * sO), GPS_A * (cu * sO + su * ci * cO), GPS_A * su * si];
}

export function eciToEcef([x, y, z], t) {
    const th = OMEGA_E * t;
    const c = Math.cos(th), s = Math.sin(th);
    return [c * x + s * y, -s * x + c * y, z];
}

export function geodeticToEcef(latDeg, lonDeg, h = 0) {
    const lat = latDeg * D2R, lon = lonDeg * D2R;
    const e2 = F_WGS * (2 - F_WGS);
    const N = R_E / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
    return [
        (N + h) * Math.cos(lat) * Math.cos(lon),
        (N + h) * Math.cos(lat) * Math.sin(lon),
        (N * (1 - e2) + h) * Math.sin(lat),
    ];
}

// Rows of the ECEF→ENU rotation at a geodetic latitude/longitude.
export function enuBasis(latDeg, lonDeg) {
    const lat = latDeg * D2R, lon = lonDeg * D2R;
    const sl = Math.sin(lat), cl = Math.cos(lat), so = Math.sin(lon), co = Math.cos(lon);
    return [[-so, co, 0], [-sl * co, -sl * so, cl], [cl * co, cl * so, sl]];
}

// Azimuth/elevation (radians) of every satellite seen from a receiver.
export function skyView(latDeg, lonDeg, t) {
    const rx = geodeticToEcef(latDeg, lonDeg);
    const B = enuBasis(latDeg, lonDeg);
    return SATS.map((sat) => {
        const s = eciToEcef(satEci(sat, t), t);
        const d = [s[0] - rx[0], s[1] - rx[1], s[2] - rx[2]];
        const r = Math.hypot(...d);
        const e = (B[0][0] * d[0] + B[0][1] * d[1] + B[0][2] * d[2]) / r;
        const n = (B[1][0] * d[0] + B[1][1] * d[1] + B[1][2] * d[2]) / r;
        const u = (B[2][0] * d[0] + B[2][1] * d[1] + B[2][2] * d[2]) / r;
        return { prn: sat.prn, plane: sat.plane, az: Math.atan2(e, n), el: Math.asin(u), range: r };
    });
}

// Geometry matrix rows in ENU for (E, N, U, c·δt): ∂ρ/∂u = −(unit LOS), ∂ρ/∂(cδt) = 1.
export function geometryRow(az, el) {
    const ce = Math.cos(el);
    return [-ce * Math.sin(az), -ce * Math.cos(az), -Math.sin(el), 1];
}

// DOPs and the cofactor matrix (HᵀH)⁻¹ for a list of {az, el}.
export function dop(sats) {
    if (sats.length < 4) return null;
    const H = sats.map((s) => geometryRow(s.az, s.el));
    const Q = matInv(matMul(matT(H), H));
    if (!Q) return null;
    const [qe, qn, qu, qt] = [Q[0][0], Q[1][1], Q[2][2], Q[3][3]];
    if ([qe, qn, qu, qt].some((q) => !(q > 0) || q > 1e8)) return null;
    return {
        H, Q,
        GDOP: Math.sqrt(qe + qn + qu + qt),
        PDOP: Math.sqrt(qe + qn + qu),
        HDOP: Math.sqrt(qe + qn),
        VDOP: Math.sqrt(qu),
        TDOP: Math.sqrt(qt),
    };
}

// State shared by the hero globe, the sky plot and the error budget.
export const shared = store({
    lat: 34.05, lon: -118.25, // Los Angeles
    t: 0, // seconds since epoch
    mask: 10, // elevation mask, degrees
    uere: 0.6, // meters (Kaplan Table 10.3 dual-frequency)
    dop: null,
});

export function visibleSats(st = shared.state) {
    return skyView(st.lat, st.lon, st.t).filter((s) => s.el >= st.mask * D2R);
}

export function refreshDop() {
    const d = dop(visibleSats());
    const o = shared.state.dop;
    if (o && d && Math.abs(o.GDOP - d.GDOP) < 1e-9 && o.H.length === d.H.length) return;
    if (!o && !d) return;
    shared.set({ dop: d }, 'dop');
}
