// Figure 1 — "Flatland" trilateration with a bad receiver clock, solved by Gauss–Newton.
import {
    C, SAT_COLORS, SPEED_OF_LIGHT, el, fitCanvas, draggable, animateWhileVisible, slider, segmented, button, readout,
    leastSquares, randn, text, dot, line, withAlpha, fmtDist,
} from './common.js';

const RE = 6371e3;
const A = 26560e3;
const D2R = Math.PI / 180;

export function initRanging(root, report = () => {}) {
    const canvas = root.querySelector('canvas');
    const panel = root.querySelector('.fig-controls');
    const view = fitCanvas(canvas, () => invalidate());

    const st = {
        sats: [38, 70, 112, 146, 160].map((a) => a * D2R),
        rx: [0, RE],
        nUse: 3,
        clockMs: 0,
        solveClock: false,
        noiseKm: 0,
        noise: [0, 0, 0, 0, 0].map(randn),
        zoom: 0,
        replayK: null, // iteration currently shown during a replay
    };
    const cam = { cx: 0, cy: 0.38 * A, s: 1 }; // s = px per meter (animated)
    let camTarget = null;
    let dirty = true;
    const invalidate = () => { dirty = true; };

    // ---------- Model ----------
    const satPos = (a) => [A * Math.cos(a), A * Math.sin(a)];
    const blocked = (s, u) => {
        // Does the segment s→u pass through Earth (other than at the receiver itself)?
        const dx = u[0] - s[0], dy = u[1] - s[1];
        const t = Math.max(0, Math.min(1, -(s[0] * dx + s[1] * dy) / (dx * dx + dy * dy)));
        const px = s[0] + t * dx, py = s[1] + t * dy;
        return t < 0.999 && Math.hypot(px, py) < RE * 0.998;
    };

    function measurements() {
        const u = st.rx;
        const out = [];
        for (let i = 0; i < st.nUse; i++) {
            const s = satPos(st.sats[i]);
            const r = Math.hypot(s[0] - u[0], s[1] - u[1]);
            const vis = !blocked(s, u);
            const rho = r + SPEED_OF_LIGHT * st.clockMs * 1e-3 + st.noiseKm * 1e3 * st.noise[i];
            out.push({ i, s, r, rho, vis });
        }
        return out;
    }

    // Gauss–Newton from Earth's center: state [x, y] or [x, y, c·δt].
    function solve(meas) {
        const used = meas.filter((m) => m.vis);
        const nState = st.solveClock ? 3 : 2;
        if (used.length < nState) return { used, nState, hist: [], ok: false };
        let x = st.solveClock ? [0, 0, 0] : [0, 0];
        const hist = [x.slice()];
        let H = null;
        for (let k = 0; k < 12; k++) {
            const y = [], rows = [];
            for (const m of used) {
                const dx = m.s[0] - x[0], dy = m.s[1] - x[1];
                const r = Math.hypot(dx, dy);
                const pred = r + (st.solveClock ? x[2] : 0);
                y.push(m.rho - pred);
                rows.push(st.solveClock ? [-dx / r, -dy / r, 1] : [-dx / r, -dy / r]);
            }
            const ls = leastSquares(rows, y);
            if (!ls) break;
            H = rows;
            x = x.map((v, j) => v + ls.x[j]);
            hist.push(x.slice());
            if (Math.hypot(...ls.x) < 1e-3) break;
        }
        const res = used.map((m) => m.rho - Math.hypot(m.s[0] - x[0], m.s[1] - x[1]) - (st.solveClock ? x[2] : 0));
        return { used, nState, hist, x, H, res, ok: hist.length > 1 };
    }

    // ---------- Camera ----------
    function fitScale(zoom) {
        if (zoom === 0) return Math.min(view.w / (2.2 * A), view.h / (1.42 * A));
        const span = zoom === 1 ? 5000e3 : 500e3;
        return Math.min(view.w, view.h * 1.4) / span;
    }
    function camGoal() {
        return st.zoom === 0 ? { cx: 0, cy: 0.38 * A, s: fitScale(0) } : { cx: st.rx[0], cy: st.rx[1], s: fitScale(st.zoom) };
    }
    cam.s = fitScale(0);
    const toPx = (p) => [view.w / 2 + (p[0] - cam.cx) * cam.s, view.h / 2 - (p[1] - cam.cy) * cam.s];
    const toWorld = (x, y) => [cam.cx + (x - view.w / 2) / cam.s, cam.cy - (y - view.h / 2) / cam.s];

    // ---------- Interaction ----------
    draggable(canvas, {
        hit(x, y) {
            const [rx, ry] = toPx(st.rx);
            if (Math.hypot(x - rx, y - ry) < 16) return { kind: 'rx' };
            for (let i = 0; i < st.nUse; i++) {
                const [sx, sy] = toPx(satPos(st.sats[i]));
                if (Math.hypot(x - sx, y - sy) < 16) return { kind: 'sat', i };
            }
            return null;
        },
        move(h, x, y) {
            const p = toWorld(x, y);
            if (h.kind === 'rx') {
                const r = Math.hypot(p[0], p[1]);
                const rr = Math.min(Math.max(r, RE), A * 0.8);
                st.rx = [p[0] / r * rr, p[1] / r * rr];
                if (st.zoom) { camTarget = camGoal(); }
            } else {
                let a = Math.atan2(p[1], p[0]);
                if (a < -Math.PI / 2) a += 2 * Math.PI;
                st.sats[h.i] = Math.min(Math.max(a, -12 * D2R), 192 * D2R);
            }
            st.replayK = null;
            update();
        },
    });

    // ---------- Controls ----------
    segmented(panel, {
        label: 'Satellites tracked', value: st.nUse,
        options: [2, 3, 4, 5].map((n) => ({ value: n, label: String(n) })),
        onChange: (v) => { st.nUse = v; update(); },
    });
    const clockCtl = slider(panel, {
        label: 'Receiver clock error δt', min: -10, max: 10, step: 0.1, value: st.clockMs,
        fmt: (v) => `${v.toFixed(1)} ms <span class="dim">→ c·δt = ${(SPEED_OF_LIGHT * v * 1e-6).toFixed(0)} km</span>`,
        onInput: (v) => { st.clockMs = v; update(); },
    });
    segmented(panel, {
        label: 'Receiver solves for', value: st.solveClock,
        options: [{ value: false, label: 'x, y' }, { value: true, label: 'x, y, c·δt' }],
        onChange: (v) => { st.solveClock = v; update(); },
    });
    slider(panel, {
        label: 'Range noise σ <span class="dim">(exaggerated)</span>', min: 0, max: 400, step: 10, value: st.noiseKm,
        fmt: (v) => `${v} km`,
        onInput: (v) => { st.noiseKm = v; update(); },
    });
    segmented(panel, {
        label: 'View', value: st.zoom,
        options: [{ value: 0, label: 'Orbit' }, { value: 1, label: '5000 km' }, { value: 2, label: '500 km' }],
        onChange: (v) => { st.zoom = v; camTarget = camGoal(); update(); },
    });
    const btns = el('div', 'btn-row');
    panel.appendChild(btns);
    button(btns, 'Replay iterations', () => { st.replayK = 0; st.replayT = 0; invalidate(); }, 'primary');
    button(btns, 'New noise', () => { st.noise = st.noise.map(randn); update(); });
    const out = readout(panel);
    const hOut = root.querySelector('.fig-hmatrix');

    let sol, meas;
    function update() {
        meas = measurements();
        sol = solve(meas);
        renderReadout();
        invalidate();
        report({
            nUse: st.nUse, nVis: sol.used.length, solveClock: st.solveClock, clockMs: st.clockMs, noiseKm: st.noiseKm,
            zoom: st.zoom, ok: sol.ok, err: sol.ok ? Math.hypot(sol.x[0] - st.rx[0], sol.x[1] - st.rx[1]) : Infinity,
            alt: Math.hypot(...st.rx) - RE,
        });
    }

    function renderReadout() {
        const cdt = SPEED_OF_LIGHT * st.clockMs * 1e-3;
        let html = '';
        const nVis = sol.used.length;
        if (!sol.ok) {
            html += `<p class="warn">${nVis} usable range${nVis === 1 ? '' : 's'} for ${sol.nState} unknowns — underdetermined.</p>`;
        } else {
            const err = Math.hypot(sol.x[0] - st.rx[0], sol.x[1] - st.rx[1]);
            html += `<div class="kv"><span>Position error ‖û − u‖</span><b class="${err < 1e3 ? 'ok' : 'bad'}">${fmtDist(err)}</b></div>`;
            if (st.solveClock) html += `<div class="kv"><span>Estimated c·δt</span><b>${fmtDist(sol.x[2])} <span class="dim">(true ${fmtDist(cdt)})</span></b></div>`;
            const rms = Math.sqrt(sol.res.reduce((s, r) => s + r * r, 0) / sol.res.length);
            html += `<div class="kv"><span>Residual RMS</span><b>${fmtDist(rms)}</b></div>`;
            html += `<div class="kv"><span>Gauss–Newton iterations</span><b>${sol.hist.length - 1}</b></div>`;
            if (nVis === sol.nState && st.noiseKm > 0) html += `<p class="dim">Exactly determined: residuals are zero even though the answer is wrong — noise goes straight into the fix.</p>`;
        }
        if (meas.some((m) => !m.vis)) html += `<p class="dim">Dimmed satellites are below the receiver's horizon (Earth blocks the signal).</p>`;
        out.innerHTML = html;

        if (hOut) {
            if (!sol.ok || !sol.H) { hOut.innerHTML = ''; return; }
            const rows = sol.H.map((r, k) => {
                const c = SAT_COLORS[sol.used[k].i];
                return `<tr style="--c:${c}"><td class="hm-lab">SV${sol.used[k].i + 1}</td>${r.map((v) => `<td>${v.toFixed(3)}</td>`).join('')}</tr>`;
            }).join('');
            const head = st.solveClock ? '<th></th><th>∂/∂x</th><th>∂/∂y</th><th>∂/∂(cδt)</th>' : '<th></th><th>∂/∂x</th><th>∂/∂y</th>';
            hOut.innerHTML = `<table class="hmatrix"><caption>H at the solution (rows = −LOS unit vector, then 1)</caption><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
        }
    }

    // ---------- Drawing ----------
    function circle(ctx, p, r, color, width, dash) {
        const [x, y] = toPx(p);
        const R = r * cam.s;
        if (R <= 0 || R > 1e7) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.setLineDash(dash || []);
        ctx.beginPath();
        ctx.arc(x, y, R, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
    }

    function drawSat(ctx, p, color, i, vis) {
        const [x, y] = toPx(p);
        ctx.save();
        ctx.globalAlpha = vis ? 1 : 0.35;
        ctx.translate(x, y);
        ctx.rotate(Math.atan2(p[1], p[0]) + Math.PI / 2);
        ctx.fillStyle = withAlpha(color, 0.35);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.fillRect(-15, -3, 9, 6); ctx.strokeRect(-15, -3, 9, 6);
        ctx.fillRect(6, -3, 9, 6); ctx.strokeRect(6, -3, 9, 6);
        ctx.fillStyle = color;
        ctx.fillRect(-4.5, -4.5, 9, 9);
        ctx.restore();
        ctx.globalAlpha = vis ? 1 : 0.4;
        text(ctx, `SV${i + 1}`, x, y - 16, { color, size: 11.5, align: 'center', font: 'mono', weight: 600 });
        ctx.globalAlpha = 1;
    }

    let pulseT = 0;
    function draw(dt) {
        const { ctx, w, h } = view;
        ctx.fillStyle = C.bg;
        ctx.fillRect(0, 0, w, h);

        // Earth
        const [ex, ey] = toPx([0, 0]);
        const er = RE * cam.s;
        const g = ctx.createRadialGradient(ex - er * 0.3, ey - er * 0.4, er * 0.1, ex, ey, er);
        g.addColorStop(0, '#1d3b57');
        g.addColorStop(1, '#0e1c2b');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(ex, ey, er, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = withAlpha(C.blue, 0.55); ctx.lineWidth = 1.2; ctx.stroke();
        if (st.zoom === 0) text(ctx, 'Earth', ex, ey + er * 0.35, { color: withAlpha(C.blue, 0.7), size: 12, align: 'center' });
        circle(ctx, [0, 0], A, 'rgba(255,255,255,0.13)', 1, [3, 6]);

        // Pseudorange circles
        const cdtHat = st.solveClock && sol.ok ? (st.replayK != null ? sol.hist[Math.min(st.replayK, sol.hist.length - 1)][2] : sol.x[2]) : 0;
        meas.forEach((m) => {
            const c = SAT_COLORS[m.i];
            if (!m.vis) return;
            circle(ctx, m.s, m.r, withAlpha(c, 0.18), 1, [2, 5]); // true range (faint)
            circle(ctx, m.s, m.rho, withAlpha(c, st.solveClock ? 0.35 : 0.9), st.solveClock ? 1 : 1.6);
            if (st.solveClock && sol.ok) circle(ctx, m.s, m.rho - cdtHat, c, 1.8);
            // Signal pulses (cosmetic): wavefronts leaving each satellite
            const period = 1.6;
            for (let k = 0; k < 2; k++) {
                const ph = ((pulseT / period + k / 2 + m.i * 0.13) % 1);
                const rr = ph * m.r;
                const a = 0.5 * (1 - ph);
                circle(ctx, m.s, rr, withAlpha(c, a * 0.5), 1);
            }
            line(ctx, ...toPx(m.s), ...toPx(st.rx), withAlpha(c, 0.25), 1, [1, 4]);
        });

        meas.forEach((m) => drawSat(ctx, m.s, SAT_COLORS[m.i], m.i, m.vis));

        // Receiver (truth)
        const [rx, ry] = toPx(st.rx);
        dot(ctx, rx, ry, 6, C.white, 12);
        ctx.strokeStyle = C.white; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(rx, ry, 11, 0, Math.PI * 2); ctx.stroke();
        text(ctx, 'u (truth)', rx + 15, ry + 14, { color: C.text, size: 12 });

        // Solver iterates and estimate
        if (sol.ok) {
            const kMax = st.replayK != null ? Math.min(st.replayK, sol.hist.length - 1) : sol.hist.length - 1;
            ctx.strokeStyle = withAlpha(C.red, 0.7);
            ctx.lineWidth = 1.2;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            sol.hist.slice(0, kMax + 1).forEach((x, k) => { const [px, py] = toPx(x); k ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
            ctx.stroke();
            ctx.setLineDash([]);
            sol.hist.slice(0, kMax + 1).forEach((x, k) => {
                const [px, py] = toPx(x);
                dot(ctx, px, py, 3, C.red);
                if (k < 3 || k === kMax) text(ctx, `x${toSub(k)}`, px + 7, py - 8, { color: C.red, size: 11.5, font: 'serif', italic: true });
            });
            const [qx, qy] = toPx(sol.hist[kMax]);
            ctx.strokeStyle = C.red; ctx.lineWidth = 2.2;
            ctx.beginPath(); ctx.moveTo(qx - 7, qy - 7); ctx.lineTo(qx + 7, qy + 7); ctx.moveTo(qx + 7, qy - 7); ctx.lineTo(qx - 7, qy + 7); ctx.stroke();
            text(ctx, 'û', qx - 12, qy + 12, { color: C.red, size: 16, font: 'serif', italic: true, weight: 600 });
        }

        // Scale bar
        const target = 100 / cam.s;
        const mag = Math.pow(10, Math.floor(Math.log10(target)));
        const len = [1, 2, 5, 10].map((k) => k * mag).filter((v) => v <= target).pop();
        const px = len * cam.s;
        line(ctx, w - 20 - px, h - 18, w - 20, h - 18, C.muted, 1.5);
        text(ctx, fmtDist(len), w - 20 - px / 2, h - 28, { color: C.muted, size: 11, align: 'center', font: 'mono' });
    }

    const toSub = (k) => String(k).split('').map((d) => '₀₁₂₃₄₅₆₇₈₉'[d]).join('');

    animateWhileVisible(canvas, (dt) => {
        pulseT += dt;
        if (camTarget) {
            const k = 1 - Math.pow(0.002, dt);
            cam.cx += (camTarget.cx - cam.cx) * k;
            cam.cy += (camTarget.cy - cam.cy) * k;
            cam.s *= Math.pow(camTarget.s / cam.s, k);
            if (Math.abs(cam.s / camTarget.s - 1) < 1e-3 && Math.hypot(cam.cx - camTarget.cx, cam.cy - camTarget.cy) * cam.s < 0.5) {
                Object.assign(cam, camTarget);
                camTarget = null;
            }
        } else {
            const goal = camGoal();
            if (Math.abs(goal.s / cam.s - 1) > 1e-3) Object.assign(cam, goal); // canvas resized
        }
        if (st.replayK != null) {
            st.replayT += dt;
            const k = Math.floor(st.replayT / 0.75);
            if (k !== st.replayK) st.replayK = k;
            if (sol.ok && k > sol.hist.length + 1) st.replayK = null;
        }
        draw(dt);
        dirty = false;
    });

    update();
    clockCtl.set(st.clockMs, true);
}
