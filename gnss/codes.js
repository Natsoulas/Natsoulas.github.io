// Figures 2 & 3 — GPS C/A Gold codes, correlation, and the code-phase × Doppler acquisition search.
import {
    C, el, fitCanvas, redrawer, animateWhileVisible, slider, segmented, button, readout, randn, text, line, dot,
    withAlpha, plotFrame, drawAxes, niceTicks,
} from './common.js';

// ---------- C/A code generator (IS-GPS-200 G1/G2 LFSRs with G2 phase-selector taps) ----------
const G2_TAPS = [
    [2, 6], [3, 7], [4, 8], [5, 9], [1, 9], [2, 10], [1, 8], [2, 9], [3, 10], [2, 3], [3, 4], [5, 6], [6, 7], [7, 8], [8, 9], [9, 10],
    [1, 4], [2, 5], [3, 6], [4, 7], [5, 8], [6, 9], [1, 3], [4, 6], [5, 7], [6, 8], [7, 9], [8, 10], [1, 6], [2, 7], [3, 8], [4, 9],
];
const codeCache = new Map();

// Returns the 1023-chip C/A code for a PRN as ±1 (logic 0 → +1, logic 1 → −1).
export function caCode(prn) {
    if (codeCache.has(prn)) return codeCache.get(prn);
    const [t1, t2] = G2_TAPS[prn - 1];
    const g1 = new Array(10).fill(1), g2 = new Array(10).fill(1);
    const out = new Int8Array(1023);
    for (let i = 0; i < 1023; i++) {
        const bit = g1[9] ^ g2[t1 - 1] ^ g2[t2 - 1];
        out[i] = bit ? -1 : 1;
        const f1 = g1[2] ^ g1[9];
        const f2 = g2[1] ^ g2[2] ^ g2[5] ^ g2[7] ^ g2[8] ^ g2[9];
        g1.pop(); g1.unshift(f1);
        g2.pop(); g2.unshift(f2);
    }
    codeCache.set(prn, out);
    return out;
}

// First 10 chips in octal (logic levels), the ICD's check value: PRN 1 → 1440.
export function firstChipsOctal(prn) {
    const c = caCode(prn);
    let v = 0;
    for (let i = 0; i < 10; i++) v = v * 2 + (c[i] < 0 ? 1 : 0);
    return v.toString(8);
}

// X[k] = (1/1023) Σ_m a[m]·b[(m+k) mod 1023]: correlation of replica a against signal b at integer lag k.
const xcCache = new Map();
export function crossCorr(prnA, prnB) {
    const key = prnA * 64 + prnB;
    if (xcCache.has(key)) return xcCache.get(key);
    const a = caCode(prnA), b = caCode(prnB);
    const X = new Float32Array(1023);
    for (let k = 0; k < 1023; k++) {
        let s = 0;
        for (let m = 0, j = k; m < 1023; m++, j = j + 1 === 1023 ? 0 : j + 1) s += a[m] * b[j];
        X[k] = s / 1023;
    }
    xcCache.set(key, X);
    return X;
}

// Linear interpolation of X at a real lag (rectangular chips make R piecewise linear between integer lags).
function corrAt(X, lag) {
    let l = lag % 1023;
    if (l < 0) l += 1023;
    const k = Math.floor(l), f = l - k;
    return (1 - f) * X[k] + f * X[k + 1 === 1023 ? 0 : k + 1];
}

function prnSelect(parent, label, value, onChange, note = () => '') {
    const row = el('label', 'ctl');
    row.innerHTML = `<span class="ctl-head"><span class="ctl-name">${label}</span><output class="ctl-val"></output></span>`;
    const sel = el('select', 'ctl-select');
    for (let p = 1; p <= 32; p++) sel.appendChild(new Option(`PRN ${p}`, p));
    sel.value = value;
    const out = row.querySelector('output');
    const sync = () => { out.innerHTML = note(+sel.value); };
    sel.addEventListener('change', () => { sync(); onChange(+sel.value); });
    row.appendChild(sel);
    parent.appendChild(row);
    sync();
    return { get value() { return +sel.value; }, sync };
}

// =====================================================================================
// Figure 2: multiply-and-add
// =====================================================================================
export function initCorrelation(root, report = () => {}) {
    const canvas = root.querySelector('canvas');
    const panel = root.querySelector('.fig-controls');
    const SPC = 8; // samples per chip
    const N = 1023 * SPC;
    const SIG_PRN = 7;
    const TAU0 = 9.3;
    const st = { tau: 3, snrDb: 10, rep: SIG_PRN, noise: Float32Array.from({ length: N }, randn), sweeping: false };
    let rx, curve, sigma;

    const view = fitCanvas(canvas, () => redraw());
    const redraw = redrawer(draw);

    function buildSignal() {
        sigma = Math.sqrt(SPC / Math.pow(10, st.snrDb / 10)); // per-sample σ so that chip-averaged SNR = snrDb
        const c = caCode(SIG_PRN);
        rx = new Float32Array(N);
        for (let n = 0; n < N; n++) {
            let k = Math.floor((n + 0.5) / SPC - TAU0) % 1023;
            if (k < 0) k += 1023;
            rx[n] = c[k] + sigma * st.noise[n];
        }
        curve = [];
        for (let i = 0; i <= 400; i++) {
            const tau = i * 0.05;
            curve.push([tau, correlate(tau)]);
        }
    }
    function correlate(tau) {
        const c = caCode(st.rep);
        let s = 0;
        for (let n = 0; n < N; n++) {
            let k = Math.floor((n + 0.5) / SPC - tau) % 1023;
            if (k < 0) k += 1023;
            s += rx[n] * c[k];
        }
        return s / N;
    }

    const tauCtl = slider(panel, {
        label: 'Replica delay τ̂', min: 0, max: 20, step: 0.02, value: st.tau,
        fmt: (v) => `${v.toFixed(2)} chips`,
        onInput: (v) => { st.tau = v; st.sweeping = false; update(); },
    });
    slider(panel, {
        label: 'SNR per chip', min: -25, max: 20, step: 1, value: st.snrDb,
        fmt: (v) => `${v > 0 ? '+' : ''}${v} dB`,
        onInput: (v) => { st.snrDb = v; buildSignal(); update(); },
    });
    prnSelect(panel, 'Replica code', st.rep, (v) => { st.rep = v; buildSignal(); update(); },
        (p) => (p === SIG_PRN ? '<span class="ok">matches signal</span>' : '<span class="dim">different PRN</span>'));
    const row = el('div', 'btn-row');
    panel.appendChild(row);
    button(row, 'Sweep τ̂', () => { st.sweeping = true; st.tau = 0; }, 'primary');
    button(row, 'New noise', () => { st.noise = Float32Array.from({ length: N }, randn); buildSignal(); update(); });
    const out = readout(panel);

    let rNow = 0;
    function update() {
        rNow = correlate(st.tau);
        const gain = 10 * Math.log10(1023);
        const post = st.snrDb + gain;
        out.innerHTML = `
          <div class="kv"><span>Correlation R(τ̂)</span><b class="c-yel">${rNow.toFixed(3)}</b></div>
          <div class="kv"><span>Processing gain 10 log₁₀ 1023</span><b>${gain.toFixed(1)} dB</b></div>
          <div class="kv"><span>SNR after 1 ms of correlation</span><b>${post > 0 ? '+' : ''}${post.toFixed(1)} dB</b></div>
          <p class="dim">PRN ${SIG_PRN}'s first 10 chips (octal): ${firstChipsOctal(SIG_PRN)} · the hidden true delay is where the peak is.</p>`;
        redraw();
        report({ tau: st.tau, tau0: TAU0, r: rNow, rep: st.rep, sigPrn: SIG_PRN, snrDb: st.snrDb, sweeping: st.sweeping });
    }

    function draw() {
        const { ctx, w, h } = view;
        ctx.fillStyle = C.bg;
        ctx.fillRect(0, 0, w, h);
        const narrow = w < 640;
        const leftW = narrow ? w : w * 0.6;
        const stripH = narrow ? h * 0.18 : h / 3.4;
        const x0 = 70, x1 = leftW - 12;
        const WIN = narrow ? 16 : 24;
        const px = (t) => x0 + (t / WIN) * (x1 - x0);
        const rep = caCode(st.rep);
        const repAt = (t) => { let k = Math.floor(t - st.tau) % 1023; if (k < 0) k += 1023; return rep[k]; };
        const amp = stripH * 0.3;
        const yMid = [stripH * 0.55, stripH * 1.55, stripH * 2.55];
        const scaleR = Math.min(1, 1 / (1 + 0.6 * sigma));

        // Chip grid
        for (let t = 0; t <= WIN; t++) line(ctx, px(t), 10, px(t), yMid[2] + amp + 8, C.grid);
        text(ctx, 'received', 10, yMid[0] - amp - 4, { color: C.blue, size: 11.5, weight: 600 });
        text(ctx, 'replica', 10, yMid[1] - amp - 4, { color: C.yel, size: 11.5, weight: 600 });
        text(ctx, 'product', 10, yMid[2] - amp - 4, { color: C.text, size: 11.5, weight: 600 });
        ['+1', '−1'].forEach((s, i) => [0, 1].forEach((j) => text(ctx, s, x0 - 8, yMid[j] + (i ? amp : -amp), { color: C.muted, size: 10, align: 'right', font: 'mono' })));

        // Received (noisy) waveform
        ctx.strokeStyle = C.blue; ctx.lineWidth = 1.3;
        ctx.beginPath();
        for (let n = 0; n < WIN * SPC; n++) {
            const v = Math.max(-3.2, Math.min(3.2, rx[n] * scaleR));
            const x = px((n + 0.5) / SPC), y = yMid[0] - v * amp;
            n ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        }
        ctx.stroke();

        // Replica (clean square wave)
        ctx.strokeStyle = C.yel; ctx.lineWidth = 2;
        ctx.beginPath();
        let prev = null;
        for (let i = 0; i <= WIN * 20; i++) {
            const t = i / 20;
            const v = repAt(t);
            const x = px(t), y = yMid[1] - v * amp;
            if (prev == null) ctx.moveTo(x, y);
            else if (v !== prev) { ctx.lineTo(x, yMid[1] - prev * amp); ctx.lineTo(x, y); }
            prev = v;
        }
        ctx.lineTo(px(WIN), yMid[1] - prev * amp);
        ctx.stroke();

        // Product bars
        const bw = (x1 - x0) / (WIN * SPC);
        for (let n = 0; n < WIN * SPC; n++) {
            const p = rx[n] * repAt((n + 0.5) / SPC) * scaleR;
            const v = Math.max(-1.6, Math.min(1.6, p));
            ctx.fillStyle = withAlpha(v >= 0 ? C.green : C.red, 0.85);
            const y = yMid[2] - Math.max(v, 0) * amp;
            ctx.fillRect(x0 + n * bw, y, Math.max(bw - 0.3, 0.6), Math.abs(v) * amp);
        }
        line(ctx, x0, yMid[2], x1, yMid[2], C.axis);
        text(ctx, `→ average over all 1023 chips = ${rNow.toFixed(3)}`, x1, yMid[2] + amp + 18, { color: C.yel, size: 12, align: 'right', font: 'mono' });
        if (!narrow) text(ctx, 'time (chips) →', x0, yMid[2] + amp + 18, { color: C.muted, size: 11 });

        // Correlation curve
        const f = narrow
            ? plotFrame(view, { x0: 0, x1: 20, y0: -0.3, y1: 1.15, pad: { l: 46, r: 14, t: yMid[2] + amp + 40, b: 38 } })
            : plotFrame(view, { x0: 0, x1: 20, y0: -0.3, y1: 1.15, pad: { l: leftW + 40, r: 16, t: 24, b: 38 } });
        drawAxes(view, f, { xTicks: niceTicks(0, 20, 5), yTicks: [0, 0.5, 1], xLabel: 'replica delay τ̂ (chips)', yFmt: (v) => v.toFixed(1) });
        text(ctx, 'R(τ̂)', f.L + 6, f.T + 8, { color: C.yel, size: 12, font: 'serif', italic: true, weight: 600 });
        ctx.strokeStyle = C.yel; ctx.lineWidth = 1.8;
        ctx.beginPath();
        curve.forEach(([t, r], i) => { i ? ctx.lineTo(f.fx(t), f.fy(Math.max(-0.3, Math.min(1.15, r)))) : ctx.moveTo(f.fx(t), f.fy(r)); });
        ctx.stroke();
        line(ctx, f.fx(st.tau), f.T, f.fx(st.tau), f.B, withAlpha(C.yel, 0.35), 1, [3, 4]);
        dot(ctx, f.fx(st.tau), f.fy(Math.max(-0.3, Math.min(1.15, rNow))), 5, C.yel, 10);
    }

    animateWhileVisible(canvas, (dt) => {
        if (!st.sweeping) return;
        st.tau = Math.min(20, st.tau + dt * 3.2);
        if (st.tau >= 20) st.sweeping = false;
        tauCtl.set(st.tau, true);
        update();
    });

    buildSignal();
    update();
}

// =====================================================================================
// Figure 3: acquisition search over code phase × Doppler
// =====================================================================================
export function initAcquisition(root, report = () => {}) {
    const canvas = root.querySelector('canvas');
    const panel = root.querySelector('.fig-controls');
    const view = fitCanvas(canvas, () => redraw());
    const redraw = redrawer(draw);
    const DOP_MAX = 5000;

    const st = { search: 0, T: 1, K: 1, atten: 0, sky: [] };
    let grid = null; // { nP, nD, df, data: Float32Array(nD*nP), peak, floor, thresh }

    function newSky() {
        const prns = [];
        while (prns.length < 6) { const p = 1 + Math.floor(Math.random() * 32); if (!prns.includes(p)) prns.push(p); }
        const cn0 = [48, 45, 42, 39, 36, 33];
        st.sky = prns.map((prn, i) => ({ prn, cn0: cn0[i], tau: Math.random() * 1023, fd: (Math.random() * 2 - 1) * 4200, ph: Math.random() * 6.283 }));
        // Start on a PRN that is not in view: the reader has to pick one that is.
        if (!st.search) { do { st.search = 1 + Math.floor(Math.random() * 32); } while (prns.includes(st.search)); }
    }

    // Sum of complex correlator outputs, normalized so the noise has E|n|² = 1 per coherent block.
    function compute() {
        const T = st.T * 1e-3, K = st.K;
        const df = 1 / (2 * T);
        const nD = 2 * Math.round(DOP_MAX / df) + 1;
        const nP = 2046; // half-chip steps
        const data = new Float32Array(nD * nP);
        const sigs = st.sky.map((s) => ({ ...s, X: crossCorr(st.search, s.prn), a: Math.sqrt(Math.pow(10, (s.cn0 - st.atten) / 10) * T), c: Math.cos(s.ph), s: Math.sin(s.ph) }));
        let sum = 0;
        for (let d = 0; d < nD; d++) {
            const f = (d - (nD - 1) / 2) * df;
            // Per-signal Doppler attenuation |sinc(π Δf T)|
            const att = sigs.map((s) => { const x = Math.PI * (f - s.fd) * T; return Math.abs(x) < 1e-9 ? 1 : Math.sin(x) / x; });
            for (let p = 0; p < nP; p++) {
                const phase = p * 0.5;
                let re = 0, im = 0;
                for (let j = 0; j < sigs.length; j++) {
                    const a = att[j];
                    if (Math.abs(a) < 0.02) continue;
                    const s = sigs[j];
                    const v = s.a * a * corrAt(s.X, phase - s.tau);
                    re += v * s.c; im += v * s.s;
                }
                // Average of K powers |s + n_k|²: mean |s|² + 1, built from a Gaussian cross term and a
                // Gamma(K)/K noise term (Wilson–Hilferty for K > 1). Exact in mean and variance.
                const s2 = re * re + im * im;
                let g;
                if (K === 1) g = -Math.log(1 - Math.random());
                else { const c = 1 - 1 / (9 * K) + randn() / (3 * Math.sqrt(K)); g = Math.max(0, c * c * c); }
                const pw = s2 + 2 * Math.sqrt(s2 / (2 * K)) * randn() + g;
                data[d * nP + p] = pw;
                sum += pw;
            }
        }
        let best = 0;
        for (let i = 1; i < data.length; i++) if (data[i] > data[best]) best = i;
        // Threshold for P_fa ≈ 1e-7 per cell: K-average of unit exponentials is χ²(2K)/(2K); Wilson–Hilferty.
        const k2 = 2 * K, z = 5.2;
        const thresh = (k2 * Math.pow(1 - 2 / (9 * k2) + z * Math.sqrt(2 / (9 * k2)), 3)) / k2;
        grid = {
            nP, nD, df, data, thresh, floor: sum / data.length,
            peak: { p: best % nP, d: Math.floor(best / nP), v: data[best] },
        };
    }

    const searchCtl = prnSelect(panel, 'Search for', 0, (v) => { st.search = v; update(); }, (p) => {
        const s = st.sky.find((x) => x.prn === p);
        return s ? `<span class="ok">in view · ${(s.cn0 - st.atten).toFixed(0)} dB-Hz</span>` : '<span class="dim">not in view</span>';
    });
    const sel = searchCtl;
    slider(panel, {
        label: 'Coherent integration T', min: 0, max: 4, step: 1, value: 0,
        fmt: (i) => `${[1, 2, 5, 10, 20][i]} ms <span class="dim">· bins ${(500 / [1, 2, 5, 10, 20][i]).toFixed(0)} Hz</span>`,
        onInput: (i) => { st.T = [1, 2, 5, 10, 20][i]; update(); },
    });
    slider(panel, {
        label: 'Non-coherent sums K', min: 1, max: 10, step: 1, value: 1, fmt: (v) => String(v),
        onInput: (v) => { st.K = v; update(); },
    });
    slider(panel, {
        label: 'Extra attenuation <span class="dim">(foliage, jamming)</span>', min: 0, max: 20, step: 1, value: 0,
        fmt: (v) => `${v} dB`,
        onInput: (v) => { st.atten = v; sel.sync(); update(); },
    });
    const row = el('div', 'btn-row');
    panel.appendChild(row);
    button(row, 'New sky', () => { newSky(); syncSelect(); update(); }, 'primary');
    button(row, 'Search again', () => update());
    const skyOut = readout(panel, 'sky-list');
    const out = readout(panel);

    function syncSelect() {
        root.querySelector('.ctl-select').value = st.search;
        sel.sync();
    }

    function update() {
        compute();
        const g = grid;
        const det = g.peak.v > g.thresh;
        const truth = st.sky.find((s) => s.prn === st.search);
        const fPk = (g.peak.d - (g.nD - 1) / 2) * g.df;
        let html = `<div class="kv"><span>Cells searched</span><b>${(g.nP * g.nD).toLocaleString()}</b></div>
          <div class="kv"><span>Peak / noise floor</span><b>${(g.peak.v / g.floor).toFixed(1)} <span class="dim">(threshold ${g.thresh.toFixed(1)})</span></b></div>`;
        if (det) {
            html += `<p class="${truth ? 'ok' : 'bad'}"><b>${truth ? 'Acquired' : 'False alarm'}</b> PRN ${st.search}: code phase ${(g.peak.p * 0.5).toFixed(1)} chips, Doppler ${fPk >= 0 ? '+' : ''}${fPk.toFixed(0)} Hz`;
            if (truth) html += ` <span class="dim">(truth ${truth.tau.toFixed(1)}, ${truth.fd >= 0 ? '+' : ''}${truth.fd.toFixed(0)} Hz)</span>`;
            html += '</p>';
        } else {
            html += `<p class="${truth ? 'bad' : 'dim'}"><b>No detection.</b> ${truth ? 'The satellite is there — integrate longer.' : `PRN ${st.search} isn't in view.`}</p>`;
        }
        out.innerHTML = html;
        skyOut.innerHTML = '<span class="dim">In view:</span> ' + st.sky.map((s) => `<button type="button" class="chip-btn${s.prn === st.search ? ' on' : ''}" data-prn="${s.prn}">PRN ${s.prn}<small>${s.cn0 - st.atten}</small></button>`).join('');
        report({ detected: det, inView: !!truth, cn0: truth ? truth.cn0 - st.atten : null, T: st.T, K: st.K,
            right: det && truth && Math.abs(g.peak.p * 0.5 - truth.tau) < 1.5 });
        skyOut.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { st.search = +b.dataset.prn; syncSelect(); update(); }));
        redraw();
    }

    // Perceptual-ish colormap (dark → blue → teal → yellow).
    const STOPS = [[11, 13, 17], [30, 50, 110], [40, 130, 170], [92, 208, 179], [255, 216, 77], [255, 255, 255]];
    function cmap(t) {
        t = Math.max(0, Math.min(1, t)) * (STOPS.length - 1);
        const i = Math.min(Math.floor(t), STOPS.length - 2), f = t - i;
        return STOPS[i].map((v, k) => v + (STOPS[i + 1][k] - v) * f);
    }

    function draw() {
        if (!grid) return;
        const { ctx, w, h } = view;
        ctx.fillStyle = C.bg;
        ctx.fillRect(0, 0, w, h);
        const g = grid;
        const hm = plotFrame(view, { x0: 0, x1: 1023, y0: -DOP_MAX, y1: DOP_MAX, pad: { l: 58, r: 16, t: 14, b: h * 0.36 + 18 } });
        const W = Math.max(1, Math.round(hm.R - hm.L)), Hh = g.nD;
        const img = ctx.createImageData(W, Hh);
        const vmax = Math.max(g.thresh * 1.5, g.peak.v);
        for (let d = 0; d < g.nD; d++) {
            for (let x = 0; x < W; x++) {
                const p0 = Math.floor((x / W) * g.nP), p1 = Math.max(p0 + 1, Math.floor(((x + 1) / W) * g.nP));
                let m = 0;
                for (let p = p0; p < p1; p++) m = Math.max(m, g.data[d * g.nP + p]);
                const c = cmap(Math.sqrt(m / vmax));
                const o = ((g.nD - 1 - d) * W + x) * 4;
                img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
            }
        }
        const off = document.createElement('canvas');
        off.width = W; off.height = Hh;
        off.getContext('2d').putImageData(img, 0, 0);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(off, hm.L, hm.T, hm.R - hm.L, hm.B - hm.T);
        ctx.imageSmoothingEnabled = true;
        drawAxes(view, { ...hm, B: hm.B }, {
            xTicks: [0, 200, 400, 600, 800, 1000], yTicks: [-5000, -2500, 0, 2500, 5000],
            yFmt: (v) => (v === 0 ? '0' : `${v > 0 ? '+' : '−'}${Math.abs(v / 1000)}k`), zeroLine: false,
        });
        text(ctx, 'Doppler (Hz)', 6, hm.T + 2, { color: C.muted, size: 10.5, base: 'top' });

        const fPk = (g.peak.d - (g.nD - 1) / 2) * g.df;
        if (g.peak.v > g.thresh) {
            ctx.strokeStyle = C.white; ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.arc(hm.fx(g.peak.p * 0.5), hm.fy(fPk), 9, 0, Math.PI * 2); ctx.stroke();
        }

        // Slice at the peak Doppler bin
        const sl = plotFrame(view, { x0: 0, x1: 1023, y0: 0, y1: Math.max(g.thresh * 1.25, g.peak.v * 1.08), pad: { l: 58, r: 16, t: h * 0.64 + 22, b: 38 } });
        drawAxes(view, sl, { xTicks: [0, 200, 400, 600, 800, 1000], yTicks: niceTicks(0, sl.iy(sl.T), 3), xLabel: 'code phase (chips)', yFmt: (v) => v.toFixed(0) });
        text(ctx, `power at ${fPk >= 0 ? '+' : ''}${fPk.toFixed(0)} Hz (normalized to noise)`, sl.L + 6, sl.T + 6, { color: C.muted, size: 10.5 });
        const row = g.peak.d * g.nP;
        ctx.strokeStyle = C.teal; ctx.lineWidth = 1;
        ctx.beginPath();
        const W2 = Math.round(sl.R - sl.L);
        for (let x = 0; x < W2; x++) {
            const p0 = Math.floor((x / W2) * g.nP), p1 = Math.max(p0 + 1, Math.floor(((x + 1) / W2) * g.nP));
            let m = 0;
            for (let p = p0; p < p1; p++) m = Math.max(m, g.data[row + p]);
            const y = sl.fy(Math.min(m, sl.iy(sl.T)));
            x ? ctx.lineTo(sl.L + x, y) : ctx.moveTo(sl.L + x, y);
        }
        ctx.stroke();
        line(ctx, sl.L, sl.fy(g.thresh), sl.R, sl.fy(g.thresh), C.red, 1.2, [5, 4]);
        text(ctx, 'detection threshold', sl.R - 4, sl.fy(g.thresh) - 8, { color: C.red, size: 10.5, align: 'right' });
    }

    newSky();
    syncSelect();
    update();
}
