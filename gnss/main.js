// Wires the chapters together: figures, lab missions, problem sets and the progress HUD.
import { $, el } from './common.js';
import { challenges, problemSet, onProgress, totalXp, maxXp, rankFor, RANKS, chapterProgress } from './game.js';
import { initRanging } from './ranging.js';
import { initCorrelation, initAcquisition } from './codes.js';
import { initDLL, initPLL } from './tracking.js';
import { initGeometry, initRaim } from './geometry.js';
import { initBudget } from './budget.js';
import { initReceiverTrack } from './rx-lab.js';
import { initPractice } from './practice.js';
import { initRawLab } from './rx-raw.js';

const C_LIGHT = 299792458, F1 = 1575.42e6, F2 = 1227.6e6, F5 = 1176.45e6;
const LAM1 = C_LIGHT / F1;

function chapter(id) { return document.getElementById(id); }
function safe(name, fn) {
    try { fn(); } catch (e) {
        console.error(`[gnss] ${name} failed`, e);
    }
}

// Runs a figure and connects its state reports to that chapter's missions.
function lab(chId, figSel, init, missions) {
    const ch = chapter(chId);
    const fig = ch.querySelector(figSel);
    const poll = challenges(ch.querySelector('.missions-slot') || ch, chId, missions);
    safe(chId, () => init(fig, poll));
}

// ---------- Chapter 1: ranging ----------
lab('ch-ranging', '.figure', initRanging, [
    { id: 'lie', xp: 25, title: 'The clock lies', desc: 'Set |δt| ≥ 3 ms while the receiver solves only for x, y. Watch the fix land hundreds of km away.', check: (s) => !s.solveClock && Math.abs(s.clockMs) >= 3 && s.ok && s.err > 300e3 },
    { id: 'fourth', xp: 35, title: 'One more equation', desc: 'With |δt| ≥ 5 ms and no noise, solve for c·δt too and get the fix within 1 m.', check: (s) => s.solveClock && Math.abs(s.clockMs) >= 5 && s.noiseKm === 0 && s.ok && s.err < 1 },
    { id: 'under', xp: 25, title: 'Underdetermined', desc: 'Drag satellites below the horizon until the clock-solving receiver has too few ranges.', check: (s) => s.solveClock && s.nUse >= 3 && !s.ok },
    { id: 'flat', xp: 20, title: 'Circles are lines', desc: 'Zoom to the 500 km view: locally every range circle is a straight line — that is why linearization works.', check: (s) => s.zoom === 2 },
    { id: 'leo', xp: 25, title: 'Spaceborne receiver', desc: 'Drag the receiver to ≥ 400 km altitude and still get a clock-solved fix within 1 km.', check: (s) => s.alt >= 400e3 && s.solveClock && s.ok && s.err < 1e3 },
]);

// ---------- Chapter 2: codes ----------
lab('ch-signals', '.figure', initCorrelation, [
    { id: 'align', xp: 25, title: 'Find the delay', desc: 'Line the replica up with the received code to within 0.1 chip (R > 0.9).', check: (s) => s.rep === s.sigPrn && Math.abs(s.tau - s.tau0) < 0.1 && s.r > 0.85 },
    { id: 'buried', xp: 35, title: 'Below the noise floor', desc: 'Drop the per-chip SNR to −15 dB or lower and still sit on the peak (within 0.15 chip).', check: (s) => s.rep === s.sigPrn && s.snrDb <= -15 && Math.abs(s.tau - s.tau0) < 0.15 },
    { id: 'cdma', xp: 20, title: 'Code-division', desc: 'Correlate with a different PRN at the true delay and see nothing (|R| < 0.1).', check: (s) => s.rep !== s.sigPrn && Math.abs(s.tau - s.tau0) < 0.3 && Math.abs(s.r) < 0.1 },
]);

// ---------- Chapter 3: acquisition ----------
lab('ch-acq', '.figure', initAcquisition, [
    { id: 'first', xp: 25, title: 'First light', desc: 'Acquire any satellite in view (correct code phase).', check: (s) => s.right },
    { id: 'weak', xp: 35, title: 'Weak signal', desc: 'Acquire a satellite at ≤ 36 dB-Hz.', check: (s) => s.right && s.cn0 <= 36 },
    { id: 'nearfar', xp: 30, title: 'Near–far', desc: 'Get a "false alarm" on a PRN that is not in view — caused by a strong satellite\'s cross-correlation sidelobe.', check: (s) => s.detected && !s.inView },
    { id: 'deep', xp: 50, title: 'Under the canopy', desc: 'Acquire a satellite at ≤ 28 dB-Hz (use attenuation; you will need long T and K).', check: (s) => s.right && s.cn0 <= 28 },
]);

// ---------- Chapter 4: code tracking ----------
lab('ch-dll', '.figure', initDLL, [
    { id: 'narrow', xp: 30, title: 'Narrow correlator', desc: 'C/A, α ≥ 0.5, delay 100–200 m, φ = 0°: get |bias| < 8 m by choosing d.', check: (s) => s.sig === 'ca' && s.a >= 0.5 && s.delayM >= 100 && s.delayM <= 200 && s.phi === 0 && Math.abs(s.biasM) < 8 },
    { id: 'wide', xp: 30, title: 'Chip rate beats multipath', desc: 'Same reflection (α ≥ 0.5, delay ≥ 60 m) on L5 with |bias| < 0.5 m.', check: (s) => s.sig === 'l5' && s.a >= 0.5 && s.delayM >= 60 && Math.abs(s.biasM) < 0.5 },
    { id: 'neg', xp: 20, title: 'Destructive interference', desc: 'Find a reflection that pulls the pseudorange short by more than 10 m.', check: (s) => s.biasM < -10 },
    { id: 'thermal', xp: 25, title: 'Sub-half-meter jitter', desc: 'At C/N₀ ≤ 35 dB-Hz on C/A, get thermal σ below 0.5 m.', check: (s) => s.sig === 'ca' && s.cn0 <= 35 && s.sigmaM < 0.5 },
]);

// ---------- Chapter 5: carrier tracking ----------
lab('ch-pll', '.figure', initPLL, [
    { id: 'quiet', xp: 25, title: 'Hold the lock', desc: 'No dynamics (accel 0), C/N₀ ≤ 28 dB-Hz, zero cycle slips.', check: (s) => s.accG === 0 && s.cn0 <= 28 && s.slips === 0 },
    { id: 'turn', xp: 40, title: 'Survive the pull-up', desc: 'Unaided, ≥ 4 g with ≥ 3 g/s jerk at ≤ 38 dB-Hz, zero slips. Pick B<sub>n</sub> and order wisely.', check: (s) => !s.aid && s.accG >= 4 && s.jerkG >= 3 && s.cn0 <= 38 && s.slips === 0 },
    { id: 'aided', xp: 45, title: 'Aided narrowband', desc: 'INS-aided, ≥ 3 g, C/N₀ ≤ 24 dB-Hz, zero slips. (Longer predetection integration helps — why?)', check: (s) => s.aid && s.accG >= 3 && s.cn0 <= 24 && s.slips === 0 },
]);

// ---------- Chapter 6: error budget ----------
lab('ch-errors', '.figure', initBudget, [
    { id: 'single', xp: 15, title: 'Single-frequency reality', desc: 'Switch to a single-frequency receiver and read off the UERE.', check: (s) => s.mode === 'single' && s.uere > 5 },
    { id: 'storm', xp: 25, title: 'Storm at low elevation', desc: 'Make the slant L1 iono delay exceed 40 m.', check: (s) => s.slantL1 > 40 },
    { id: 'meter', xp: 30, title: 'Sub-meter 3D', desc: 'Adjust the budget so PDOP × UERE is below 1 m (you may need to tune the sky plot too).', check: (s) => s.touched && s.pdop && s.uere * s.pdop < 1 },
]);

// ---------- Chapter 7: geometry ----------
lab('ch-dop', '.figure', initGeometry, [
    { id: 'bad', xp: 20, title: 'Terrible geometry', desc: 'Make PDOP exceed 10.', check: (s) => s.dop && s.dop.PDOP > 10 },
    { id: 'four', xp: 35, title: 'The best four', desc: 'In the sandbox, use exactly 4 satellites with PDOP < 1.8.', check: (s) => s.mode === 'sandbox' && s.n === 4 && s.dop && s.dop.PDOP < 1.8 },
    { id: 'vert', xp: 25, title: 'Why vertical is worse', desc: 'Find a geometry where VDOP > 2 × HDOP — drag satellites in the sandbox, or raise the mask to 20°+.', check: (s) => (s.mode === 'sandbox' || s.mask >= 20) && s.dop && s.dop.VDOP > 2 * s.dop.HDOP },
    { id: 'pole', xp: 20, title: 'The polar hole', desc: 'With the real constellation, go to |latitude| ≥ 80° with a 10°+ mask.', check: (s) => s.mode === 'live' && Math.abs(s.lat) >= 80 && s.mask >= 10 },
]);

// ---------- Chapter 8: integrity ----------
lab('ch-raim', '.figure', initRaim, [
    { id: 'detect', xp: 25, title: 'Trip the alarm', desc: 'Inject a fault large enough that the χ² test detects it.', check: (s) => !s.mystery && s.fault && s.detected },
    { id: 'hidden', xp: 35, title: 'A fault that hides', desc: 'Find a satellite where a fault ≥ 30 m goes undetected (low redundancy or tiny Sᵢᵢ).', check: (s) => !s.mystery && s.fault && s.bias >= 30 && !s.detected && !s.excludedFault && s.ok },
    { id: 'mystery', xp: 50, title: 'Catch the liar', desc: 'Solve a Mystery fault with a single exclusion.', check: (s) => s.mystery && s.solved && s.guesses === 1 },
]);

// =====================================================================================
// Problem sets
// =====================================================================================
const PS = {
    'ch-ranging': [
        { type: 'num', q: 'A receiver clock is off by 1 µs. How large is the resulting common pseudorange error?', answer: 299.79, unit: 'm', tol: 0.01, why: '\\(c\\,\\delta t = 2.998\\times10^8 \\cdot 10^{-6} \\approx 300\\) m. Every pseudorange is offset by the same amount, which is exactly why it can be estimated as a fourth unknown.' },
        { type: 'num', q: 'A GPS satellite at 20,200 km altitude is at zenith. What is the signal transit time?', answer: 67.38, unit: 'ms', tol: 0.02, why: '\\(20.2\\times10^6 / c \\approx 67.4\\) ms. Over 0.067 s the Earth rotates ~30 m at the equator — the Sagnac correction you must apply when working in ECEF.' },
        { type: 'mc', q: 'Linearizing \\(\\rho_i = \\lVert \\mathbf{s}_i-\\mathbf{u}\\rVert + c\\delta t\\) about \\(\\hat{\\mathbf{u}}\\) gives rows of \\(H\\) equal to:', options: ['\\([\\hat{\\mathbf{a}}_i^T,\\ 0]\\)', '\\([-\\hat{\\mathbf{a}}_i^T,\\ 1]\\), with \\(\\hat{\\mathbf{a}}_i\\) the unit LOS from receiver to satellite', '\\([\\mathbf{s}_i^T,\\ 1]\\)', '\\([-\\hat{\\mathbf{a}}_i^T,\\ c]\\) with δt in seconds'], answer: 1, why: '\\(\\partial\\rho/\\partial\\mathbf{u} = -(\\mathbf{s}-\\mathbf{u})/\\lVert\\mathbf{s}-\\mathbf{u}\\rVert\\) and \\(\\partial\\rho/\\partial(c\\delta t)=1\\). Kaplan §2.5.2 (eq. 2.54–2.55) defines \\(\\Delta\\rho = \\hat\\rho - \\rho\\) (predicted minus measured), so its rows are \\([\\mathbf{a}_j^T,\\ 1]\\) with unknowns \\((\\Delta\\mathbf{x}, -c\\Delta t_u)\\): the same equation with every sign flipped.' },
        { type: 'num', q: 'A satellite\'s range-rate to a static user is −800 m/s (approaching). What is the magnitude of the L1 carrier Doppler?', answer: 4204, unit: 'Hz', tol: 0.01, why: '\\(f_D = -\\dot\\rho/\\lambda_{L1} = 800/0.1903 \\approx 4.2\\) kHz — the origin of the ±5 kHz acquisition search range for a static user.' },
        { type: 'mc', q: 'Velocity from Doppler (Kaplan §2.6) uses the same geometry matrix. The fourth unknown there is:', options: ['receiver clock bias', 'receiver clock drift (frequency offset)', 'satellite clock drift', 'Earth-rotation rate'], answer: 1, why: 'Differentiate the pseudorange equation: \\(\\dot\\rho_i = -\\hat{\\mathbf{a}}_i^T(\\mathbf{v}_s-\\mathbf{v}_u) + c\\,\\dot{\\delta t}\\). Velocity carries clock drift exactly as position carries clock bias.' },
    ],
    'ch-signals': [
        { type: 'num', q: 'What is the length of one C/A-code chip in meters?', answer: 293.05, unit: 'm', tol: 0.005, why: '\\(c / 1.023\\,\\text{MHz} = 293.05\\) m. P(Y) and L5 chips are 10× shorter (29.3 m).' },
        { type: 'num', q: 'Processing gain of correlating over one full C/A code period?', answer: 30.1, unit: 'dB', tol: 0.01, why: '\\(10\\log_{10}1023 = 30.1\\) dB: the despread bandwidth goes from ~2 MHz to 1 kHz.' },
        { type: 'mc', q: 'The off-peak autocorrelation of a 1023-chip Gold code takes values in:', options: ['{0}', '{−1, −65, 63}/1023', '{±1}/√1023, random', '{−1}/1023 only (maximal-length)'], answer: 1, why: 'Gold codes are three-valued: \\(-1, -t(n), t(n)-2\\) with \\(t(10)=65\\). The −1/1023 single value belongs to an m-sequence, but there are too few m-sequences with good cross-correlation.' },
        { type: 'num', q: 'First null of the BPSK-R(1) power spectral density, measured from the carrier?', answer: 1.023, unit: 'MHz', tol: 0.01, why: '\\(S(f) = T_c\\,\\mathrm{sinc}^2(\\pi f T_c)\\) is zero at \\(f = 1/T_c = 1.023\\) MHz.' },
        { type: 'num', q: 'The L1 carrier Doppler is +4 kHz. What is the code Doppler (C/A)?', answer: 2.597, unit: 'chips/s', tol: 0.02, why: 'Code and carrier are coherently derived: \\(f_{D,code} = f_D\\,R_c/f_{L1} = 4000\\cdot 1.023/1575.42 \\approx 2.6\\) chips/s. Carrier-aided code loops exploit this.' },
        { type: 'mc', q: 'Compared to BPSK-R(1) at the same C/N₀, BOC(1,1) (Galileo E1, L1C):', options: ['has a wider main lobe centered on the carrier', 'splits power away from the carrier, giving a sharper correlation peak and better code accuracy/multipath, at the cost of side-peak ambiguity', 'needs no correlator', 'has a longer chip'], answer: 1, why: 'The square-wave subcarrier moves energy to ±1.023 MHz; larger RMS bandwidth → sharper peak (Kaplan §8.9.10), but the multi-peaked R(τ) can cause false lock.' },
    ],
    'ch-acq': [
        { type: 'num', q: 'Cells searched with ±5 kHz Doppler, bins of 1/(2T), T = 1 ms, half-chip code steps?', answer: 42966, unit: 'cells', tol: 0.001, why: '21 Doppler bins × 2046 code phases = 42,966 cells per PRN.' },
        { type: 'num', q: 'Worst-case Doppler straddle loss when bins are 1/(2T) apart?', answer: 0.91, unit: 'dB', tol: 0.05, why: 'Max offset 1/(4T): \\(|\\mathrm{sinc}(\\pi/4)| = 0.900\\) → 0.91 dB amplitude loss.' },
        { type: 'num', q: 'Post-correlation SNR (dB) for C/N₀ = 40 dB-Hz and T = 1 ms?', answer: 10, unit: 'dB', tol: 0.02, why: '\\(\\mathrm{SNR} = T\\cdot C/N_0 = 10^{-3}\\cdot 10^4 = 10\\) → 10 dB.' },
        { type: 'num', q: 'How long must T be at 30 dB-Hz to reach a 13 dB post-correlation SNR?', answer: 20, unit: 'ms', tol: 0.03, why: '\\(T = 10^{1.3}/10^{3} \\approx 20\\) ms — exactly the L1 C/A data-bit period, which is no coincidence.' },
        { type: 'mc', q: 'Why is coherent integration on L1 C/A practically capped at 20 ms?', options: ['The code repeats every 20 ms', 'The 50 bps navigation data can flip the sign every 20 ms', 'Doppler exceeds the bin width', 'The ADC overflows'], answer: 1, why: 'Bit transitions cancel the coherent sum. Pilot (dataless) channels like L5Q or L1C-P remove this limit (Kaplan §2.4).' },
    ],
    'ch-dll': [
        { type: 'num', q: 'Noncoherent DLL: C/N₀ = 40 dB-Hz, Bₙ = 1 Hz, d = 1 chip, T = 20 ms. Thermal σ on C/A?', answer: 2.08, unit: 'm', tol: 0.03, why: '\\(\\sigma = \\sqrt{\\tfrac{B_n d}{2C/N_0}\\left(1+\\tfrac{2}{T C/N_0 (2-d)}\\right)} = 7.1\\times10^{-3}\\) chips × 293 m.' },
        { type: 'num', q: 'Same, with a narrow correlator d = 0.1?', answer: 0.657, unit: 'm', tol: 0.03, why: 'σ scales roughly with √d: \\(2.24\\times10^{-3}\\) chips = 0.66 m (assuming the front-end bandwidth is wide enough to support d = 0.1).' },
        { type: 'num', q: 'Aircraft multipath excess delays are under ~20 ns (Kaplan §9.5). Express 20 ns in C/A chips.', answer: 0.0205, unit: 'chips', tol: 0.03, why: '20 ns × c = 6.0 m = 0.0205 chip. Such short-delay multipath is unresolvable by any practical correlator.' },
        { type: 'mc', q: 'For a 1-chip E–L spacing and an ideal triangle, multipath with excess delay beyond ≈1.5 chips:', options: ['causes the largest error', 'causes no error — it is resolved', 'causes a constant 0.5-chip bias', 'flips the discriminator sign'], answer: 1, why: 'When the reflected triangle no longer overlaps the E/L correlators (δ > 1 + d/2), the discriminator is unaffected.' },
        { type: 'mc', q: 'Which change does NOT reduce code multipath error?', options: ['Narrower correlator spacing', 'Higher chipping rate (L5)', 'Narrower DLL loop bandwidth', 'Antenna with better low-elevation gain roll-off'], answer: 2, why: 'Bₙ reduces thermal noise, but specular multipath is a bias — averaging does nothing to it (unless the geometry changes fast enough).' },
    ],
    'ch-pll': [
        { type: 'num', q: 'Costas PLL: C/N₀ = 35 dB-Hz, Bₙ = 15 Hz, T = 1 ms. Thermal σ in degrees?', answer: 4.25, unit: 'deg', tol: 0.03, why: '\\(\\sigma = \\tfrac{180}{\\pi}\\sqrt{\\tfrac{B_n}{C/N_0}\\left(1+\\tfrac{1}{2TC/N_0}\\right)} = 4.25°\\) (Kaplan eq. 8.71).' },
        { type: 'num', q: 'Express that phase jitter as an L1 range error.', answer: 2.245, unit: 'mm', tol: 0.03, why: '\\(\\lambda\\,\\sigma/360° = 0.1903 \\cdot 4.25/360 = 2.2\\) mm — three orders of magnitude below code noise.' },
        { type: 'num', q: 'Third-order PLL, Bₙ = 18 Hz, LOS jerk 10 g/s. Steady-state dynamic stress error?', answer: 15.4, unit: 'deg', tol: 0.04, why: '\\(\\dddot R = 98.07/0.1903\\cdot 360 = 1.855\\times10^5\\) °/s³; \\(\\theta_e = 0.4828\\,\\dddot R / B_n^3 = 15.4°\\) (Kaplan eq. 8.79). Kaplan\'s own worked example: 15 Hz and 10 g/s give 26.5°, and the 1/Bₙ³ scaling is why narrow loops need aiding.' },
        { type: 'mc', q: 'Kaplan\'s conservative PLL tracking threshold for a Costas loop is:', options: ['3σ ≤ 90°', '3σ ≤ 45°: one quarter of the Costas discriminator\'s 180° (±90°) pull-in range', '1σ ≤ 45°', '3σ ≤ 15°, with dynamic stress excluded'], answer: 1, why: 'Costas pull-in is ±90°; the rule takes 3σ_PLL = 3σ_j + θ_e ≤ 45°. A pilot (pure PLL) channel gets 90°.' },
        { type: 'num', q: 'An oscillator has g-sensitivity 1×10⁻⁹ per g. Frequency shift at L1 for a 1 g load?', answer: 1.575, unit: 'Hz', tol: 0.02, why: '\\(\\Delta f = S_g f_L G = 10^{-9}\\cdot 1.575\\times10^{9}\\) Hz. It is common to all channels (Kaplan eq. 8.80).' },
        { type: 'mc', q: 'With external velocity aiding, the loop bandwidth is narrowed to ~2 Hz. What now limits tracking?', options: ['Dynamic stress', 'Thermal noise only', 'Oscillator phase noise (Allan) and aiding errors', 'Code Doppler'], answer: 2, why: 'θ_A ∝ σ_A f_L / Bₙ grows as the loop narrows; dynamics are removed so INS velocity error and clock stability dominate.' },
    ],
    'ch-errors': [
        { type: 'num', q: 'First-order L1 iono group delay for 50 TECU along the line of sight?', answer: 8.12, unit: 'm', tol: 0.02, why: '\\(40.3\\cdot 50\\times10^{16}/(1575.42\\times10^6)^2 = 8.12\\) m. 1 TECU ≈ 0.162 m at L1.' },
        { type: 'num', q: 'Same TEC at L5?', answer: 14.56, unit: 'm', tol: 0.02, why: 'Scale by \\((f_1/f_5)^2 = 1.793\\): 14.6 m.' },
        { type: 'num', q: 'Noise amplification of the L1/L5 ionosphere-free pseudorange (equal, independent noise)?', answer: 2.59, unit: '×', tol: 0.02, why: '\\(\\rho_{IF} = (f_1^2\\rho_1-f_5^2\\rho_5)/(f_1^2-f_5^2)\\) → gain \\(\\sqrt{f_1^4+f_5^4}/(f_1^2-f_5^2)=2.59\\).' },
        { type: 'num', q: 'RSS the single-frequency budget from Kaplan Table 10.4 (0.4, 0.3, 0.15, 7.0, 0.2, 0.1, 0.2 m).', answer: 7.03, unit: 'm', tol: 0.01, why: 'Iono dominates entirely: √(Σσ²) = 7.03 m. Note Kaplan\'s caveat (§11.2.2): residual iono is correlated across SVs, so real position errors are smaller than DOP × UERE.' },
        { type: 'num', q: 'Relativistic eccentricity correction Δt_r = F e √a sin E (F = −4.4428×10⁻¹⁰ s/√m). Max magnitude in meters for e = 0.01, a = 26,560 km?', answer: 6.86, unit: 'm', tol: 0.02, why: '\\(4.4428\\times10^{-10}\\cdot0.01\\cdot\\sqrt{2.656\\times10^7} = 22.9\\) ns ≈ 6.9 m.' },
    ],
    'ch-dop': [
        { type: 'num', q: 'PDOP = 2.1 and UERE = 0.6 m. 1σ 3D position error?', answer: 1.26, unit: 'm', tol: 0.02, why: '\\(\\sigma_{3D} = \\mathrm{PDOP}\\cdot\\sigma_{UERE}\\) assuming independent, equal-variance errors.' },
        { type: 'num', q: 'Four satellites: one at zenith, three on the horizon 120° apart in azimuth. PDOP?', answer: 1.633, unit: '', tol: 0.02, why: '\\(H^TH\\): EN block = 1.5 I; the (U, cδt) block is [[1, −1], [−1, 4]] with inverse [[4/3, 1/3],[1/3, 1/3]]. PDOP = √(2/1.5 + 4/3) = 1.63.' },
        { type: 'num', q: 'Same geometry: TDOP?', answer: 0.577, unit: '', tol: 0.02, why: 'From the inverse above, TDOP = √(1/3).' },
        { type: 'mc', q: 'Why is VDOP typically larger than HDOP for a ground user?', options: ['The Earth is oblate', 'All satellites are above the horizon, so the vertical and clock columns of H are correlated', 'Troposphere is vertical', 'Satellites move vertically'], answer: 1, why: 'The U column is −sin(el) and the clock column is 1; with no negative elevations they are positively correlated and hard to separate.' },
    ],
    'ch-raim': [
        { type: 'mc', q: 'Minimum satellites for snapshot RAIM fault detection, and for detection + exclusion?', options: ['4 and 5', '5 and 6', '6 and 7', '4 and 6'], answer: 1, why: 'Detection needs one redundant measurement (N − 4 ≥ 1); exclusion needs to test each N−1 subset, so N ≥ 6.' },
        { type: 'num', q: 'Under no fault, SSE/σ² of the LS residuals with 9 satellites is χ² with how many degrees of freedom?', answer: 5, unit: 'dof', tol: 0, why: 'N − 4 = 5: the residual projector \\(I-H(H^TH)^{-1}H^T\\) has rank N − 4.' },
        { type: 'mc', q: 'The "slope" of a satellite in RAIM is:', options: ['its elevation rate', 'the ratio of position error to test-statistic growth for a bias on that satellite', 'the DOP gradient', 'its residual'], answer: 1, why: 'High-slope satellites cause large position error while barely moving the test statistic — they size the protection level.' },
    ],
    'ch-beyond': [
        { type: 'mc', q: 'Between-receiver single difference removes ___; double difference also removes ___.', options: ['receiver clock; satellite clock', 'satellite clock (and most orbit/atmosphere over short baselines); receiver clocks', 'multipath; noise', 'integer ambiguity; iono'], answer: 1, why: 'Differencing two receivers cancels satellite-common terms; then differencing two satellites cancels receiver clocks, leaving integer ambiguities to resolve in RTK.' },
        { type: 'num', q: 'Wide-lane (L1 − L2) wavelength?', answer: 0.862, unit: 'm', tol: 0.01, why: '\\(c/(f_1-f_2) = c/347.82\\) MHz = 86.2 cm — much easier to fix integers than at 19 cm.' },
        { type: 'num', q: 'Kaplan §13.2.8: a 90° carrier-phase error at L1 equals how many centimeters?', answer: 4.76, unit: 'cm', tol: 0.02, why: 'λ/4 = 4.76 cm — so PLL aiding needs INS LOS velocity errors of only mm/s.' },
        { type: 'mc', q: 'Loosely vs tightly coupled GNSS/INS:', options: ['Loose feeds pseudoranges; tight feeds PVT', 'Loose feeds the receiver\'s PVT (time-correlated if the receiver has its own KF); tight feeds raw pseudorange/range-rate to the nav filter', 'They are identical with different rates', 'Tight requires no IMU'], answer: 1, why: 'Kaplan §13.2.4. Tight coupling still works with fewer than 4 satellites and avoids cascaded-filter correlations.' },
        { type: 'mc', q: 'The "typical 17-state" GPS/INS Kalman filter is:', options: ['9 nav errors + 6 IMU biases + 2 clock states', '15 INS + 2 lever arm', '12 + 5 ambiguity', '3 pos + 3 vel + 11 biases'], answer: 0, why: 'Position, velocity, attitude errors (9), gyro + accel biases (6), receiver clock bias and drift (2) — Kaplan §13.2.5.' },
    ],
};
Object.entries(PS).forEach(([id, qs]) => {
    const slot = chapter(id) && chapter(id).querySelector('.pset-slot');
    if (slot) problemSet(slot, id, qs);
});

// Part II: coding exercises (registers its XP items before the HUD first renders).
safe('receiver track', initReceiverTrack);
safe('raw lab', () => initRawLab($('#raw-lab')));
safe('practice', () => initPractice(PS));

// =====================================================================================
// HUD & syllabus
// =====================================================================================
const hud = $('.course-hud');
const CH_IDS = [...document.querySelectorAll('.chapter')].map((c) => c.id);
onProgress(() => {
    const xp = totalXp(), max = maxXp();
    const r = rankFor(xp);
    const next = RANKS.find((k) => k.xp > xp);
    hud.querySelector('.hud-rank').textContent = r.name;
    hud.querySelector('.hud-note').textContent = next ? `${next.xp - xp} XP to ${next.name}` : 'Course complete — centimeter-level.';
    hud.querySelector('.hud-xp').textContent = `${xp} / ${max} XP`;
    hud.querySelector('.hud-fill').style.width = `${(100 * xp) / max}%`;
    CH_IDS.forEach((id) => {
        const p = chapterProgress(id);
        const pct = p.all ? Math.round((100 * p.got) / p.all) : 0;
        document.querySelectorAll(`[data-ch="${id}"] .ch-pct`).forEach((e) => {
            e.textContent = `${pct}%`;
            e.closest('[data-ch]').style.setProperty('--pct', pct);
            e.closest('[data-ch]').classList.toggle('complete', pct === 100);
        });
    });
});

// Highlight the chapter in view in the HUD's chapter strip.
const strip = hud.querySelectorAll('.hud-ch');
const io = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (e.isIntersecting) strip.forEach((a) => a.classList.toggle('here', a.dataset.ch === e.target.id));
}), { rootMargin: '-40% 0px -55% 0px' });
CH_IDS.forEach((id) => io.observe(chapter(id)));

// Hero last so a WebGL failure never blocks the course.
import('./hero.js').then((m) => safe('hero', () => m.initHero($('#hero-lab')))).catch((e) => {
    console.error(e);
    $('#hero-lab .lab-viewport').innerHTML = '<div class="viz-error">3D view unavailable (WebGL).</div>';
});

// Typeset any math injected by problem sets.
if (window.MathJax && MathJax.startup) MathJax.startup.promise.then(() => MathJax.typesetPromise());
