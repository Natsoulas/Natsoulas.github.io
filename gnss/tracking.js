// Figures 4 & 5 — code tracking (early/late DLL, multipath, thermal jitter) and a carrier-loop (PLL) simulator.
import {
    C, el, fitCanvas, redrawer, slider, segmented, button, readout, randn, text, line, dot, withAlpha,
    plotFrame, drawAxes, niceTicks, SPEED_OF_LIGHT, F_L1,
} from './common.js';

const tri = (x) => Math.max(0, 1 - Math.abs(x));
const SIGNALS = {
    ca: { name: 'GPS L1 C/A · BPSK-R(1)', chip: SPEED_OF_LIGHT / 1.023e6 },
    l5: { name: 'GPS L5 · BPSK-R(10)', chip: SPEED_OF_LIGHT / 10.23e6 },
};

// Noncoherent early-minus-late power discriminator lock point for direct + one specular reflection.
// d: E–L spacing (chips), a: multipath-to-direct amplitude ratio, delay: excess delay (chips), phi: relative phase.
export function dllBias(d, a, delay, phi) {
    const cp = Math.cos(phi), sp = Math.sin(phi);
    const pow = (x) => { const r = tri(x) + a * cp * tri(x - delay), i = a * sp * tri(x - delay); return r * r + i * i; };
    const D = (e) => pow(e - d / 2) - pow(e + d / 2);
    let best = null, prev = D(-1), pe = -1;
    for (let e = -1 + 0.002; e <= 1.6; e += 0.002) {
        const v = D(e);
        if (prev < 0 && v >= 0) { // late replica → E > L → D > 0, so the loop settles where D crosses upward
            const z = pe + (e - pe) * (prev / (prev - v));
            if (best == null || Math.abs(z) < Math.abs(best)) best = z;
        }
        prev = v; pe = e;
    }
    return best ?? 0;
}

export function dllSigmaChips(cn0dB, Bn, d, T) {
    const cn0 = Math.pow(10, cn0dB / 10);
    return Math.sqrt((Bn * d) / (2 * cn0) * (1 + 2 / (T * cn0 * (2 - d))));
}

// =====================================================================================
export function initDLL(root, report = () => {}) {
    const canvas = root.querySelector('canvas');
    const panel = root.querySelector('.fig-controls');
    const view = fitCanvas(canvas, () => redraw());
    const redraw = redrawer(draw);
    const st = { sig: 'ca', d: 1, a: 0.5, delayM: 120, phi: 0, cn0: 40, Bn: 1, T: 0.02 };
    let bias = 0, env = null;

    segmented(panel, {
        label: 'Signal', value: st.sig,
        options: [{ value: 'ca', label: 'L1 C/A (1.023 MHz)' }, { value: 'l5', label: 'L5 (10.23 MHz)' }],
        onChange: (v) => { st.sig = v; update(); },
    });
    slider(panel, { label: 'Correlator spacing d', min: 0.05, max: 1, step: 0.05, value: st.d, fmt: (v) => `${v.toFixed(2)} chip`, onInput: (v) => { st.d = v; update(); } });
    slider(panel, { label: 'Multipath/direct ratio α', min: 0, max: 0.9, step: 0.05, value: st.a, fmt: (v) => v.toFixed(2), onInput: (v) => { st.a = v; update(); } });
    slider(panel, { label: 'Excess path delay', min: 0, max: 450, step: 5, value: st.delayM, fmt: (v) => `${v} m <span class="dim">(${(v / SIGNALS[st.sig].chip).toFixed(2)} chip)</span>`, onInput: (v) => { st.delayM = v; update(); } });
    slider(panel, { label: 'Relative phase φ', min: 0, max: 360, step: 5, value: st.phi, fmt: (v) => `${v}°`, onInput: (v) => { st.phi = v; update(); } });
    slider(panel, { label: 'C/N₀', min: 20, max: 55, step: 1, value: st.cn0, fmt: (v) => `${v} dB-Hz`, onInput: (v) => { st.cn0 = v; update(); } });
    slider(panel, { label: 'DLL bandwidth B<sub>n</sub>', min: 0.05, max: 5, step: 0.05, value: st.Bn, fmt: (v) => `${v.toFixed(2)} Hz`, onInput: (v) => { st.Bn = v; update(); } });
    const out = readout(panel);

    function update() {
        const chip = SIGNALS[st.sig].chip;
        const delay = st.delayM / chip;
        bias = dllBias(st.d, st.a, delay, st.phi * Math.PI / 180);
        env = [];
        for (let m = 0; m <= 450; m += 3) {
            const dc = m / chip;
            env.push([m, dllBias(st.d, st.a, dc, 0) * chip, dllBias(st.d, st.a, dc, Math.PI) * chip]);
        }
        const sig = dllSigmaChips(st.cn0, st.Bn, st.d, st.T);
        out.innerHTML = `
          <div class="kv"><span>Multipath bias</span><b class="${Math.abs(bias * chip) < 1 ? 'ok' : 'c-red'}">${(bias * chip).toFixed(2)} m</b></div>
          <div class="kv"><span>Thermal σ (Kaplan eq. 8.90)</span><b>${(sig * chip).toFixed(2)} m</b></div>
          <div class="kv"><span>Chip length</span><b>${chip.toFixed(1)} m</b></div>
          <p class="dim">Thermal jitter uses T = 20 ms and an infinite front-end bandwidth.</p>`;
        report({ sig: st.sig, d: st.d, a: st.a, delayM: st.delayM, phi: st.phi, biasM: bias * chip, sigmaM: sig * chip, cn0: st.cn0 });
        redraw();
    }

    function draw() {
        const { ctx, w, h } = view;
        ctx.fillStyle = C.bg;
        ctx.fillRect(0, 0, w, h);
        const narrow = w < 700;
        const chip = SIGNALS[st.sig].chip;
        const delay = st.delayM / chip;
        const phi = st.phi * Math.PI / 180;
        const padA = narrow ? { l: 44, r: 14, t: 18, b: h / 2 + 30 } : { l: 44, r: w / 2 + 10, t: 18, b: 38 };
        const f = plotFrame(view, { x0: -1.5, x1: 2.5, y0: -0.95, y1: 1.6, pad: padA });
        drawAxes(view, f, { xTicks: [-1, 0, 1, 2], yTicks: [-0.5, 0, 0.5, 1, 1.5], xLabel: 'replica offset (chips)', yFmt: (v) => v.toFixed(1) });

        const plot = (fn, color, width, dash) => {
            ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash || []);
            ctx.beginPath();
            for (let i = 0; i <= 400; i++) { const x = -1.5 + i / 100; const y = fn(x); i ? ctx.lineTo(f.fx(x), f.fy(y)) : ctx.moveTo(f.fx(x), f.fy(y)); }
            ctx.stroke(); ctx.setLineDash([]);
        };
        const comp = (x) => {
            const r = tri(x) + st.a * Math.cos(phi) * tri(x - delay), i = st.a * Math.sin(phi) * tri(x - delay);
            return Math.hypot(r, i);
        };
        plot(tri, C.blue, 1.5);
        plot((x) => st.a * Math.cos(phi) * tri(x - delay), C.red, 1.4, [5, 4]);
        plot(comp, C.yel, 2.2);
        // E, P, L correlators at the lock point
        [[bias - st.d / 2, 'E'], [bias, 'P'], [bias + st.d / 2, 'L']].forEach(([x, lab]) => {
            const y = comp(x);
            line(ctx, f.fx(x), f.fy(0), f.fx(x), f.fy(y), withAlpha(C.white, 0.5), 1, [2, 3]);
            dot(ctx, f.fx(x), f.fy(y), 4.5, lab === 'P' ? C.white : C.green, 8);
            text(ctx, lab, f.fx(x), f.fy(y) - 13, { color: lab === 'P' ? C.white : C.green, size: 12, align: 'center', weight: 700 });
        });
        line(ctx, f.fx(0), f.T, f.fx(0), f.B, withAlpha(C.blue, 0.4), 1, [2, 4]);
        const lg = [['direct  R(τ)', C.blue], ['reflection α cos φ · R(τ − δ)', C.red], ['|composite|', C.yel]];
        lg.forEach(([s, c], i) => text(ctx, s, f.R - 6, f.T + 8 + i * 15, { color: c, size: 11, align: 'right' }));

        // Envelope
        const maxB = Math.max(2, ...env.map((e) => Math.max(Math.abs(e[1]), Math.abs(e[2])))) * 1.15;
        const padB = narrow ? { l: 52, r: 14, t: h / 2 + 22, b: 38 } : { l: w / 2 + 48, r: 14, t: 18, b: 38 };
        const g = plotFrame(view, { x0: 0, x1: 450, y0: -maxB, y1: maxB, pad: padB });
        drawAxes(view, g, { xTicks: [0, 100, 200, 300, 400], yTicks: niceTicks(-maxB, maxB, 4), xLabel: 'excess path delay (m)', yFmt: (v) => v.toFixed(0) });
        text(ctx, 'pseudorange bias (m)', g.L + 6, g.T + 6, { color: C.muted, size: 10.5 });
        ctx.fillStyle = withAlpha(C.purple, 0.18);
        ctx.beginPath();
        env.forEach(([m, up], i) => (i ? ctx.lineTo(g.fx(m), g.fy(up)) : ctx.moveTo(g.fx(m), g.fy(up))));
        [...env].reverse().forEach(([m, , lo]) => ctx.lineTo(g.fx(m), g.fy(lo)));
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = C.purple; ctx.lineWidth = 1.4;
        [1, 2].forEach((k) => { ctx.beginPath(); env.forEach((e, i) => (i ? ctx.lineTo(g.fx(e[0]), g.fy(e[k])) : ctx.moveTo(g.fx(e[0]), g.fy(e[k])))); ctx.stroke(); });
        dot(ctx, g.fx(st.delayM), g.fy(bias * chip), 5.5, C.yel, 10);
        text(ctx, 'φ = 0° (in phase)', g.R - 4, g.T + 22, { color: C.purple, size: 10.5, align: 'right' });
        text(ctx, 'φ = 180°', g.R - 4, g.B - 10, { color: C.purple, size: 10.5, align: 'right' });
    }
    update();
}

// =====================================================================================
// Carrier tracking: Costas PLL simulated at 1 kHz against a LOS dynamics profile.
// =====================================================================================
const LAMBDA = SPEED_OF_LIGHT / F_L1;
const G0 = 9.80665;

export function initPLL(root, report = () => {}) {
    const canvas = root.querySelector('canvas');
    const panel = root.querySelector('.fig-controls');
    const view = fitCanvas(canvas, () => redraw());
    const redraw = redrawer(draw);
    const st = { order: 3, Bn: 10, cn0: 40, accG: 3, jerkG: 2, aid: false, aidErr: 0.05, allan: -10, T: 0.001 };
    let sim = null;

    segmented(panel, { label: 'Loop order', value: st.order, options: [{ value: 2, label: '2nd' }, { value: 3, label: '3rd' }], onChange: (v) => { st.order = v; update(); } });
    segmented(panel, { label: 'Predetection integration T', value: st.T, options: [1, 5, 10, 20].map((ms) => ({ value: ms / 1000, label: `${ms} ms` })), onChange: (v) => { st.T = v; update(); } });
    slider(panel, { label: 'Noise bandwidth B<sub>n</sub>', min: 1, max: 30, step: 0.5, value: st.Bn, fmt: (v) => `${v} Hz`, onInput: (v) => { st.Bn = v; update(); } });
    slider(panel, { label: 'C/N₀', min: 18, max: 50, step: 1, value: st.cn0, fmt: (v) => `${v} dB-Hz`, onInput: (v) => { st.cn0 = v; update(); } });
    slider(panel, { label: 'Peak LOS acceleration', min: 0, max: 10, step: 0.5, value: st.accG, fmt: (v) => `${v} g`, onInput: (v) => { st.accG = v; update(); } });
    slider(panel, { label: 'LOS jerk', min: 0.5, max: 10, step: 0.5, value: st.jerkG, fmt: (v) => `${v} g/s`, onInput: (v) => { st.jerkG = v; update(); } });
    slider(panel, { label: 'Oscillator Allan dev. σ<sub>A</sub>(τ)', min: -12, max: -8, step: 0.5, value: st.allan, fmt: (v) => `10<sup>${v}</sup>`, onInput: (v) => { st.allan = v; update(); } });
    segmented(panel, { label: 'External velocity aiding', value: st.aid, options: [{ value: false, label: 'Off' }, { value: true, label: 'INS-aided' }], onChange: (v) => { st.aid = v; update(); } });
    slider(panel, { label: 'Aiding velocity error', min: 0, max: 0.5, step: 0.01, value: st.aidErr, fmt: (v) => `${(v * 100).toFixed(0)} cm/s`, onInput: (v) => { st.aidErr = v; update(); } });
    const row = el('div', 'btn-row');
    panel.appendChild(row);
    button(row, 'Run again (new noise)', () => update(), 'primary');
    const out = readout(panel);

    // LOS acceleration profile (m/s²): quiet, jerk up, hold, jerk down, quiet.
    function accelAt(t) {
        const A = st.accG * G0, J = st.jerkG * G0;
        const tr = A / J, t0 = 2, hold = 2;
        if (t < t0) return 0;
        if (t < t0 + tr) return J * (t - t0);
        if (t < t0 + tr + hold) return A;
        if (t < t0 + 2 * tr + hold) return A - J * (t - t0 - tr - hold);
        return 0;
    }

    function run() {
        const T = st.T, N = Math.round(12 / T);
        const cn0 = Math.pow(10, st.cn0 / 10);
        const sigma = Math.sqrt(1 / (2 * cn0 * T));
        const allanFreqStd = Math.pow(10, st.allan) * F_L1 * 2 * Math.PI; // rad/s, as a slow random walk scale
        const w0 = st.order === 3 ? st.Bn / 0.7845 : st.Bn / 0.53;
        let x1 = 0, x2 = 0, nco = 0;
        const err = new Float32Array(N), acc = new Float32Array(N);
        let slips = 0, lastK = 0, sumSq = 0, nSq = 0;
        for (let n = 0; n < N; n++) acc[n] = accelAt(n * T);
        // True carrier phase: LOS range in wavelengths plus a random-walk-frequency oscillator.
        let vel = 0, rng = 0, clkF = 0, clk = 0;
        const phase = new Float64Array(N);
        for (let n = 0; n < N; n++) {
            vel += acc[n] * T;
            rng += vel * T;
            clkF += allanFreqStd * Math.sqrt(T) * randn() * 0.6;
            clk += clkF * T;
            phase[n] = (2 * Math.PI * rng) / LAMBDA + clk;
        }
        vel = 0;
        for (let n = 0; n < N; n++) {
            vel += acc[n] * T;
            const e = phase[n] - nco;
            const I = Math.cos(e) + sigma * randn(), Q = Math.sin(e) + sigma * randn();
            const disc = Math.atan(Q / I); // Costas: insensitive to data-bit sign, ±90° pull-in
            let wNco;
            if (st.order === 3) {
                x1 += w0 ** 3 * disc * T;
                x2 += (x1 + 1.1 * w0 * w0 * disc) * T;
                wNco = x2 + 2.4 * w0 * disc;
            } else {
                x2 += w0 * w0 * disc * T;
                wNco = x2 + 1.414 * w0 * disc;
            }
            if (st.aid) wNco += (2 * Math.PI / LAMBDA) * (vel + st.aidErr);
            nco += wNco * T;
            err[n] = e;
            const k = Math.round(e / Math.PI);
            if (k !== lastK) { slips++; lastK = k; }
            if (n * T > 0.5) { const r = e - k * Math.PI; sumSq += r * r; nSq++; }
        }
        // Analytic budget (Kaplan §8.9): thermal + Allan in RSS, plus dynamic stress.
        const D = 180 / Math.PI;
        const sigT = D * Math.sqrt(st.Bn / cn0 * (1 + 1 / (2 * T * cn0)));
        const thetaA = (st.order === 3 ? 160 : 144) * Math.pow(10, st.allan) * F_L1 / st.Bn;
        const dynDeg = st.aid ? 0 : (st.order === 3
            ? 0.4828 * (st.jerkG * G0 / LAMBDA * 360) / st.Bn ** 3
            : 0.2809 * (st.accG * G0 / LAMBDA * 360) / st.Bn ** 2);
        const sig1 = Math.sqrt(sigT * sigT + thetaA * thetaA);
        return { err, acc, slips, rms: D * Math.sqrt(sumSq / Math.max(nSq, 1)), sigT, thetaA, dynDeg, total3: 3 * sig1 + dynDeg, T };
    }

    function update() {
        sim = run();
        const ok = sim.total3 <= 45;
        out.innerHTML = `
          ${st.Bn * st.T > 0.25 ? '<p class="warn">B<sub>n</sub>·T = ' + (st.Bn * st.T).toFixed(2) + ': the discrete loop is near instability.</p>' : ''}
          <div class="kv"><span>Cycle slips (½-cycle, Costas)</span><b class="${sim.slips ? 'c-red' : 'ok'}">${sim.slips}</b></div>
          <div class="kv"><span>Simulated rms phase error</span><b>${sim.rms.toFixed(1)}°</b></div>
          <div class="kv"><span>Thermal σ<sub>tPLL</sub></span><b>${sim.sigT.toFixed(1)}°</b></div>
          <div class="kv"><span>Allan oscillator θ<sub>A</sub></span><b>${sim.thetaA.toFixed(1)}°</b></div>
          <div class="kv"><span>Dynamic stress θ<sub>e</sub></span><b>${sim.dynDeg.toFixed(1)}°</b></div>
          <div class="kv"><span>3σ<sub>PLL</sub> = 3√(σ²<sub>t</sub>+θ²<sub>A</sub>) + θ<sub>e</sub></span><b class="${ok ? 'ok' : 'c-red'}">${sim.total3.toFixed(1)}° ${ok ? '≤' : '>'} 45°</b></div>`;
        report({ T: st.T, slips: sim.slips, cn0: st.cn0, accG: st.accG, jerkG: st.jerkG, aid: st.aid, Bn: st.Bn, order: st.order, total3: sim.total3 });
        redraw();
    }

    function draw() {
        if (!sim) return;
        const { ctx, w, h } = view;
        ctx.fillStyle = C.bg;
        ctx.fillRect(0, 0, w, h);
        const N = sim.err.length;
        const top = plotFrame(view, { x0: 0, x1: 12, y0: -200, y1: 200, pad: { l: 48, r: 14, t: 16, b: h * 0.3 + 20 } });
        drawAxes(view, top, { xTicks: [0, 2, 4, 6, 8, 10, 12], yTicks: [-180, -90, -45, 0, 45, 90, 180], yFmt: (v) => `${v}°` });
        ctx.fillStyle = withAlpha(C.green, 0.07);
        ctx.fillRect(top.L, top.fy(45), top.R - top.L, top.fy(-45) - top.fy(45));
        text(ctx, 'phase error θ (wrapped to the Costas stable points)', top.L + 6, top.T + 8, { color: C.muted, size: 10.5 });
        // Plot unwrapped error so slips show as jumps between ±180° lanes
        ctx.strokeStyle = C.yel; ctx.lineWidth = 1;
        ctx.beginPath();
        const stride = Math.max(1, Math.floor(N / 3000));
        for (let n = 0; n < N; n += stride) {
            const e = sim.err[n] * 180 / Math.PI;
            const y = top.fy(Math.max(-200, Math.min(200, e)));
            n ? ctx.lineTo(top.fx(n * sim.T), y) : ctx.moveTo(top.fx(n * sim.T), y);
        }
        ctx.stroke();
        if (sim.slips) text(ctx, `${sim.slips} cycle slip${sim.slips > 1 ? 's' : ''} — lock lost`, top.R - 6, top.T + 8, { color: C.red, size: 12, align: 'right', weight: 700 });
        else text(ctx, 'locked ✓', top.R - 6, top.T + 8, { color: C.green, size: 12, align: 'right', weight: 700 });

        const amax = Math.max(1, st.accG) * 1.2;
        const bot = plotFrame(view, { x0: 0, x1: 12, y0: -0.1 * amax, y1: amax, pad: { l: 48, r: 14, t: h * 0.72 + 6, b: 38 } });
        drawAxes(view, bot, { xTicks: [0, 2, 4, 6, 8, 10, 12], yTicks: niceTicks(0, amax, 2), xLabel: 'time (s)', yFmt: (v) => `${v}g` });
        ctx.strokeStyle = C.blue; ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (let n = 0; n < N; n += stride) { const y = bot.fy(sim.acc[n] / G0); n ? ctx.lineTo(bot.fx(n * sim.T), y) : ctx.moveTo(bot.fx(n * sim.T), y); }
        ctx.stroke();
        text(ctx, st.aid ? 'LOS acceleration (removed by aiding)' : 'LOS acceleration', bot.L + 6, bot.T + 4, { color: C.blue, size: 10.5 });
    }
    update();
}
