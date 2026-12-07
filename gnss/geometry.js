// Figures 6 & 7 — sky plot / DOP with Monte-Carlo fixes, and a RAIM fault-detection game.
import {
    C, SAT_COLORS, el, fitCanvas, redrawer, draggable, slider, segmented, button, readout, randn, text, line, dot,
    withAlpha, matMul, matT, matInv, matVec, fmtNum,
} from './common.js';
import { shared, skyView, dop, refreshDop, SATS } from './orbits.js';

const D2R = Math.PI / 180;
const TOUCH = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
const PLANE_COLORS = [C.yel, C.blue, C.green, C.pink, C.gold, C.purple];

// Sky plot geometry: zenith at center, horizon at radius R, azimuth clockwise from north.
function skyFrame(cx, cy, R) {
    const toXY = (az, el) => { const r = R * (1 - el / (Math.PI / 2)); return [cx + r * Math.sin(az), cy - r * Math.cos(az)]; };
    const fromXY = (x, y) => {
        const dx = x - cx, dy = cy - y;
        const r = Math.min(Math.hypot(dx, dy), R);
        return { az: Math.atan2(dx, dy), el: (1 - r / R) * Math.PI / 2 };
    };
    return { cx, cy, R, toXY, fromXY };
}

function drawSkyGrid(ctx, f, mask) {
    ctx.fillStyle = '#0e1219';
    ctx.beginPath(); ctx.arc(f.cx, f.cy, f.R, 0, Math.PI * 2); ctx.fill();
    if (mask > 0) {
        ctx.fillStyle = withAlpha(C.red, 0.08);
        ctx.beginPath();
        ctx.arc(f.cx, f.cy, f.R, 0, Math.PI * 2);
        ctx.arc(f.cx, f.cy, f.R * (1 - mask / 90), 0, Math.PI * 2, true);
        ctx.fill();
    }
    ctx.strokeStyle = C.grid2; ctx.lineWidth = 1;
    [0, 30, 60].forEach((e) => { ctx.beginPath(); ctx.arc(f.cx, f.cy, f.R * (1 - e / 90), 0, Math.PI * 2); ctx.stroke(); });
    for (let a = 0; a < 360; a += 30) {
        const [x, y] = f.toXY(a * D2R, 0);
        line(ctx, f.cx, f.cy, x, y, C.grid);
    }
    [['N', 0], ['E', 90], ['S', 180], ['W', 270]].forEach(([s, a]) => {
        const [x, y] = f.toXY(a * D2R, -8 * D2R);
        text(ctx, s, x, y, { color: C.muted, size: 11, align: 'center', weight: 600 });
    });
    [30, 60].forEach((e) => text(ctx, `${e}°`, f.cx + 3, f.cy - f.R * (1 - e / 90) + 8, { color: C.muted, size: 9.5, font: 'mono' }));
}

// =====================================================================================
export function initGeometry(root, report = () => {}) {
    const canvas = root.querySelector('canvas');
    const panel = root.querySelector('.fig-controls');
    const view = fitCanvas(canvas, () => redraw());
    const redraw = redrawer(draw);
    const PRESETS = {
        spread: [[0, 85], [0, 25], [72, 40], [144, 20], [216, 45], [288, 25], [110, 65], [250, 70]],
        tetra: [[0, 90], [0, 12], [120, 12], [240, 12]],
        cluster: [[30, 70], [50, 62], [70, 75], [40, 80], [55, 68]],
        canyon: [[10, 70], [190, 72], [5, 50], [185, 55], [100, 85]],
        horizon: [[0, 12], [60, 14], [120, 11], [180, 13], [240, 12], [300, 15]],
    };
    const st = { mode: 'live', sandbox: PRESETS.spread.map(([a, e]) => ({ az: a * D2R, el: e * D2R })), samples: [] };
    let sats = [], D = null, sky = null, frames = null;
    const noise = Array.from({ length: 600 }, () => Array.from({ length: 16 }, randn));

    const modeCtl = segmented(panel, {
        label: 'Satellites', value: st.mode,
        options: [{ value: 'live', label: 'GPS constellation' }, { value: 'sandbox', label: 'Sandbox (drag)' }],
        onChange: (v) => { st.mode = v; syncVis(); update(); },
    });
    const liveBox = el('div'); panel.appendChild(liveBox);
    const latCtl = slider(liveBox, { label: 'Receiver latitude', min: -89, max: 89, step: 1, value: Math.round(shared.state.lat), fmt: (v) => `${v}°`, onInput: (v) => shared.set({ lat: v }, 'geom') });
    const timeCtl = slider(liveBox, { label: 'Time of day', min: 0, max: 86400, step: 300, value: shared.state.t % 86400, fmt: (v) => `${String(Math.floor(v / 3600)).padStart(2, '0')}:${String(Math.floor(v / 60) % 60).padStart(2, '0')}`, onInput: (v) => shared.set({ t: v }, 'geom') });
    const sandBox = el('div'); panel.appendChild(sandBox);
    const presetRow = el('div', 'btn-row');
    sandBox.appendChild(el('span', 'ctl-head', '<span class="ctl-name">Presets</span>'));
    sandBox.appendChild(presetRow);
    [['spread', 'Spread'], ['tetra', 'Best 4'], ['cluster', 'Clustered'], ['canyon', 'Urban canyon'], ['horizon', 'Horizon ring']].forEach(([k, lab]) =>
        button(presetRow, lab, () => { st.sandbox = PRESETS[k].map(([a, e]) => ({ az: a * D2R, el: e * D2R })); update(); }));
    const addRow = el('div', 'btn-row');
    sandBox.appendChild(addRow);
    button(addRow, '+ satellite', () => { if (st.sandbox.length < 12) st.sandbox.push({ az: Math.random() * 6.28, el: (20 + Math.random() * 60) * D2R }); update(); });
    button(addRow, '− satellite', () => { if (st.sandbox.length > 3) st.sandbox.pop(); update(); });
    const maskCtl = slider(panel, { label: 'Elevation mask', min: 0, max: 40, step: 1, value: shared.state.mask, fmt: (v) => `${v}°`, onInput: (v) => shared.set({ mask: v }, 'geom') });
    const uereCtl = slider(panel, { label: 'UERE σ', min: 0.2, max: 8, step: 0.1, value: shared.state.uere, fmt: (v) => `${v.toFixed(1)} m`, onInput: (v) => shared.set({ uere: v }, 'geom') });
    const out = readout(panel);
    function syncVis() { liveBox.style.display = st.mode === 'live' ? '' : 'none'; sandBox.style.display = st.mode === 'live' ? 'none' : ''; }
    syncVis();

    shared.on((s, patch, src) => {
        if (src === 'dop') return;
        if (src !== 'geom') { latCtl.set(Math.round(s.lat), true); timeCtl.set(s.t % 86400, true); maskCtl.set(s.mask, true); uereCtl.set(s.uere, true); }
        update();
    });

    draggable(canvas, {
        hit(x, y) {
            if (st.mode !== 'sandbox' || !frames) return null;
            for (let i = 0; i < st.sandbox.length; i++) {
                const [sx, sy] = frames.sky.toXY(st.sandbox[i].az, st.sandbox[i].el);
                if (Math.hypot(x - sx, y - sy) < 14) return i;
            }
            return null;
        },
        move(i, x, y) { const p = frames.sky.fromXY(x, y); st.sandbox[i] = p; update(); },
    });

    function update() {
        const s = shared.state;
        if (st.mode === 'live') {
            sky = skyView(s.lat, s.lon, s.t);
            sats = sky.filter((v) => v.el >= s.mask * D2R);
        } else {
            sky = null;
            sats = st.sandbox.filter((v) => v.el >= s.mask * D2R).map((v, i) => ({ ...v, prn: i + 1 }));
        }
        D = dop(sats);
        if (st.mode === 'live') refreshDop();
        // Monte-Carlo fixes: Δx = (HᵀH)⁻¹Hᵀ ε with ε ~ N(0, UERE²)
        st.samples = [];
        if (D) {
            const K = matMul(D.Q, matT(D.H));
            for (const n of noise) {
                const eps = D.H.map((_, i) => n[i % 16] * s.uere);
                st.samples.push(matVec(K, eps));
            }
        }
        const f = (v) => (D ? fmtNum(D[v], 2) : '—');
        out.innerHTML = `
          <div class="kv"><span>Satellites used</span><b>${sats.length}</b></div>
          <div class="dop-grid">
            <div><span>GDOP</span><b>${f('GDOP')}</b></div><div><span>PDOP</span><b class="c-yel">${f('PDOP')}</b></div>
            <div><span>HDOP</span><b class="c-blue">${f('HDOP')}</b></div><div><span>VDOP</span><b class="c-green">${f('VDOP')}</b></div>
            <div><span>TDOP</span><b>${f('TDOP')}</b></div><div><span>σ<sub>3D</sub></span><b>${D ? (D.PDOP * s.uere).toFixed(2) + ' m' : '—'}</b></div>
          </div>
          ${!D ? '<p class="bad">Fewer than 4 usable satellites (or singular geometry): no 3D fix.</p>' : ''}`;
        report({ mode: st.mode, n: sats.length, dop: D, lat: s.lat, mask: s.mask });
        redraw();
    }

    function draw() {
        const { ctx, w, h } = view;
        ctx.fillStyle = C.bg;
        ctx.fillRect(0, 0, w, h);
        const narrow = w < 640;
        const skyR = narrow ? Math.min(w * 0.42, h * 0.27) : Math.min(w * 0.25, h * 0.42);
        const sk = skyFrame(narrow ? w / 2 : skyR + 30, narrow ? skyR + 22 : h / 2, skyR);
        frames = { sky: sk };
        const s = shared.state;
        drawSkyGrid(ctx, sk, s.mask);

        if (st.mode === 'live') {
            // Sky tracks over the next 3 hours for satellites currently above the horizon
            const up = new Set(sky.filter((v) => v.el > 0).map((v) => v.prn));
            const tracks = new Map();
            for (let k = 0; k <= 36; k++) {
                skyView(s.lat, s.lon, s.t + k * 300).forEach((v) => {
                    if (!up.has(v.prn)) return;
                    if (!tracks.has(v.prn)) tracks.set(v.prn, []);
                    tracks.get(v.prn).push(v);
                });
            }
            tracks.forEach((pts, prn) => {
                const c = PLANE_COLORS[SATS[prn - 1].plane];
                ctx.strokeStyle = withAlpha(c, 0.25); ctx.lineWidth = 1.2;
                ctx.beginPath();
                let pen = false;
                pts.forEach((v) => { if (v.el < 0) { pen = false; return; } const [x, y] = sk.toXY(v.az, v.el); pen ? ctx.lineTo(x, y) : ctx.moveTo(x, y); pen = true; });
                ctx.stroke();
            });
            sky.filter((v) => v.el > 0).forEach((v) => {
                const [x, y] = sk.toXY(v.az, v.el);
                const used = v.el >= s.mask * D2R;
                const c = PLANE_COLORS[SATS[v.prn - 1].plane];
                ctx.globalAlpha = used ? 1 : 0.35;
                dot(ctx, x, y, 6, c, used ? 10 : 0);
                text(ctx, String(v.prn), x + 9, y - 8, { color: c, size: 10.5, font: 'mono', weight: 600 });
                ctx.globalAlpha = 1;
            });
        } else {
            st.sandbox.forEach((v, i) => {
                const [x, y] = sk.toXY(v.az, v.el);
                const used = v.el >= s.mask * D2R;
                ctx.globalAlpha = used ? 1 : 0.35;
                dot(ctx, x, y, 7, SAT_COLORS[i % SAT_COLORS.length], 10);
                ctx.strokeStyle = C.white; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x, y, 10, 0, 6.3); ctx.stroke();
                ctx.globalAlpha = 1;
            });
        }
        text(ctx, st.mode === 'live' ? 'sky plot · tracks show the next 3 h' : 'sky plot · drag satellites', sk.cx, sk.cy + sk.R + 24, { color: C.muted, size: 10.5, align: 'center' });

        // Error scatter (east/north) and vertical strip
        const box = narrow
            ? { L: 50, R: w - 70, T: sk.cy + sk.R + 40, B: h - 26 }
            : { L: sk.cx + sk.R + 70, R: w - 80, T: 24, B: h - 34 };
        const side = Math.min(box.R - box.L, box.B - box.T);
        const cx = (box.L + box.R) / 2 - (narrow ? 0 : 10), cy = (box.T + box.B) / 2;
        const span = Math.max(3 * s.uere * (D ? Math.max(D.HDOP, D.VDOP) : 2), 1);
        const k = side / 2 / span;
        ctx.strokeStyle = C.grid2;
        ctx.strokeRect(cx - side / 2, cy - side / 2, side, side);
        line(ctx, cx - side / 2, cy, cx + side / 2, cy, C.grid);
        line(ctx, cx, cy - side / 2, cx, cy + side / 2, C.grid);
        text(ctx, 'N', cx, cy - side / 2 - 8, { color: C.muted, size: 11, align: 'center' });
        text(ctx, 'E', cx + side / 2 + 8, cy, { color: C.muted, size: 11 });
        text(ctx, `±${span.toFixed(1)} m`, cx - side / 2, cy + side / 2 + 12, { color: C.muted, size: 10.5, font: 'mono' });
        st.samples.forEach((p) => {
            const x = cx + p[0] * k, y = cy - p[1] * k;
            if (Math.abs(x - cx) < side / 2 && Math.abs(y - cy) < side / 2) { ctx.fillStyle = withAlpha(C.blue, 0.55); ctx.fillRect(x - 1, y - 1, 2.2, 2.2); }
        });
        if (D) {
            // 1σ and 95% (×2.45) horizontal error ellipses from UERE²·Q_EN
            const a = D.Q[0][0], b = D.Q[0][1], d = D.Q[1][1];
            const tr = (a + d) / 2, det = Math.sqrt(((a - d) / 2) ** 2 + b * b);
            const l1 = tr + det, l2 = Math.max(tr - det, 0);
            const ang = 0.5 * Math.atan2(2 * b, a - d);
            [[1, C.yel, 'σ'], [2.45, withAlpha(C.yel, 0.5), '95%']].forEach(([m, c, lab]) => {
                ctx.strokeStyle = c; ctx.lineWidth = 1.6;
                ctx.beginPath();
                ctx.ellipse(cx, cy, Math.sqrt(l1) * s.uere * m * k, Math.sqrt(l2) * s.uere * m * k, -ang, 0, Math.PI * 2);
                ctx.stroke();
            });
            // Vertical error strip
            const vx = cx + side / 2 + 36;
            line(ctx, vx, cy - side / 2, vx, cy + side / 2, C.grid2);
            text(ctx, 'U', vx, cy - side / 2 - 8, { color: C.muted, size: 11, align: 'center' });
            st.samples.forEach((p, i) => {
                const y = cy - p[2] * k;
                if (Math.abs(y - cy) < side / 2) { ctx.fillStyle = withAlpha(C.green, 0.5); ctx.fillRect(vx - 8 + ((i * 37) % 16), y - 1, 2, 2); }
            });
            const sv = D.VDOP * s.uere * k;
            line(ctx, vx - 12, cy - sv, vx + 12, cy - sv, C.green, 1.5);
            line(ctx, vx - 12, cy + sv, vx + 12, cy + sv, C.green, 1.5);
        }
    }
    update();
}

// =====================================================================================
// RAIM: least-squares residual test + fault exclusion
// =====================================================================================
function chi2Inv(k, z) { // Wilson–Hilferty approximation of the χ² quantile at standard-normal z
    return k * Math.pow(1 - 2 / (9 * k) + z * Math.sqrt(2 / (9 * k)), 3);
}

export function initRaim(root, report = () => {}) {
    const canvas = root.querySelector('canvas');
    const panel = root.querySelector('.fig-controls');
    const view = fitCanvas(canvas, () => redraw());
    const redraw = redrawer(draw);
    const SIG = 1.0;
    const st = { faultPrn: null, bias: 0, excluded: new Set(), mystery: false, guesses: 0, solved: false, eps: {}, sats: [], t: 0 };
    let res = null, frames = null;

    function epoch() {
        st.t = shared.state.t;
        st.sats = skyView(shared.state.lat, shared.state.lon, st.t).filter((v) => v.el >= 5 * D2R);
        st.eps = {};
        st.sats.forEach((s) => { st.eps[s.prn] = randn() * SIG; });
        st.excluded.clear();
    }

    const faultRow = el('div', 'ctl');
    faultRow.innerHTML = '<span class="ctl-head"><span class="ctl-name">Faulty satellite</span></span>';
    const faultSel = el('select', 'ctl-select');
    faultRow.appendChild(faultSel);
    panel.appendChild(faultRow);
    faultSel.addEventListener('change', () => { st.faultPrn = faultSel.value ? +faultSel.value : null; st.mystery = false; update(); });
    const biasCtl = slider(panel, { label: 'Fault (ramp) size', min: 0, max: 60, step: 1, value: 0, fmt: (v) => `${v} m`, onInput: (v) => { st.bias = v; st.mystery = false; update(); } });
    const row = el('div', 'btn-row');
    panel.appendChild(row);
    button(row, 'Mystery fault', () => {
        epoch();
        st.mystery = true; st.solved = false; st.guesses = 0;
        const cand = st.sats;
        st.faultPrn = cand[Math.floor(Math.random() * cand.length)].prn;
        st.bias = 25 + Math.random() * 35;
        fillSelect();
        update();
    }, 'primary');
    button(row, 'New epoch', () => { epoch(); fillSelect(); update(); });
    button(row, 'Clear exclusions', () => { st.excluded.clear(); update(); });
    const out = readout(panel);

    function fillSelect() {
        faultSel.innerHTML = '';
        faultSel.appendChild(new Option(st.mystery ? '??? (hidden)' : 'none', ''));
        if (!st.mystery) st.sats.forEach((s) => faultSel.appendChild(new Option(`PRN ${s.prn}`, s.prn)));
        faultSel.value = st.mystery ? '' : (st.faultPrn ?? '');
        faultSel.disabled = st.mystery;
        biasCtl.el.style.opacity = st.mystery ? 0.4 : 1;
    }

    function toggle(prn) {
        if (st.excluded.has(prn)) st.excluded.delete(prn);
        else {
            st.excluded.add(prn);
            if (st.mystery && !st.solved) {
                st.guesses++;
                if (prn === st.faultPrn) st.solved = true;
            }
        }
        update();
    }

    draggable(canvas, {
        hit(x, y) {
            if (!frames) return null;
            for (const s of st.sats) {
                const [sx, sy] = frames.sky.toXY(s.az, s.el);
                if (Math.hypot(x - sx, y - sy) < 13) return s.prn;
            }
            for (const b of frames.bars) if (x >= b.x0 && x <= b.x1 && y >= frames.barT && y <= frames.barB) return b.prn;
            return null;
        },
        move() {},
        end(prn) { toggle(prn); },
        tapOnly: true,
    });

    function update() {
        const used = st.sats.filter((s) => !st.excluded.has(s.prn));
        const n = used.length;
        res = { used, n, ok: false };
        if (n >= 4) {
            const H = used.map((s) => [-Math.cos(s.el) * Math.sin(s.az), -Math.cos(s.el) * Math.cos(s.az), -Math.sin(s.el), 1]);
            const Q = matInv(matMul(matT(H), H));
            if (Q) {
                const y = used.map((s) => st.eps[s.prn] + (s.prn === st.faultPrn ? st.bias : 0));
                const K = matMul(Q, matT(H));
                const x = matVec(K, y);
                const r = y.map((v, i) => v - H[i].reduce((a, h, j) => a + h * x[j], 0));
                const S = H.map((hi, i) => 1 - hi.reduce((a, h, j) => a + h * K[j][i], 0)); // diag(I − H K)
                const sse = r.reduce((a, v) => a + v * v, 0);
                const dof = n - 4;
                const thr = dof > 0 ? chi2Inv(dof, 3.09) : Infinity; // P_fa = 1e-3
                const w = r.map((v, i) => (S[i] > 1e-9 ? v / (SIG * Math.sqrt(S[i])) : 0));
                // Horizontal slope: how much horizontal error a bias on sat i causes per unit of test statistic
                const slope = used.map((_, i) => (S[i] > 1e-9 ? Math.hypot(K[0][i], K[1][i]) / Math.sqrt(S[i]) : Infinity));
                res = { used, n, ok: true, x, r, w, sse, dof, thr, test: sse / (SIG * SIG), slope, herr: Math.hypot(x[0], x[1]), verr: Math.abs(x[2]) };
            }
        }
        let html = '';
        if (!res.ok) html = '<p class="bad">Need at least 4 satellites for a fix.</p>';
        else {
            const det = res.test > res.thr;
            html += `<div class="kv"><span>Test statistic SSE/σ²</span><b class="${det ? 'c-red' : 'ok'}">${res.test.toFixed(1)}</b></div>
              <div class="kv"><span>Threshold χ²(${res.dof}) · P<sub>fa</sub>=10⁻³</span><b>${res.dof ? res.thr.toFixed(1) : '— (no redundancy)'}</b></div>
              <div class="kv"><span>Horizontal / vertical error</span><b>${res.herr.toFixed(1)} / ${res.verr.toFixed(1)} m</b></div>
              <p class="${det ? 'bad' : 'ok'}"><b>${det ? 'Fault detected' : 'Consistent'}</b>${res.dof === 0 ? ' — with 4 satellites RAIM cannot see anything.' : res.dof === 1 ? ' — 5 satellites: detection only, no exclusion.' : ''}</p>`;
            if (st.mystery) html += st.solved ? `<p class="ok"><b>Found it:</b> PRN ${st.faultPrn} (${st.bias.toFixed(0)} m) in ${st.guesses} exclusion${st.guesses > 1 ? 's' : ''}.</p>` : `<p class="dim">Click a satellite (sky plot or bar) to exclude it. Find the liar.</p>`;
        }
        out.innerHTML = html;
        report({ ok: res.ok, detected: res.ok && res.test > res.thr, bias: st.bias, fault: st.faultPrn, mystery: st.mystery, solved: st.solved, guesses: st.guesses, n: res.n, excludedFault: st.excluded.has(st.faultPrn) });
        redraw();
    }

    function draw() {
        const { ctx, w, h } = view;
        ctx.fillStyle = C.bg;
        ctx.fillRect(0, 0, w, h);
        const narrow = w < 640;
        const skyR = narrow ? Math.min(w * 0.38, h * 0.24) : Math.min(w * 0.22, h * 0.4);
        const sk = skyFrame(narrow ? w / 2 : skyR + 30, narrow ? skyR + 20 : h / 2, skyR);
        drawSkyGrid(ctx, sk, 5);
        const idx = new Map(res.ok ? res.used.map((s, i) => [s.prn, i]) : []);
        st.sats.forEach((s) => {
            const [x, y] = sk.toXY(s.az, s.el);
            const ex = st.excluded.has(s.prn);
            const i = idx.get(s.prn);
            const big = res.ok && i != null && Math.abs(res.w[i]) > 3;
            dot(ctx, x, y, 7, ex ? '#3a414c' : big ? C.red : C.blue, ex ? 0 : 10);
            if (ex) { line(ctx, x - 7, y - 7, x + 7, y + 7, C.red, 2); line(ctx, x + 7, y - 7, x - 7, y + 7, C.red, 2); }
            text(ctx, String(s.prn), x + 10, y - 9, { color: ex ? C.muted : C.text, size: 10.5, font: 'mono', weight: 600 });
        });
        text(ctx, `${TOUCH ? 'tap' : 'click'} to exclude / include`, sk.cx, sk.cy + sk.R + 24, { color: C.muted, size: 10.5, align: 'center' });

        // Normalized residual bars
        const L = narrow ? 40 : sk.cx + sk.R + 60, R = w - 16;
        const T = narrow ? sk.cy + sk.R + 60 : 30, B = h - 40;
        const mid = (T + B) / 2;
        const scale = (B - T) / 2 / 8;
        line(ctx, L, mid, R, mid, C.axis);
        [-3, 3].forEach((v) => line(ctx, L, mid - v * scale, R, mid - v * scale, withAlpha(C.red, 0.4), 1, [4, 4]));
        text(ctx, 'normalized residual r̃ᵢ = rᵢ / (σ√Sᵢᵢ)', L, T - 12, { color: C.muted, size: 10.5 });
        text(ctx, '±3', R - 2, mid - 3 * scale - 8, { color: C.red, size: 10, align: 'right' });
        const bw = (R - L) / Math.max(st.sats.length, 1);
        frames = { sky: sk, bars: [], barT: T, barB: B };
        st.sats.forEach((s, k) => {
            const x0 = L + k * bw + 3, x1 = L + (k + 1) * bw - 3;
            frames.bars.push({ prn: s.prn, x0, x1 });
            const i = idx.get(s.prn);
            if (i != null && res.ok) {
                const v = Math.max(-8, Math.min(8, res.w[i]));
                ctx.fillStyle = Math.abs(v) > 3 ? C.red : C.blue;
                ctx.fillRect(x0, Math.min(mid, mid - v * scale), x1 - x0, Math.abs(v) * scale);
            } else {
                text(ctx, '×', (x0 + x1) / 2, mid, { color: C.muted, size: 14, align: 'center' });
            }
            text(ctx, String(s.prn), (x0 + x1) / 2, B + 12, { color: C.muted, size: 10, align: 'center', font: 'mono' });
        });
    }

    epoch();
    fillSelect();
    update();
}
