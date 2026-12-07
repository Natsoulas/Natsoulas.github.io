// Chapter 14 lab: what the raw dual-frequency observables reveal — the ionosphere, code noise
// under carrier smoothing, and velocity from carrier phase — on the same hour of real data.
import { C as COL, SAT_COLORS, el, fitCanvas, redrawer, button, readout, slider, text, line, withAlpha, plotFrame, drawAxes, niceTicks } from './common.js';
import { R, loadData, runInWorker, depCode, LS_PASS, LS_CODE, store, escapeHtml, T0 } from './rx-lab.js';
import { EXERCISES } from './rx-exercises.js';
import { challenges } from './game.js';

const M_PER_TECU = 40.3e16 / 1575.42e6 ** 2; // L1 group delay per TECU (≈ 0.162 m)
const xmFmt = (tow) => Math.round((tow - T0) / 60);

export function initRawLab(root) {
    const canvas = root.querySelector('canvas');
    const panel = root.querySelector('.fig-controls');
    const view = fitCanvas(canvas, () => redraw());
    const redraw = redrawer(draw);
    const st = { tab: 'iono', arc: 0, M: 30, mineVel: null, seen: new Set(), clicked: new Set() };
    let arcsSorted = [];
    let D = null, raw = null, velRef = null;

    const tabs = el('div', 'seg');
    const tabBtns = [['iono', 'Ionosphere'], ['smooth', 'Smoothing'], ['vel', 'Velocity']].map(([k, lab]) => {
        const b = el('button', 'seg-btn', lab);
        b.type = 'button';
        b.addEventListener('click', () => { st.tab = k; st.clicked.add(k); paintTabs(); update(); });
        tabs.appendChild(b);
        return [k, b];
    });
    const paintTabs = () => { tabBtns.forEach(([k, b]) => b.setAttribute('aria-pressed', String(k === st.tab))); smoothBox.style.display = st.tab === 'smooth' ? '' : 'none'; velBox.style.display = st.tab === 'vel' ? '' : 'none'; };
    panel.appendChild(tabs);

    const smoothBox = el('div', 'ctl-group');
    panel.appendChild(smoothBox);
    const prnRow = el('div', 'ctl');
    prnRow.innerHTML = '<span class="ctl-head"><span class="ctl-name">Satellite</span></span>';
    const prnSel = el('select', 'ctl-select');
    prnRow.appendChild(prnSel);
    smoothBox.appendChild(prnRow);
    prnSel.addEventListener('change', () => { st.arc = +prnSel.value; update(); });
    slider(smoothBox, { label: 'Hatch window M', min: 1, max: 120, step: 1, value: st.M, fmt: (v) => `${v} epochs <span class="dim">(${(v / 2).toFixed(1)} min)</span>`, onInput: (v) => { st.M = v; update(); } });

    const velBox = el('div', 'ctl-group');
    panel.appendChild(velBox);
    const velRow = el('div', 'btn-row');
    velBox.appendChild(velRow);
    const mineBtn = button(velRow, 'Run my solveVel() on the hour', () => runMine(), 'primary');
    const out = readout(panel);

    const poll = challenges(root.parentElement.querySelector('.missions-slot'), 'ch-raw', [
        { id: 'klob', xp: 25, title: 'Grade Klobuchar', desc: 'Click the Ionosphere tab and compare the measured vertical TEC with what the broadcast model assumed.', check: (s) => s.clicked.has('iono') },
        { id: 'smooth', xp: 30, title: 'Quiet the code', desc: 'Pick a Hatch window that cuts the code noise to under a third of raw.', check: (s) => s.noiseRatio != null && s.noiseRatio < 0.33 },
        { id: 'diverge', xp: 25, title: 'Code–carrier divergence', desc: 'Push the window to 100+ epochs and watch the smoothed code lag the ionosphere.', check: (s) => s.tab === 'smooth' && s.M >= 100 },
        { id: 'still', xp: 50, title: 'A station that doesn\'t move', desc: 'Run your own solveVel() over the hour with 3D speed RMS under 2 cm/s.', check: (s) => s.mineRms != null && s.mineRms < 0.02 },
    ]);

    function enuRot(v) {
        const [la, lo] = R.ecef2lla(D.obs.approx).map((x, i) => (i < 2 ? x * R.D2R : x));
        const sl = Math.sin(la), cl = Math.cos(la), so = Math.sin(lo), co = Math.cos(lo);
        return [-so * v[0] + co * v[1], -sl * co * v[0] - sl * so * v[1] + cl * v[2], cl * co * v[0] + cl * so * v[1] + sl * v[2]];
    }

    async function init() {
        D = await loadData();
        raw = D.raw;
        arcsSorted = raw.arcs.slice().sort((a, b) => b.pts.length - a.pts.length);
        arcsSorted.forEach((a, i) => prnSel.appendChild(new Option(`PRN ${a.prn} · ${a.pts.length} epochs · ${xmFmt(a.pts[0].tow)}–${xmFmt(a.pts[a.pts.length - 1].tow)} min · el ${a.pts[0].el.toFixed(0)}°→${a.pts[a.pts.length - 1].el.toFixed(0)}°`, i)));
        st.arc = 0;
        velRef = raw.velPairs.map((k) => { const m = raw.velMeas(k); return m ? { k, x: R.solveVel(m, raw.rx) } : null; }).filter(Boolean);
        paintTabs();
        update();
    }

    async function runMine() {
        const code = store.get(LS_PASS('solveVel')) || store.get(LS_CODE('solveVel'));
        if (!code) { out.insertAdjacentHTML('afterbegin', '<p class="bad">Write solveVel() in the exercise above first.</p>'); return; }
        mineBtn.disabled = true;
        const ex = EXERCISES.find((e) => e.name === 'solveVel');
        const argsList = velRef.map((v) => [raw.velMeas(v.k), raw.rx]);
        const res = await runInWorker({ run: true, name: 'solveVel', code, depCode: depCode(ex), argsList }, 15000);
        mineBtn.disabled = false;
        if (res.timeout || res.compileError) { out.insertAdjacentHTML('afterbegin', `<p class="bad">${res.timeout ? 'Timed out.' : escapeHtml(res.compileError)}</p>`); return; }
        st.mineVel = res.out;
        update();
    }

    // Ionosphere: equivalent vertical TEC per satellite, the fitted trend, and Klobuchar's assumption.
    function ionoStats() {
        const [a, b, B] = raw.fit;
        const lla = R.ecef2lla(D.obs.approx);
        const klob = [0, 15, 30, 45, 60].map((m) => {
            const tow = T0 + m * 60;
            return { m, v: R.klobuchar(D.nav.ion, lla[0], lla[1], 0, 90, tow) / (1 + 16 * 0.03 ** 3) / M_PER_TECU };
        });
        return { a, b, B, klob, kMean: klob.reduce((s, x) => s + x.v, 0) / klob.length, meas: a + b * 0.5 };
    }

    // Smoothing: code-minus-carrier, raw and smoothed, against the 2·I divergence predicted from TEC.
    function smoothStats() {
        const arc = arcsSorted[st.arc];
        const P = arc.pts.map((p) => p.C1), L = arc.pts.map((p) => p.L1 * raw.lam1);
        const S = R.hatch(P, L, st.M);
        const twoI = arc.pts.map((p) => 2 * p.stec * M_PER_TECU); // code-minus-carrier contains +2I (plus a constant)
        const cmcRaw = P.map((v, j) => v - L[j] - twoI[j]);
        const cmcS = S.map((v, j) => (v == null ? null : v - L[j] - twoI[j]));
        const mean = (arr) => { const v = arr.filter((x) => x != null); return v.reduce((s, x) => s + x, 0) / v.length; };
        const m0 = mean(cmcRaw);
        const rawR = cmcRaw.map((v) => v - m0), smR = cmcS.map((v) => (v == null ? null : v - m0));
        const std = (arr, from = 0) => { const v = arr.slice(from).filter((x) => x != null); const m = v.reduce((s, x) => s + x, 0) / v.length; return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / v.length); };
        const settle = Math.min(st.M, Math.floor(arc.pts.length / 2));
        return { arc, rawR, smR, sdRaw: std(rawR), sdSm: std(smR, settle), twoIrel: twoI.map((v) => v - twoI[0]) };
    }

    function velStats(src) {
        const rows = src.map((v, j) => {
            const x = v.x || v;
            if (!x) return null;
            return { k: velRef[j].k, enu: enuRot(x), drift: x[3] };
        }).filter(Boolean);
        const rms = Math.sqrt(rows.reduce((s, r) => s + r.enu[0] ** 2 + r.enu[1] ** 2 + r.enu[2] ** 2, 0) / rows.length);
        const drift = rows.reduce((s, r) => s + r.drift, 0) / rows.length;
        return { rows, rms, drift };
    }

    function update() {
        if (!raw) return;
        st.seen.add(st.tab);
        let html = '', report = { seen: st.seen, clicked: st.clicked, tab: st.tab, M: st.M };
        if (st.tab === 'iono') {
            const s = ionoStats();
            html = `<div class="kv"><span>Measured vertical TEC (fit)</span><b class="c-yel">${s.a.toFixed(1)} + ${s.b.toFixed(1)}·t TECU</b></div>
              <div class="kv"><span>Klobuchar's vertical TEC</span><b class="c-red">${s.kMean.toFixed(1)} TECU</b></div>
              <div class="kv"><span>Klobuchar / measured</span><b>${(s.kMean / s.meas).toFixed(2)}×</b></div>
              <div class="kv"><span>Receiver bias B</span><b>${s.B.toFixed(1)} TECU ≈ ${(s.B * 0.105 / 0.2998).toFixed(1)} ns</b></div>
              <p class="dim">Each line is one satellite's leveled slant TEC, minus B, divided by its mapping function. If the model is right they collapse onto one curve.</p>`;
        } else if (st.tab === 'smooth') {
            const s = smoothStats();
            report.noiseRatio = s.sdSm / s.sdRaw;
            html = `<div class="kv"><span>Raw code noise + multipath (1σ)</span><b>${s.sdRaw.toFixed(2)} m</b></div>
              <div class="kv"><span>Hatch-smoothed (after settling)</span><b class="${report.noiseRatio < 0.33 ? 'ok' : 'c-yel'}">${s.sdSm.toFixed(2)} m</b></div>
              <div class="kv"><span>Ionospheric change 2ΔI over the arc</span><b>${(s.twoIrel[s.twoIrel.length - 1]).toFixed(2)} m</b></div>
              <p class="dim">Code-minus-carrier with the measured 2I removed, so what's left is code noise and multipath. Low satellites are noisier.</p>`;
        } else {
            const s = velStats(velRef);
            const mine = st.mineVel ? velStats(st.mineVel) : null;
            report.mineRms = mine ? mine.rms : null;
            html = `<div class="kv"><span>Reference 3D speed RMS</span><b class="c-yel">${(s.rms * 1000).toFixed(1)} mm/s</b></div>
              <div class="kv"><span>Your solveVel() speed RMS</span><b class="${mine && mine.rms < 0.02 ? 'ok' : ''}">${mine ? `${(mine.rms * 1000).toFixed(1)} mm/s` : '—'}</b></div>
              <div class="kv"><span>Receiver clock drift</span><b>${(s.drift / R.C * 1e6).toFixed(3)} ppm <span class="dim">(${s.drift.toFixed(0)} m/s)</span></b></div>
              <p class="dim">The station is fixed to the ground: any speed is error. Phase-derived range rates give mm/s; Doppler-only receivers typically see cm/s.</p>`;
        }
        out.innerHTML = html;
        poll(report);
        redraw();
    }

    function draw() {
        const { ctx, w, h } = view;
        ctx.fillStyle = COL.bg;
        ctx.fillRect(0, 0, w, h);
        if (!raw) { text(ctx, 'Loading RINEX data…', w / 2, h / 2, { color: COL.muted, align: 'center' }); return; }
        const xm = (tow) => (tow - T0) / 60;
        if (st.tab === 'iono') {
            const s = ionoStats();
            const f = plotFrame(view, { x0: 0, x1: 60, y0: 0, y1: Math.max(30, s.kMean * 1.4), pad: { l: 50, r: 16, t: 18, b: 38 } });
            drawAxes(view, f, { xTicks: [0, 10, 20, 30, 40, 50, 60], yTicks: niceTicks(0, f.iy(f.T), 5), xLabel: 'minutes after 00:00 GPST (09:00 local)', yFmt: (v) => v.toFixed(0) });
            text(ctx, 'equivalent vertical TEC (TECU)', f.L + 6, f.T + 6, { color: COL.muted, size: 10.5 });
            raw.arcs.forEach((a, n) => {
                ctx.strokeStyle = withAlpha(SAT_COLORS[n % SAT_COLORS.length], 0.75); ctx.lineWidth = 1.3;
                ctx.beginPath();
                let pen = false;
                a.pts.forEach((p) => {
                    if (p.el < 15) { pen = false; return; }
                    const v = (p.stec - s.B) / R.ionoMap(p.el);
                    const x = f.fx(xm(p.tow)), y = f.fy(v);
                    pen ? ctx.lineTo(x, y) : ctx.moveTo(x, y); pen = true;
                });
                ctx.stroke();
                const last = a.pts.filter((p) => p.el >= 15).pop();
                if (last) text(ctx, String(a.prn), f.fx(xm(last.tow)) + 3, f.fy((last.stec - s.B) / R.ionoMap(last.el)), { color: SAT_COLORS[n % SAT_COLORS.length], size: 9.5, font: 'mono' });
            });
            line(ctx, f.fx(0), f.fy(s.a), f.fx(60), f.fy(s.a + s.b), COL.yel, 2.5);
            ctx.strokeStyle = COL.red; ctx.lineWidth = 2; ctx.setLineDash([6, 5]);
            ctx.beginPath(); s.klob.forEach((k, i) => (i ? ctx.lineTo(f.fx(k.m), f.fy(k.v)) : ctx.moveTo(f.fx(k.m), f.fy(k.v)))); ctx.stroke(); ctx.setLineDash([]);
            text(ctx, 'Klobuchar (broadcast model)', f.R - 6, f.fy(s.klob[4].v) - 10, { color: COL.red, size: 11, align: 'right' });
            text(ctx, 'fit: a + b·t', f.R - 6, f.fy(s.a + s.b) + 14, { color: COL.yel, size: 11, align: 'right' });
        } else if (st.tab === 'smooth') {
            const s = smoothStats();
            const lim = Math.max(1, Math.min(8, s.sdRaw * 4));
            const f = plotFrame(view, { x0: 0, x1: 60, y0: -lim, y1: lim, pad: { l: 50, r: 16, t: 18, b: 38 } });
            drawAxes(view, f, { xTicks: [0, 10, 20, 30, 40, 50, 60], yTicks: niceTicks(-lim, lim, 4), xLabel: 'minutes after 00:00 GPST', yFmt: (v) => v.toFixed(1) });
            text(ctx, `PRN ${s.arc.prn}: code − carrier − 2I (m)`, f.L + 6, f.T + 6, { color: COL.muted, size: 10.5 });
            const plot = (arr, color, wdt) => {
                ctx.strokeStyle = color; ctx.lineWidth = wdt; ctx.beginPath();
                let pen = false;
                arr.forEach((v, j) => { if (v == null) { pen = false; return; } const x = f.fx(xm(s.arc.pts[j].tow)), y = f.fy(Math.max(-lim, Math.min(lim, v))); pen ? ctx.lineTo(x, y) : ctx.moveTo(x, y); pen = true; });
                ctx.stroke();
            };
            plot(s.rawR, withAlpha(COL.blue, 0.6), 1);
            plot(s.smR, COL.yel, 2.2);
            // the lag a long filter drags: −2ΔI smoothed vs instantaneous, shown as the relative iono change
            plot(s.twoIrel.map((v) => -v), withAlpha(COL.red, 0.7), 1.2);
            text(ctx, 'raw', f.R - 6, f.T + 8, { color: COL.blue, size: 11, align: 'right' });
            text(ctx, `Hatch, M = ${st.M}`, f.R - 6, f.T + 24, { color: COL.yel, size: 11, align: 'right' });
            text(ctx, '−2ΔI (divergence scale)', f.R - 6, f.T + 40, { color: COL.red, size: 11, align: 'right' });
        } else {
            const ref = velStats(velRef);
            const mine = st.mineVel ? velStats(st.mineVel) : null;
            const all = [...ref.rows, ...(mine ? mine.rows : [])].flatMap((r) => r.enu.map((v) => Math.abs(v * 1000)));
            const lim = Math.max(10, Math.min(500, Math.max(...all) * 1.15));
            const rowH = (h - 30) / 3;
            [['East', COL.blue], ['North', COL.green], ['Up', COL.yel]].forEach(([lab, c], k) => {
                const f = plotFrame(view, { x0: 0, x1: 60, y0: -lim, y1: lim, pad: { l: 54, r: 14, t: 10 + k * rowH, b: h - (10 + (k + 1) * rowH) + (k === 2 ? 28 : 8) } });
                drawAxes(view, f, { xTicks: k === 2 ? [0, 10, 20, 30, 40, 50, 60] : [], yTicks: niceTicks(-lim, lim, 2), xLabel: k === 2 ? 'minutes after 00:00 GPST' : null, yFmt: (v) => v.toFixed(0) });
                text(ctx, `${lab} velocity (mm/s)`, f.L + 6, f.T + 8, { color: c, size: 11, weight: 600 });
                const plot = (rows, color, wdt) => {
                    ctx.strokeStyle = color; ctx.lineWidth = wdt; ctx.beginPath();
                    rows.forEach((r, j) => { const x = f.fx(xm(D.obs.epochs[r.k].tow) + 0.25), y = f.fy(Math.max(-lim, Math.min(lim, r.enu[k] * 1000))); j ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
                    ctx.stroke();
                };
                plot(ref.rows, withAlpha(c, 0.85), 1.6);
                if (mine) plot(mine.rows, COL.white, 1);
            });
            if (mine) text(ctx, 'colored: reference · white: your solveVel()', w - 16, 14, { color: COL.muted, size: 10.5, align: 'right' });
        }
    }

    init();
}
