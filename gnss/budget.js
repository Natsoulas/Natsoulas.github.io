// Figure 8 — pseudorange error budget (Kaplan Tables 10.3 dual / 10.4 single frequency) and the dispersive ionosphere.
import {
    C, el, fitCanvas, redrawer, slider, segmented, readout, text, line, dot, withAlpha, plotFrame, drawAxes, niceTicks,
    F_L1, F_L2, F_L5,
} from './common.js';
import { shared } from './orbits.js';

const COMPONENTS = [
    { key: 'clk', name: 'Broadcast clock', color: C.gold, dual: 0.4, single: 0.4 },
    { key: 'eph', name: 'Broadcast ephemeris', color: C.purple, dual: 0.3, single: 0.3 },
    { key: 'tgd', name: 'Group delay (TGD)', color: C.pink, dual: 0, single: 0.15 },
    { key: 'iono', name: 'Residual ionosphere', color: C.red, dual: 0.1, single: 7.0 },
    { key: 'tropo', name: 'Residual troposphere', color: C.teal, dual: 0.2, single: 0.2 },
    { key: 'rx', name: 'Receiver noise', color: C.blue, dual: 0.1, single: 0.1 },
    { key: 'mp', name: 'Multipath', color: C.green, dual: 0.2, single: 0.2 },
];

export const ionoDelay = (tecu, f) => (40.3 * tecu * 1e16) / (f * f); // meters, first order
export function ionoObliquity(elDeg, hI = 350e3) {
    const Re = 6371e3;
    const x = (Re * Math.cos(elDeg * Math.PI / 180)) / (Re + hI);
    return 1 / Math.sqrt(1 - x * x);
}
export const tropoMap = (elDeg) => 1.001 / Math.sqrt(0.002001 + Math.sin(elDeg * Math.PI / 180) ** 2);
export const ifNoiseGain = (f1, f2) => Math.sqrt(f1 ** 4 + f2 ** 4) / (f1 * f1 - f2 * f2);

export function initBudget(root, report = () => {}) {
    const canvas = root.querySelector('canvas');
    const panel = root.querySelector('.fig-controls');
    const view = fitCanvas(canvas, () => redraw());
    const redraw = redrawer(draw);
    const st = { mode: 'dual', vals: {}, tec: 30, el: 30 };
    COMPONENTS.forEach((c) => { st.vals[c.key] = c.dual; });
    const ctls = {};

    segmented(panel, {
        label: 'Receiver', value: st.mode,
        options: [{ value: 'single', label: 'Single-freq (L1)' }, { value: 'dual', label: 'Dual-freq (L1/L5)' }],
        onChange: (v) => { st.touched = true; st.mode = v; COMPONENTS.forEach((c) => { st.vals[c.key] = c[v]; ctls[c.key].set(c[v], true); }); update(); },
    });
    COMPONENTS.forEach((c) => {
        ctls[c.key] = slider(panel, {
            label: `<i class="sw" style="background:${c.color}"></i>${c.name}`, min: 0, max: c.key === 'iono' ? 10 : 3, step: 0.05, value: st.vals[c.key],
            fmt: (v) => `${v.toFixed(2)} m`, onInput: (v) => { st.touched = true; st.vals[c.key] = v; update(); },
        });
    });
    const sub = el('div', 'ctl-sep', 'Atmosphere along one line of sight');
    panel.appendChild(sub);
    slider(panel, { label: 'Vertical TEC', min: 1, max: 150, step: 1, value: st.tec, fmt: (v) => `${v} TECU`, onInput: (v) => { st.tec = v; update(); } });
    slider(panel, { label: 'Satellite elevation', min: 5, max: 90, step: 1, value: st.el, fmt: (v) => `${v}°`, onInput: (v) => { st.el = v; update(); } });
    const out = readout(panel);

    let uere = 0;
    function update() {
        uere = Math.sqrt(COMPONENTS.reduce((s, c) => s + st.vals[c.key] ** 2, 0));
        shared.set({ uere: Math.round(uere * 10) / 10 }, 'budget');
        const D = shared.state.dop;
        const ob = ionoObliquity(st.el);
        const l1 = ionoDelay(st.tec, F_L1) * ob;
        out.innerHTML = `
          <div class="kv"><span>UERE = √Σσᵢ²</span><b class="c-yel">${uere.toFixed(2)} m</b></div>
          <div class="kv"><span>× PDOP ${D ? D.PDOP.toFixed(2) : '—'} (from the sky plot)</span><b>${D ? (uere * D.PDOP).toFixed(2) + ' m (1σ, 3D)' : '—'}</b></div>
          <div class="kv"><span>× HDOP → horizontal</span><b>${D ? (uere * D.HDOP).toFixed(2) + ' m' : '—'}</b></div>
          <div class="kv"><span>Slant iono delay at L1 (obliquity ${ob.toFixed(2)})</span><b class="c-red">${l1.toFixed(2)} m</b></div>
          <div class="kv"><span>Slant tropo delay (2.4 m zenith)</span><b class="c-teal">${(2.4 * tropoMap(st.el)).toFixed(2)} m</b></div>
          <div class="kv"><span>Iono-free noise gain L1/L2 · L1/L5</span><b>${ifNoiseGain(F_L1, F_L2).toFixed(2)} · ${ifNoiseGain(F_L1, F_L5).toFixed(2)}</b></div>`;
        report({ mode: st.mode, uere, pdop: D ? D.PDOP : null, slantL1: l1, tec: st.tec, el: st.el, touched: !!st.touched });
        redraw();
    }
    shared.on((s, patch, src) => { if (src === 'dop') update(); });

    function draw() {
        const { ctx, w, h } = view;
        ctx.fillStyle = C.bg;
        ctx.fillRect(0, 0, w, h);
        const narrow = w < 700;
        // Left: variance contributions as stacked bar + per-component σ bars
        const L = 150, R = narrow ? w - 20 : w * 0.52, T = 26;
        const rowH = Math.min(26, ((narrow ? h * 0.5 : h - 70) - T) / (COMPONENTS.length + 2));
        const maxV = Math.max(1, uere) * 1.05;
        text(ctx, '1σ contribution (m)', L, 12, { color: C.muted, size: 10.5 });
        COMPONENTS.forEach((c, i) => {
            const y = T + i * rowH;
            text(ctx, c.name, L - 10, y + rowH / 2, { color: C.text, size: 11.5, align: 'right' });
            const v = st.vals[c.key];
            ctx.fillStyle = c.color;
            ctx.fillRect(L, y + 4, (v / maxV) * (R - L), rowH - 8);
            text(ctx, v.toFixed(2), L + (v / maxV) * (R - L) + 6, y + rowH / 2, { color: C.muted, size: 10.5, font: 'mono' });
        });
        const yU = T + COMPONENTS.length * rowH + 8;
        text(ctx, 'UERE (RSS)', L - 10, yU + rowH / 2, { color: C.yel, size: 12, align: 'right', weight: 700 });
        ctx.fillStyle = C.yel;
        ctx.fillRect(L, yU + 4, (uere / maxV) * (R - L), rowH - 8);
        // Variance share
        const yS = yU + rowH + 14;
        text(ctx, 'share of variance', L - 10, yS + 9, { color: C.muted, size: 10.5, align: 'right' });
        let x = L;
        const tot = uere * uere || 1;
        COMPONENTS.forEach((c) => {
            const ww = (st.vals[c.key] ** 2 / tot) * (R - L);
            ctx.fillStyle = c.color;
            ctx.fillRect(x, yS, Math.max(0, ww - 1), 18);
            x += ww;
        });

        // Right: first-order iono delay vs frequency
        const pad = narrow ? { l: 54, r: 16, t: h * 0.56 + 10, b: 32 } : { l: w * 0.52 + 64, r: 16, t: 20, b: 34 };
        const ob = ionoObliquity(st.el);
        const ymax = ionoDelay(st.tec, 1.1e9) * ob * 1.1;
        const f = plotFrame(view, { x0: 1.1, x1: 1.65, y0: 0, y1: ymax, pad });
        drawAxes(view, f, { xTicks: [1.1, 1.2, 1.3, 1.4, 1.5, 1.6], yTicks: niceTicks(0, ymax, 4), xLabel: 'carrier frequency (GHz)', yFmt: (v) => v.toFixed(0) });
        text(ctx, 'slant iono group delay (m) ∝ TEC / f²', f.L + 6, f.T + 6, { color: C.muted, size: 10.5 });
        ctx.strokeStyle = C.red; ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i <= 100; i++) { const g = 1.1 + i * 0.0055; const y = f.fy(ionoDelay(st.tec, g * 1e9) * ob); i ? ctx.lineTo(f.fx(g), y) : ctx.moveTo(f.fx(g), y); }
        ctx.stroke();
        [['L5/E5a', F_L5], ['L2', F_L2], ['L1/E1', F_L1]].forEach(([n, fr]) => {
            const d = ionoDelay(st.tec, fr) * ob;
            line(ctx, f.fx(fr / 1e9), f.B, f.fx(fr / 1e9), f.fy(d), withAlpha(C.white, 0.3), 1, [2, 3]);
            dot(ctx, f.fx(fr / 1e9), f.fy(d), 4.5, C.white, 8);
            text(ctx, `${n} ${d.toFixed(1)} m`, f.fx(fr / 1e9) + 6, f.fy(d) - 10, { color: C.text, size: 10.5 });
        });
    }
    update();
}
