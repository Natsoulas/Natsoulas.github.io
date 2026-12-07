// Shared helpers for the GNSS explainer: canvas sizing, colors, controls, small linear algebra.

// Canvases stay dark in both site themes (like the 3D viewports), so colors are fixed.
export const C = {
    bg: '#0b0d11',
    grid: 'rgba(255,255,255,0.055)',
    grid2: 'rgba(255,255,255,0.11)',
    axis: 'rgba(255,255,255,0.32)',
    text: '#dfe4ea',
    muted: '#8a94a2',
    blue: '#58c4dd',
    yel: '#ffd84d',
    red: '#fc6255',
    green: '#83c167',
    gold: '#f0ac5f',
    purple: '#b189d4',
    teal: '#5cd0b3',
    pink: '#ef7fb4',
    white: '#ffffff',
};
export const SAT_COLORS = [C.yel, C.blue, C.green, C.pink, C.gold, C.purple, C.teal, C.red];

export const SPEED_OF_LIGHT = 299792458; // m/s
export const CA_CHIP_M = SPEED_OF_LIGHT / 1.023e6; // ≈ 293.05 m per C/A chip
export const F_L1 = 1575.42e6, F_L2 = 1227.60e6, F_L5 = 1176.45e6;

export const $ = (sel, root = document) => root.querySelector(sel);

export function el(tag, cls, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
}

// A HiDPI canvas that tracks its CSS box. Returns a view whose w/h are CSS pixels.
export function fitCanvas(canvas, onSize) {
    const ctx = canvas.getContext('2d');
    const view = { canvas, ctx, w: 1, h: 1 };
    let ready = false;
    const resize = () => {
        const r = canvas.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        view.w = Math.max(1, r.width);
        view.h = Math.max(1, r.height);
        canvas.width = Math.round(view.w * dpr);
        canvas.height = Math.round(view.h * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (ready && onSize) onSize(view);
    };
    resize();
    ready = true;
    if (window.ResizeObserver) new ResizeObserver(resize).observe(canvas);
    else window.addEventListener('resize', resize);
    return view;
}

// Coalesces redraw requests into one animation frame.
export function redrawer(fn) {
    let queued = false;
    return () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => { queued = false; fn(); });
    };
}

// Runs frame(dt, t) every animation frame while el is on screen.
export function animateWhileVisible(el, frame) {
    let visible = false, raf = 0, last = 0;
    const loop = (t) => {
        const dt = last ? Math.min((t - last) / 1000, 0.1) : 0;
        last = t;
        frame(dt, t / 1000);
        raf = visible ? requestAnimationFrame(loop) : 0;
    };
    const io = new IntersectionObserver((entries) => {
        visible = entries[0].isIntersecting;
        if (visible && !raf) { last = 0; raf = requestAnimationFrame(loop); }
    }, { rootMargin: '100px' });
    io.observe(el);
}

// Pointer dragging on a canvas. hit(x, y) returns a handle or null; move(handle, x, y, e) applies it.
export function draggable(canvas, { hit, move, end, hover, tapOnly = false }) {
    let active = null;
    const pos = (e) => {
        const r = canvas.getBoundingClientRect();
        return [e.clientX - r.left, e.clientY - r.top];
    };
    // Canvases allow vertical page scrolling on touch (touch-action: pan-y). Only a touch that lands
    // on a draggable handle cancels the scroll, so the figure never traps the page.
    canvas.addEventListener('touchstart', (e) => {
        const t = e.touches[0];
        if (tapOnly || !t || e.touches.length > 1) return; // taps don't need to block scrolling
        const r = canvas.getBoundingClientRect();
        if (hit(t.clientX - r.left, t.clientY - r.top, e) != null) e.preventDefault();
    }, { passive: false });
    canvas.addEventListener('pointerdown', (e) => {
        const [x, y] = pos(e);
        active = hit(x, y, e);
        if (active != null) {
            canvas.setPointerCapture(e.pointerId);
            canvas.style.cursor = 'grabbing';
            move(active, x, y, e);
            e.preventDefault();
        }
    });
    canvas.addEventListener('pointermove', (e) => {
        const [x, y] = pos(e);
        if (active != null) { move(active, x, y, e); return; }
        const h = hit(x, y, e);
        canvas.style.cursor = h != null ? 'grab' : '';
        hover && hover(h, x, y);
    });
    const stop = (e) => {
        if (active == null) return;
        const a = active;
        active = null;
        canvas.style.cursor = '';
        // A cancelled pointer (e.g. the browser took the touch to scroll) is not a tap or a drop.
        if (e.type !== 'pointercancel') end && end(a, e);
    };
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
    canvas.addEventListener('pointerleave', () => { if (active == null) hover && hover(null); });
}

// ---------- Controls ----------
export function slider(parent, { label, min, max, step, value, fmt = (v) => v, onInput }) {
    const row = el('label', 'ctl');
    row.innerHTML = `<span class="ctl-head"><span class="ctl-name">${label}</span><output class="ctl-val"></output></span>`;
    const input = el('input');
    Object.assign(input, { type: 'range', min, max, step, value });
    row.appendChild(input);
    const out = row.querySelector('output');
    const api = {
        el: row,
        get value() { return +input.value; },
        set(v, silent) {
            input.value = v;
            out.innerHTML = fmt(+input.value);
            if (!silent) onInput && onInput(+input.value);
        },
    };
    input.addEventListener('input', () => api.set(input.value));
    out.innerHTML = fmt(+input.value);
    parent.appendChild(row);
    return api;
}

export function segmented(parent, { label, options, value, onChange }) {
    const row = el('div', 'ctl');
    if (label) row.appendChild(el('span', 'ctl-head', `<span class="ctl-name">${label}</span>`));
    const group = el('div', 'seg');
    row.appendChild(group);
    let current = value;
    const buttons = options.map((o) => {
        const b = el('button', 'seg-btn', o.label);
        b.type = 'button';
        b.addEventListener('click', () => api.set(o.value));
        group.appendChild(b);
        return [o.value, b];
    });
    const paint = () => buttons.forEach(([v, b]) => b.setAttribute('aria-pressed', String(v === current)));
    const api = {
        el: row,
        get value() { return current; },
        set(v, silent) { current = v; paint(); if (!silent) onChange && onChange(v); },
    };
    paint();
    parent.appendChild(row);
    return api;
}

export function button(parent, label, onClick, cls = '') {
    const b = el('button', `fig-btn ${cls}`, label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    parent.appendChild(b);
    return b;
}

export function readout(parent, cls = '') {
    const r = el('div', `readout ${cls}`);
    parent.appendChild(r);
    return r;
}

// ---------- Formatting ----------
export function fmtNum(v, digits = 2) {
    if (!isFinite(v)) return '∞';
    return v.toFixed(digits);
}
export function fmtDist(m) {
    const a = Math.abs(m);
    if (a >= 1e5) return `${(m / 1000).toFixed(0)} km`;
    if (a >= 1e3) return `${(m / 1000).toFixed(1)} km`;
    if (a >= 1) return `${m.toFixed(a >= 100 ? 0 : 1)} m`;
    if (a >= 0.01) return `${(m * 100).toFixed(1)} cm`;
    return `${(m * 1000).toFixed(1)} mm`;
}

// ---------- Random ----------
let spare = null;
export function randn() {
    if (spare != null) { const s = spare; spare = null; return s; }
    let u, v, s;
    do { u = Math.random() * 2 - 1; v = Math.random() * 2 - 1; s = u * u + v * v; } while (s >= 1 || s === 0);
    const k = Math.sqrt(-2 * Math.log(s) / s);
    spare = v * k;
    return u * k;
}

// ---------- Linear algebra (small dense) ----------
export function matT(A) { return A[0].map((_, j) => A.map((r) => r[j])); }
export function matMul(A, B) {
    return A.map((r) => B[0].map((_, j) => r.reduce((s, a, k) => s + a * B[k][j], 0)));
}
export function matVec(A, x) { return A.map((r) => r.reduce((s, a, k) => s + a * x[k], 0)); }

// Gauss–Jordan inverse with partial pivoting; returns null when (near-)singular.
export function matInv(A) {
    const n = A.length;
    const M = A.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
    for (let c = 0; c < n; c++) {
        let p = c;
        for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
        if (Math.abs(M[p][c]) < 1e-12) return null;
        [M[c], M[p]] = [M[p], M[c]];
        const d = M[c][c];
        for (let j = 0; j < 2 * n; j++) M[c][j] /= d;
        for (let r = 0; r < n; r++) {
            if (r === c) continue;
            const f = M[r][c];
            if (f) for (let j = 0; j < 2 * n; j++) M[r][j] -= f * M[c][j];
        }
    }
    return M.map((r) => r.slice(n));
}

// Least squares x = (HᵀH)⁻¹Hᵀy. Returns { x, P } where P = (HᵀH)⁻¹, or null.
export function leastSquares(H, y) {
    const Ht = matT(H);
    const P = matInv(matMul(Ht, H));
    if (!P) return null;
    return { x: matVec(P, matVec(Ht, y)), P };
}

// Tiny pub/sub store shared between figures (receiver location, time, mask, UERE …).
export function store(initial) {
    const state = { ...initial };
    const subs = new Set();
    return {
        state,
        set(patch, source) {
            if (Object.keys(patch).every((k) => state[k] === patch[k])) return;
            Object.assign(state, patch);
            subs.forEach((fn) => fn(state, patch, source));
        },
        on(fn) { subs.add(fn); return () => subs.delete(fn); },
    };
}

// ---------- Canvas drawing helpers ----------
export function clear(view, color = C.bg) {
    const { ctx, w, h } = view;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
}

export function text(ctx, str, x, y, { color = C.text, size = 12, align = 'left', base = 'middle', font = 'Inter', weight = 500, italic = false } = {}) {
    ctx.fillStyle = color;
    ctx.font = `${italic ? 'italic ' : ''}${weight} ${size}px ${font === 'mono' ? "'JetBrains Mono', monospace" : font === 'serif' ? "'Times New Roman', Georgia, serif" : "Inter, sans-serif"}`;
    ctx.textAlign = align;
    ctx.textBaseline = base;
    ctx.fillText(str, x, y);
}

export function line(ctx, x0, y0, x1, y1, color, width = 1, dash = null) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash || []);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.setLineDash([]);
}

export function dot(ctx, x, y, r, color, glow = 0) {
    if (glow) { ctx.shadowColor = color; ctx.shadowBlur = glow; }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
}

export function withAlpha(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// Simple 2D plot frame: maps data → pixels within padded box.
export function plotFrame(view, { x0, x1, y0, y1, pad = { l: 46, r: 14, t: 14, b: 32 } }) {
    const L = pad.l, R = view.w - pad.r, T = pad.t, B = view.h - pad.b;
    const fx = (x) => L + ((x - x0) / (x1 - x0)) * (R - L);
    const fy = (y) => B - ((y - y0) / (y1 - y0)) * (B - T);
    return { L, R, T, B, fx, fy, ix: (px) => x0 + ((px - L) / (R - L)) * (x1 - x0), iy: (py) => y0 + ((B - py) / (B - T)) * (y1 - y0) };
}

export function niceTicks(lo, hi, count = 5) {
    const span = hi - lo;
    const step0 = span / count;
    const mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const norm = step0 / mag;
    const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
    const ticks = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) ticks.push(+v.toFixed(10));
    return ticks;
}

export function drawAxes(view, f, { xTicks, yTicks, xLabel, yLabel, xFmt = (v) => v, yFmt = (v) => v, zeroLine = true }) {
    const { ctx } = view;
    ctx.save();
    (xTicks || []).forEach((v) => {
        line(ctx, f.fx(v), f.T, f.fx(v), f.B, C.grid);
        text(ctx, xFmt(v), f.fx(v), f.B + 12, { color: C.muted, size: 10.5, align: 'center', font: 'mono' });
    });
    (yTicks || []).forEach((v) => {
        line(ctx, f.L, f.fy(v), f.R, f.fy(v), C.grid);
        text(ctx, yFmt(v), f.L - 6, f.fy(v), { color: C.muted, size: 10.5, align: 'right', font: 'mono' });
    });
    if (zeroLine) {
        const yz = f.fy(0);
        if (yz >= f.T && yz <= f.B) line(ctx, f.L, yz, f.R, yz, C.axis);
    }
    line(ctx, f.L, f.B, f.R, f.B, C.axis);
    line(ctx, f.L, f.T, f.L, f.B, C.axis);
    if (xLabel) text(ctx, xLabel, (f.L + f.R) / 2, f.B + 33, { color: C.muted, size: 11, align: 'center', base: 'bottom' });
    if (yLabel) {
        ctx.translate(12, (f.T + f.B) / 2);
        ctx.rotate(-Math.PI / 2);
        text(ctx, yLabel, 0, 0, { color: C.muted, size: 11, align: 'center' });
    }
    ctx.restore();
}
