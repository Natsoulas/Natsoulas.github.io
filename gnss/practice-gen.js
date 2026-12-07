// Randomized practice problems. Each generator returns a fresh numeric problem with its own
// worked solution, so practice never runs out and answers can't be memorized.

const C = 299792458, G0 = 9.80665;
const FREQ = { L1: 1575.42e6, L2: 1227.60e6, L5: 1176.45e6, E5b: 1207.14e6 };
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const rnd = (lo, hi, step = 1) => lo + step * Math.floor(Math.random() * (Math.round((hi - lo) / step) + 1));
const db = (x) => 10 * Math.log10(x);
const lin = (d) => Math.pow(10, d / 10);
const f = (v, d = 2) => Number(v.toFixed(d)).toLocaleString('en-US', { maximumFractionDigits: d });

export const GENERATORS = [
    // ---------- Chapter 1: ranging ----------
    { id: 'clk-range', ch: 'ch-ranging', gen() {
        const ns = pick([5, 10, 33, 100, 250, 1000, 3000]);
        return { q: `A receiver clock is off by ${ns} ns. What common range error does that cause?`, unit: 'm', answer: C * ns * 1e-9,
            why: `\\(c\\,\\delta t = 2.998\\times10^8 \\cdot ${ns}\\times10^{-9} = ${f(C * ns * 1e-9)}\\) m. Rule of thumb: 1 ns ≈ 30 cm.` };
    } },
    { id: 'transit', ch: 'ch-ranging', gen() {
        const [sys, alt] = pick([['GPS', 20200], ['GLONASS', 19100], ['Galileo', 23222], ['BeiDou MEO', 21528]]);
        return { q: `A ${sys} satellite at ${f(alt, 0)} km altitude is at zenith. Signal travel time?`, unit: 'ms', answer: (alt * 1e3) / C * 1e3,
            why: `\\(${alt}\\times10^3 / c = ${f((alt * 1e3) / C * 1e3)}\\) ms.` };
    } },
    { id: 'doppler', ch: 'ch-ranging', gen() {
        const v = rnd(150, 900, 50), band = pick(['L1', 'L5']);
        const lam = C / FREQ[band];
        return { q: `Range-rate to a satellite is ${v} m/s. Magnitude of the ${band} carrier Doppler?`, unit: 'Hz', answer: v / lam,
            why: `\\(|f_D| = |\\dot\\rho|/\\lambda = ${v}/${f(lam, 4)} = ${f(v / lam, 0)}\\) Hz.` };
    } },
    { id: 'sagnac', ch: 'ch-ranging', gen() {
        const tau = rnd(67, 86, 1);
        const d = 7.2921151467e-5 * 6378137 * tau * 1e-3;
        return { q: `During a ${tau} ms signal flight, how far does a receiver on the equator move due to Earth's rotation?`, unit: 'm', answer: d,
            why: `\\(\\dot\\Omega_e R_E \\tau = 7.292\\times10^{-5}\\cdot 6.378\\times10^6 \\cdot ${tau / 1000} = ${f(d)}\\) m — why the Sagnac correction matters.` };
    } },
    { id: 'week', ch: 'ch-ranging', gen() {
        const days = rnd(0, 6), h = rnd(0, 23), m = rnd(0, 59);
        const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        const tow = days * 86400 + h * 3600 + m * 60;
        return { q: `What is the GPS time of week for ${names[days]} ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00 GPST?`, unit: 's', answer: tow, tol: 0.0001,
            why: `TOW counts from Sunday 00:00: \\(${days}\\cdot 86400 + ${h}\\cdot 3600 + ${m}\\cdot 60 = ${tow}\\) s.` };
    } },

    // ---------- Chapter 2: signals ----------
    { id: 'chip', ch: 'ch-signals', gen() {
        const [name, rc] = pick([['C/A', 1.023], ['L5', 10.23], ['P(Y)', 10.23], ['L2C (time-multiplexed)', 1.023], ['GLONASS L1OF', 0.511]]);
        return { q: `Chip length of the ${name} code (${rc} Mchip/s)?`, unit: 'm', answer: C / (rc * 1e6),
            why: `\\(c/R_c = ${f(C / (rc * 1e6))}\\) m.` };
    } },
    { id: 'pgain', ch: 'ch-signals', gen() {
        const n = pick([1023, 2046, 4092, 10230, 511]);
        return { q: `Processing gain of correlating over one period of a ${n}-chip code?`, unit: 'dB', answer: db(n),
            why: `\\(10\\log_{10}${n} = ${f(db(n))}\\) dB.` };
    } },
    { id: 'codedop', ch: 'ch-signals', gen() {
        const fd = rnd(500, 4800, 100), [band, rc, key] = pick([['L1 C/A', 1.023e6, 'L1'], ['L5', 10.23e6, 'L5']]);
        const fc = FREQ[key];
        return { q: `${band} carrier Doppler is ${fd} Hz. Code Doppler?`, unit: 'chips/s', answer: (fd * rc) / fc,
            why: `\\(f_D R_c / f_c = ${fd}\\cdot ${rc / 1e6}/${fc / 1e6} = ${f((fd * rc) / fc, 3)}\\) chips/s.` };
    } },

    // ---------- Chapter 3: acquisition ----------
    { id: 'postsnr', ch: 'ch-acq', gen() {
        const cn0 = rnd(25, 50), T = pick([1, 2, 5, 10, 20]);
        return { q: `Coherent post-correlation SNR for C/N₀ = ${cn0} dB-Hz and T = ${T} ms?`, unit: 'dB', answer: cn0 + db(T * 1e-3), abs: 0.05,
            why: `\\(\\mathrm{SNR} = C/N_0 + 10\\log_{10}T = ${cn0} ${f(db(T * 1e-3), 1)} = ${f(cn0 + db(T * 1e-3), 1)}\\) dB.` };
    } },
    { id: 'cells', ch: 'ch-acq', gen() {
        const fmax = pick([5, 7, 10]), T = pick([1, 2, 5]);
        const bins = 2 * Math.round(fmax * 1000 / (500 / T)) + 1;
        return { q: `How many cells in a search over ±${fmax} kHz with bins 1/(2T) apart, T = ${T} ms, half-chip steps over the C/A code?`, unit: 'cells', answer: bins * 2046, tol: 0.001,
            why: `Bin spacing \\(1/(2T) = ${500 / T}\\) Hz → ${bins} bins; × 2046 code phases = ${f(bins * 2046, 0)}.` };
    } },
    { id: 'needT', ch: 'ch-acq', gen() {
        const cn0 = rnd(26, 38), snr = rnd(10, 16);
        return { q: `What coherent integration time gives a ${snr} dB post-correlation SNR at ${cn0} dB-Hz?`, unit: 'ms', answer: lin(snr - cn0) * 1e3,
            why: `\\(T = 10^{(${snr}-${cn0})/10} = ${f(lin(snr - cn0) * 1e3)}\\) ms${lin(snr - cn0) > 0.02 ? ' — beyond 20 ms you need a pilot channel or data wipe-off' : ''}.` };
    } },
    { id: 'straddle', ch: 'ch-acq', gen() {
        const k = pick([2, 3, 4, 6]);
        const x = Math.PI / k;
        const loss = -20 * Math.log10(Math.sin(x) / x);
        return { q: `During acquisition the Doppler error is 1/(${k}T). Amplitude loss from the sinc response, in dB?`, unit: 'dB', answer: loss,
            why: `\\(|\\mathrm{sinc}(\\pi\\Delta fT)|\\) with \\(\\Delta fT = 1/${k}\\): \\(\\sin(\\pi/${k})/(\\pi/${k}) = ${f(Math.sin(x) / x, 3)}\\) → ${f(loss)} dB.` };
    } },

    // ---------- Chapter 4: code tracking ----------
    { id: 'dll', ch: 'ch-dll', gen() {
        const cn0 = rnd(30, 48), Bn = pick([0.5, 1, 2]), d = pick([1, 0.5, 0.2, 0.1]), T = 0.02;
        const x = lin(cn0);
        const s = Math.sqrt((Bn * d) / (2 * x) * (1 + 2 / (T * x * (2 - d)))) * (C / 1.023e6);
        return { q: `Non-coherent EML DLL on C/A: C/N₀ = ${cn0} dB-Hz, B<sub>n</sub> = ${Bn} Hz, d = ${d} chip, T = 20 ms. Thermal σ?`, unit: 'm', answer: s,
            why: `\\(\\sqrt{\\tfrac{B_n d}{2C/N_0}\\left(1+\\tfrac{2}{TC/N_0(2-d)}\\right)}\\cdot 293.05 = ${f(s)}\\) m (Kaplan eq. 8.90).` };
    } },
    { id: 'mpdelay', ch: 'ch-dll', gen() {
        const ns = rnd(5, 60, 5), sig = pick([['C/A', 1.023e6], ['L5', 10.23e6]]);
        return { q: `A reflection arrives ${ns} ns after the direct signal. Excess delay in ${sig[0]} chips?`, unit: 'chips', answer: ns * 1e-9 * sig[1],
            why: `\\(${ns}\\,\\mathrm{ns}\\times R_c = ${f(ns * 1e-9 * sig[1], 4)}\\) chips (${f(ns * 0.2998, 1)} m).` };
    } },

    // ---------- Chapter 5: carrier tracking ----------
    { id: 'pll', ch: 'ch-pll', gen() {
        const cn0 = rnd(25, 45), Bn = pick([2, 5, 10, 15, 18]), T = pick([1, 5, 10, 20]) * 1e-3;
        const x = lin(cn0);
        const s = (180 / Math.PI) * Math.sqrt((Bn / x) * (1 + 1 / (2 * T * x)));
        return { q: `Costas PLL: C/N₀ = ${cn0} dB-Hz, B<sub>n</sub> = ${Bn} Hz, T = ${T * 1e3} ms. Thermal σ?`, unit: 'deg', answer: s,
            why: `\\(\\tfrac{180}{\\pi}\\sqrt{\\tfrac{B_n}{C/N_0}\\left(1+\\tfrac{1}{2TC/N_0}\\right)} = ${f(s)}°\\) (Kaplan eq. 8.71).` };
    } },
    { id: 'pllmm', ch: 'ch-pll', gen() {
        const deg = rnd(2, 20), band = pick(['L1', 'L2', 'L5']);
        const mm = (deg / 360) * (C / FREQ[band]) * 1e3;
        return { q: `A ${deg}° phase error on ${band} is how much range?`, unit: 'mm', answer: mm,
            why: `\\(\\lambda\\,\\theta/360° = ${f(C / FREQ[band], 4)}\\cdot ${deg}/360 = ${f(mm)}\\) mm.` };
    } },
    { id: 'jerk', ch: 'ch-pll', gen() {
        const Bn = pick([10, 12, 15, 18, 20]), j = pick([2, 5, 10]), band = pick(['L1', 'L2']);
        const jd = (j * G0 * 360 * FREQ[band]) / C;
        const th = (0.4828 * jd) / Bn ** 3;
        return { q: `Third-order PLL, B<sub>n</sub> = ${Bn} Hz, LOS jerk ${j} g/s on ${band}. Dynamic stress error?`, unit: 'deg', answer: th,
            why: `\\(\\dddot R = ${j}\\cdot 9.807\\cdot 360/\\lambda = ${f(jd, 0)}\\) °/s³; \\(\\theta_e = 0.4828\\,\\dddot R/B_n^3 = ${f(th)}°\\) (eq. 8.79).` };
    } },
    { id: 'gsens', ch: 'ch-pll', gen() {
        const sg = pick([0.5, 1, 2, 5]), g = pick([1, 3, 6, 9]), band = pick(['L1', 'L5']);
        return { q: `Oscillator g-sensitivity ${sg}×10⁻⁹/g under a ${g} g load. Frequency shift at ${band}?`, unit: 'Hz', answer: sg * 1e-9 * g * FREQ[band],
            why: `\\(S_g G f_L = ${sg}\\times10^{-9}\\cdot ${g}\\cdot ${FREQ[band] / 1e6}\\times10^6 = ${f(sg * 1e-9 * g * FREQ[band])}\\) Hz, common to all channels.` };
    } },

    // ---------- Chapter 6: errors ----------
    { id: 'iono', ch: 'ch-errors', gen() {
        const tec = rnd(5, 120, 5), band = pick(['L1', 'L2', 'L5']);
        const d = (40.3 * tec * 1e16) / FREQ[band] ** 2;
        return { q: `Group delay on ${band} for a slant TEC of ${tec} TECU?`, unit: 'm', answer: d,
            why: `\\(40.3\\cdot ${tec}\\times10^{16}/f^2 = ${f(d)}\\) m.` };
    } },
    { id: 'ionoratio', ch: 'ch-errors', gen() {
        const dl1 = rnd(2, 30), band = pick(['L2', 'L5']);
        const d = dl1 * (FREQ.L1 / FREQ[band]) ** 2;
        return { q: `The L1 iono delay is ${dl1} m. What is it on ${band}?`, unit: 'm', answer: d,
            why: `Scale by \\((f_{L1}/f)^2 = ${f((FREQ.L1 / FREQ[band]) ** 2, 3)}\\): ${f(d)} m.` };
    } },
    { id: 'ifgain', ch: 'ch-errors', gen() {
        const [a, b] = pick([['L1', 'L2'], ['L1', 'L5'], ['L1', 'E5b'], ['L2', 'L5']]);
        const g = Math.sqrt(FREQ[a] ** 4 + FREQ[b] ** 4) / (FREQ[a] ** 2 - FREQ[b] ** 2);
        return { q: `Noise amplification of the ${a}/${b} ionosphere-free combination (equal, independent noise)?`, unit: '×', answer: g,
            why: `\\(\\sqrt{f_1^4+f_2^4}/(f_1^2-f_2^2) = ${f(g)}\\). ${a}/${b} ${g > 5 ? 'is a poor pair: the frequencies are too close.' : ''}` };
    } },
    { id: 'uere', ch: 'ch-errors', gen() {
        const parts = [['clock', rnd(2, 8) / 10], ['ephemeris', rnd(2, 6) / 10], ['iono', pick([0.1, 0.3, 1, 2, 4, 7])], ['tropo', rnd(1, 4) / 10], ['noise', rnd(1, 5) / 10], ['multipath', rnd(1, 10) / 10]];
        const u = Math.sqrt(parts.reduce((s, p) => s + p[1] ** 2, 0));
        return { q: `RSS UERE for ${parts.map((p) => `${p[0]} ${p[1]} m`).join(', ')}?`, unit: 'm', answer: u,
            why: `\\(\\sqrt{\\sum\\sigma_i^2} = ${f(u)}\\) m.` };
    } },
    { id: 'relclk', ch: 'ch-errors', gen() {
        const e = pick([0.002, 0.005, 0.01, 0.015, 0.02]);
        const r = 4.442807633e-10 * e * Math.sqrt(26560e3) * C;
        return { q: `Maximum relativistic eccentricity correction for e = ${e}, a = 26,560 km?`, unit: 'm', answer: r,
            why: `\\(|F|e\\sqrt{a}\\,c = 4.4428\\times10^{-10}\\cdot ${e}\\cdot 5153.6\\cdot c = ${f(r)}\\) m.` };
    } },

    // ---------- Chapter 7–8: geometry, integrity ----------
    { id: 'dopx', ch: 'ch-dop', gen() {
        const dop = rnd(10, 40) / 10, u = pick([0.6, 1, 2, 5, 7]), kind = pick(['PDOP', 'HDOP', 'VDOP']);
        return { q: `${kind} = ${dop} and UERE = ${u} m. 1σ ${kind === 'PDOP' ? '3D' : kind === 'HDOP' ? 'horizontal' : 'vertical'} error?`, unit: 'm', answer: dop * u,
            why: `DOP × UERE = ${f(dop * u)} m.` };
    } },
    { id: 'hv', ch: 'ch-dop', gen() {
        const h = rnd(8, 20) / 10, v = rnd(12, 35) / 10;
        return { q: `HDOP = ${h}, VDOP = ${v}. PDOP?`, unit: '', answer: Math.hypot(h, v),
            why: `\\(\\sqrt{${h}^2 + ${v}^2} = ${f(Math.hypot(h, v))}\\).` };
    } },
    { id: 'dof', ch: 'ch-raim', gen() {
        const n = rnd(6, 14), multi = pick([false, true]);
        const st = multi ? 5 : 4;
        return { q: `${n} satellites${multi ? ' from two constellations (one extra inter-system clock state)' : ''}. Degrees of freedom of the RAIM χ² test?`, unit: 'dof', answer: n - st, tol: 0,
            why: `N − states = ${n} − ${st} = ${n - st}.` };
    } },

    // ---------- Chapter 14: raw measurements ----------
    { id: 'gftec', ch: 'ch-raw', gen() {
        const dP = rnd(5, 120) / 10;
        const tec = dP * (FREQ.L1 ** 2 * FREQ.L2 ** 2) / (40.3 * (FREQ.L1 ** 2 - FREQ.L2 ** 2)) / 1e16;
        return { q: `P2 − P1 = ${dP} m (biases removed). Slant TEC?`, unit: 'TECU', answer: tec,
            why: `\\(\\mathrm{TEC} = (P_2 - P_1)\\,f_1^2f_2^2/(40.3(f_1^2 - f_2^2)) = ${f(tec, 1)}\\) TECU — about 9.5 TECU per meter.` };
    } },
    { id: 'obliq', ch: 'ch-raw', gen() {
        const e = pick([5, 10, 15, 20, 30, 45, 60]);
        const x = (6371 / 6721) * Math.cos((e * Math.PI) / 180);
        const M = 1 / Math.sqrt(1 - x * x);
        return { q: `Thin-shell (350 km) ionospheric mapping factor at ${e}° elevation?`, unit: '×', answer: M,
            why: `\\(M = [1 - (R_E\\cos el/(R_E + h_I))^2]^{-1/2} = ${f(M, 3)}\\).` };
    } },
    { id: 'diverge', ch: 'ch-raw', gen() {
        const dtec = rnd(1, 15);
        const d = 2 * dtec * 40.3e16 / FREQ.L1 ** 2;
        return { q: `Slant TEC rises by ${dtec} TECU during a Hatch-filter window. How far apart do L1 code and carrier drift?`, unit: 'm', answer: d,
            why: `Code is delayed and carrier advanced by \\(I\\), so code − carrier changes by \\(2\\Delta I = 2\\cdot ${dtec}\\cdot 0.162 = ${f(d)}\\) m.` };
    } },
    { id: 'drift', ch: 'ch-raw', gen() {
        const ppm = pick([0.2, 0.5, 1, 1.4, 2, 5]);
        return { q: `A receiver oscillator is off by ${ppm} ppm. What common range-rate offset does that put on every satellite?`, unit: 'm/s', answer: ppm * 1e-6 * C,
            why: `\\(c\\,\\dot{\\delta t} = ${ppm}\\times10^{-6}\\cdot c = ${f(ppm * 1e-6 * C, 0)}\\) m/s — absorbed by the fourth velocity unknown.` };
    } },

    // ---------- Chapter 9: beyond ----------
    { id: 'wl', ch: 'ch-beyond', gen() {
        const [a, b] = pick([['L1', 'L2'], ['L1', 'L5'], ['L2', 'L5']]);
        const l = (C / (FREQ[a] - FREQ[b])) * 100;
        return { q: `Wide-lane wavelength for ${a} − ${b}?`, unit: 'cm', answer: l,
            why: `\\(c/(f_1 - f_2) = ${f(l, 1)}\\) cm.` };
    } },
    { id: 'quarter', ch: 'ch-beyond', gen() {
        const band = pick(['L1', 'L2', 'L5']), deg = pick([45, 90, 180]);
        const cm = (deg / 360) * (C / FREQ[band]) * 100;
        return { q: `A ${deg}° carrier tracking error on ${band} corresponds to how many cm?`, unit: 'cm', answer: cm,
            why: `\\(\\lambda\\cdot ${deg}/360 = ${f(cm)}\\) cm.` };
    } },
];
