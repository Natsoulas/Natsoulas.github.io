// "Build a receiver" track: code editor + sandboxed grading worker + the real-data finale.
import { C as COL, el, fitCanvas, redrawer, button, readout, text, withAlpha, plotFrame, drawAxes, niceTicks } from './common.js';
import { PRELUDE, REF, parseNav, parseObs } from './rx-ref.js';
import { EXERCISES } from './rx-exercises.js';
import { task, challenges } from './game.js';
import { onExternalChange } from './save.js';

const REF_NAMES = Object.keys(REF);
const REF_SRC = REF_NAMES.map((n) => REF[n].toString()).join('\n\n');
const LS_CODE = (n) => `gnss-rx-code:${n}`;
const LS_PASS = (n) => `gnss-rx-pass:${n}`;
const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) {
        try {
            localStorage.setItem(k, v);
            const m = JSON.parse(localStorage.getItem('gnss-meta') || '{}');
            localStorage.setItem('gnss-meta', JSON.stringify({ ...m, updatedAt: Date.now() }));
        } catch (e) { /* ignore */ }
    },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
};

// Reference functions evaluated in this realm, for building cases and the finale.
const R = new Function(`${PRELUDE}\n${REF_SRC}\nreturn { ${REF_NAMES.join(', ')}, selectEph, sub, norm, D2R, C };`)();

// ---------- Grading worker ----------
const HARNESS = String.raw`
const __fmt = (v) => typeof v === 'object' ? JSON.stringify(v, (k, x) => typeof x === 'number' ? +x.toPrecision(10) : x) : String(v);
const __logs = [];
const console = { log: (...a) => { if (__logs.length < 60) __logs.push(a.map(__fmt).join(' ')); } };
console.warn = console.error = console.info = console.log;
function __close(a, b, tol) {
    if (typeof b === 'number') return typeof a === 'number' && Math.abs(a - b) <= tol + 1e-12 * Math.abs(b);
    if (b === null) return a === null || a === undefined;
    if (Array.isArray(b)) return Array.isArray(a) && a.length === b.length && b.every((v, i) => __close(a[i], v, tol));
    if (typeof b === 'object') return a && typeof a === 'object' && Object.keys(b).every((k) => __close(a[k], b[k], tol));
    return a === b;
}
self.onmessage = (ev) => {
    const m = ev.data;
    let user = null, compileError = null;
    try { user = new Function(m.depCode + '\n' + m.code + '\n;return typeof ' + m.name + ' === "function" ? ' + m.name + ' : null;')(); }
    catch (e) { compileError = e.name + ': ' + e.message; }
    if (!compileError && !user) compileError = 'No function named ' + m.name + ' was defined.';
    if (m.run) {
        if (compileError) { self.postMessage({ compileError }); return; }
        const calls = m.argsList || m.epochs.map((ep) => [ep, m.nav, m.mode]);
        const out = calls.map((a) => { try { const x = user(...a); return Array.isArray(x) ? x : null; } catch (e) { return null; } });
        self.postMessage({ out, logs: __logs });
        return;
    }
    const ref = new Function(m.refSrc + '\n;return ' + m.name + ';')();
    const results = m.cases.map((c) => {
        const exp = ref(...structuredClone(c.args));
        if (compileError) return { label: c.label, ok: false, exp: __fmt(exp), err: compileError };
        try {
            const got = user(...structuredClone(c.args));
            return { label: c.label, ok: __close(got, exp, m.tol), got: __fmt(got), exp: __fmt(exp) };
        } catch (e) { return { label: c.label, ok: false, exp: __fmt(exp), err: e.name + ': ' + e.message }; }
    });
    self.postMessage({ results, logs: __logs, compileError });
};`;
const WORKER_URL = URL.createObjectURL(new Blob([PRELUDE + HARNESS], { type: 'text/javascript' }));

function runInWorker(msg, timeoutMs = 8000) {
    return new Promise((resolve) => {
        const w = new Worker(WORKER_URL);
        const timer = setTimeout(() => { w.terminate(); resolve({ timeout: true }); }, timeoutMs);
        w.onmessage = (e) => { clearTimeout(timer); w.terminate(); resolve(e.data); };
        w.onerror = (e) => { clearTimeout(timer); w.terminate(); resolve({ compileError: e.message || 'Worker error' }); e.preventDefault(); };
        w.postMessage(msg);
    });
}

// Source of a dependency: the reader's own passing code if they have it, else the reference.
function depSource(name) {
    const mine = store.get(LS_PASS(name));
    return mine || REF[name].toString();
}
function depCode(ex) {
    // Include transitive dependencies in order (e.g. satPos needs keplerE).
    const seen = new Set(), order = [];
    const visit = (n) => {
        if (seen.has(n)) return;
        seen.add(n);
        const e = EXERCISES.find((x) => x.name === n);
        (e ? e.deps : []).forEach(visit);
        order.push(n);
    };
    ex.deps.forEach(visit);
    return order.map(depSource).join('\n\n');
}

// ---------- Data ----------
let DATA = null;
async function loadData() {
    if (DATA) return DATA;
    const [n, o] = await Promise.all(['gnss/data/07590920.05n', 'gnss/data/07590920.05o'].map((u) => fetch(u).then((r) => { if (!r.ok) throw new Error(u); return r.text(); })));
    const nav = parseNav(n), obs = parseObs(o);
    const ep0 = obs.epochs[0];
    const someSats = ep0.sats.slice(0, 6).map((s) => ({ prn: s.prn, pos: R.satPos(R.selectEph(nav, s.prn, ep0.tow), ep0.tow - 0.07) }));
    const seenPrn = new Set();
    const someEph = nav.eph.filter((e) => (seenPrn.has(e.prn) ? false : (seenPrn.add(e.prn), true))).slice(0, 4);
    // Solver cases: exact synthetic ranges, then the real corrected ranges of one epoch.
    const truth = obs.approx;
    const synth = someSats.map((s) => ({ pos: s.pos, rho: R.norm(R.sub(s.pos, truth)) + 12345.6 }));
    const real = correctedMeas(ep0, nav, 'L1', [...truth, 0]);
    const pvtCases = [
        { label: 'Exact ranges, cδt = 12,345.6 m', args: [synth, null] },
        { label: 'Same, from a nearby guess', args: [synth, [truth[0] + 5e3, truth[1] - 5e3, truth[2] + 1e3, 0]] },
        { label: 'Real corrected pseudoranges (epoch 1)', args: [real, null] },
    ];
    const fixCases = [0, 40, 80, 110].flatMap((k) => ['L1', 'IF'].map((mode) => ({ label: `Epoch ${k + 1}, ${mode === 'L1' ? 'L1 + Klobuchar' : 'iono-free'}`, args: [obs.epochs[Math.min(k, obs.epochs.length - 1)], nav, mode] })));
    DATA = { nav, obs, epoch0: ep0, someSats, someEph, pvtCases, fixCases };
    DATA.raw = buildRaw(nav, obs);
    return DATA;
}

// The reference pipeline with switchable corrections (used for the finale's "what is each term worth").
function correctedMeas(epoch, nav, mode, x, off = {}) {
    const meas = [];
    const first = !x || (x[0] === 0 && x[1] === 0 && x[2] === 0);
    const lla = first ? null : R.ecef2lla(x);
    for (const s of epoch.sats) {
        const P = mode === 'IF' ? (s.P2 ? R.ionoFree(s.C1, s.P2) : null) : s.C1;
        if (!P) continue;
        const eph = R.selectEph(nav, s.prn, epoch.tow);
        if (!eph) continue;
        let tx = epoch.tow - P / R.C;
        let dts = 0;
        if (!off.clock) {
            dts = R.satClock(eph, tx);
            if (off.rel) { const n = Math.sqrt(3.986005e14 / eph.sqrtA ** 6) + eph.dn; const E = R.keplerE(eph.M0 + n * (tx - eph.toe), eph.e); dts -= -4.442807633e-10 * eph.e * eph.sqrtA * Math.sin(E); }
            if (mode === 'IF' || off.tgd) dts += eph.tgd;
        }
        tx -= dts;
        let pos = R.satPos(eph, tx);
        if (!off.sagnac) pos = R.sagnac(pos, first ? P / R.C : R.norm(R.sub(pos, x.slice(0, 3))) / R.C);
        let rho = P + R.C * dts;
        if (!first) {
            const [az, el] = R.azEl(x.slice(0, 3), pos);
            if (el < 10) continue;
            if (!off.tropo) rho -= R.tropo(lla[0], lla[2], el);
            if (mode !== 'IF' && !off.iono) rho -= R.klobuchar(nav.ion, lla[0], lla[1], az, el, epoch.tow);
        }
        meas.push({ pos, rho });
    }
    return meas;
}
function refFix(epoch, nav, mode, off) {
    let x = [0, 0, 0, 0];
    for (let pass = 0; pass < 4; pass++) {
        const meas = correctedMeas(epoch, nav, mode, x, off);
        if (meas.length < 4) return null;
        x = R.solvePvt(meas, x);
    }
    return x;
}

// ---------- Chapter 14 data: continuous arcs of dual-frequency observations ----------
export const T0 = 518400; // 2005-04-02 00:00 GPST, seconds of week
function buildRaw(nav, obs) {
    const rx = obs.approx;
    const g = (1575.42e6 / 1227.6e6) ** 2;
    const perPrn = {};
    obs.epochs.forEach((ep, i) => ep.sats.forEach((x) => { if (x.C1 && x.P2 && x.L1 && x.L2) (perPrn[x.prn] ||= []).push({ i, tow: ep.tow, ...x }); }));
    const arcs = [];
    Object.entries(perPrn).forEach(([prn, pts]) => {
        let cur = [];
        const flush = () => { if (cur.length >= 10) arcs.push({ prn: +prn, pts: cur }); cur = []; };
        pts.forEach((p, j) => { if (j && p.i !== pts[j - 1].i + 1) flush(); cur.push(p); });
        flush();
    });
    for (const arc of arcs) {
        arc.eph = R.selectEph(nav, arc.prn, arc.pts[Math.floor(arc.pts.length / 2)].tow);
        if (!arc.eph) continue;
        const tgdTec = R.slantTec(0, R.C * arc.eph.tgd * (g - 1)); // satellite bias from the broadcast TGD
        arc.pts.forEach((p) => {
            const [az, el] = R.azEl(rx, R.satPos(arc.eph, p.tow));
            Object.assign(p, { az, el, t: (p.tow - T0) / 3600, code: R.slantTec(p.C1, p.P2) - tgdTec, phase: R.phaseTec(p.L1, p.L2) });
        });
        const lev = R.levelArc(arc.pts.map((p) => p.code), arc.pts.map((p) => p.phase));
        arc.pts.forEach((p, j) => { p.stec = lev[j]; });
    }
    const good = arcs.filter((a) => a.eph);
    const fitObs = good.flatMap((a) => a.pts.filter((p) => p.el >= 15).map((p) => ({ stec: p.stec, el: p.el, t: p.t })));
    const fit = R.fitVtec(fitObs);

    // Exercise cases
    const longArcs = good.slice().sort((a, b) => b.pts.length - a.pts.length);
    const withGap = (arr, k) => arr.map((v, j) => (j === k ? null : v));
    const levelCases = longArcs.slice(0, 3).map((a, n) => {
        const code = a.pts.map((p) => p.code), phase = a.pts.map((p) => p.phase);
        return { label: `PRN ${a.prn}, ${a.pts.length} epochs${n === 2 ? ', with gaps' : ''}`, args: n === 2 ? [withGap(code, 5), withGap(phase, 9)] : [code, phase] };
    });
    const synth = [];
    for (let k = 0; k < 40; k++) { const el = 10 + (k * 37) % 80, t = (k % 20) / 20; synth.push({ stec: R.ionoMap(el) * (12 + 3 * t) - 40, el, t }); }
    const fitCases = [
        { label: 'Synthetic: a = 12, b = 3, B = −40 TECU', args: [synth] },
        { label: `Real data: ${fitObs.length} observations above 15°`, args: [fitObs] },
    ];
    const lam1 = R.C / 1575.42e6;
    const hatchCases = longArcs.slice(0, 2).flatMap((a, n) => {
        const P = a.pts.map((p) => p.C1), L = a.pts.map((p) => p.L1 * lam1);
        return [{ label: `PRN ${a.prn}, M = ${n ? 100 : 20}`, args: n ? [withGap(P, 30), L, 100] : [P, L, 20] }];
    });
    const velMeas = (k) => {
        const e0 = obs.epochs[k], e1 = obs.epochs[k + 1];
        if (!e0 || !e1) return null;
        const dt = e1.tow - e0.tow, meas = [];
        for (const x of e0.sats) {
            const y = e1.sats.find((z) => z.prn === x.prn);
            const eph = R.selectEph(nav, x.prn, e0.tow);
            if (!y || !x.L1 || !y.L1 || !eph) continue;
            const tm = e0.tow + dt / 2 - 0.075;
            const pos = R.satPos(eph, tm);
            if (R.azEl(rx, pos)[1] < 10) continue;
            meas.push({ pos, vel: R.satVel(eph, tm), rr: ((y.L1 - x.L1) * lam1) / dt });
        }
        return meas.length >= 4 ? meas : null;
    };
    const velPairs = obs.epochs.map((e, k) => k).filter((k) => k + 1 < obs.epochs.length && obs.epochs[k + 1].tow - obs.epochs[k].tow <= 31);
    const velCases = [10, 50, 90].map((k) => ({ label: `Epochs ${k + 1}→${k + 2} (real phase)`, args: [velMeas(k), rx] }));
    return { arcs: good, fit, fitObs, levelCases, fitCases, hatchCases, velCases, velMeas, velPairs, lam1, rx };
}

export { R, loadData, runInWorker, depCode, LS_PASS, LS_CODE, store, escapeHtml };

// ---------- UI: one exercise card ----------
function exerciseCard(ex, index) {
    const card = el('article', 'ex-card');
    const passed = () => !!store.get(LS_PASS(ex.name));
    card.innerHTML = `
      <header class="ex-head"><span class="ex-n">${index}</span><div><h3>${ex.title}</h3><code class="ex-sig">${ex.name}()</code></div><span class="xp">${ex.xp} XP</span></header>
      <div class="ex-prompt">${ex.prompt}</div>
      <div class="ex-deps"></div>
      <div class="ex-editor"><textarea spellcheck="false" autocapitalize="off" autocorrect="off" autocomplete="off" wrap="off" aria-label="Code for ${ex.name}"></textarea></div>
      <div class="ex-actions btn-row"></div>
      <div class="ex-out"></div>`;
    const ta = card.querySelector('textarea');
    ta.value = store.get(LS_CODE(ex.name)) || ex.starter;
    const fit = () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight + 4, 640)}px`; };
    ta.addEventListener('input', () => { store.set(LS_CODE(ex.name), ta.value); fit(); });
    ta.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') {
            e.preventDefault();
            const { selectionStart: a, selectionEnd: b } = ta;
            ta.setRangeText('    ', a, b, 'end');
            store.set(LS_CODE(ex.name), ta.value);
        } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); run(); }
    });
    requestAnimationFrame(fit);

    const depsEl = card.querySelector('.ex-deps');
    const paintDeps = () => {
        depsEl.innerHTML = ex.deps.length
            ? 'Can call: ' + ex.deps.map((d) => `<span class="dep ${store.get(LS_PASS(d)) ? 'mine' : ''}" title="${store.get(LS_PASS(d)) ? 'your passing code' : 'reference solution (you have not passed it yet)'}">${d}</span>`).join(' ') + ' <span class="dim">· plus the prelude</span>'
            : '<span class="dim">Can call the prelude helpers (constants, sub, dot, norm, solve, wrapWeek, selectEph).</span>';
    };
    paintDeps();

    const t = task(ex.ch, `code-${ex.name}`, ex.xp, ex.title, card);
    const actions = card.querySelector('.ex-actions');
    const runBtn = button(actions, 'Run tests <kbd class="kbd-only">⌘↵</kbd>', () => run(), 'primary');
    button(actions, 'Hint', () => { out.innerHTML = `<p class="ex-hint">${ex.hint}</p>`; });
    button(actions, 'Show solution', () => {
        out.innerHTML = `<p class="dim">Reference solution (copy it in if you're stuck — you still have to pass the tests):</p><pre class="ex-sol"><code></code></pre>`;
        out.querySelector('code').textContent = REF[ex.name].toString();
    });
    button(actions, 'Reset', () => { if (confirm('Replace your code with the starter?')) { ta.value = ex.starter; store.del(LS_CODE(ex.name)); fit(); } });
    const out = card.querySelector('.ex-out');
    if (passed()) card.classList.add('is-done');

    async function run() {
        runBtn.disabled = true;
        out.innerHTML = '<p class="dim">Running…</p>';
        let d;
        try { d = await loadData(); } catch (e) { out.innerHTML = `<p class="bad">Could not load the RINEX data (${e.message}).</p>`; runBtn.disabled = false; return; }
        const res = await runInWorker({ name: ex.name, code: ta.value, depCode: depCode(ex), refSrc: depCodeRef(ex), cases: ex.cases(d), tol: ex.tol });
        runBtn.disabled = false;
        if (res.timeout) { out.innerHTML = '<p class="bad">Timed out after 8 s — an infinite loop?</p>'; return; }
        const rs = res.results || [];
        const nOk = rs.filter((r) => r.ok).length;
        const all = rs.length && nOk === rs.length;
        let html = `<p class="${all ? 'ok' : 'bad'}"><b>${all ? 'All tests passed.' : `${nOk} / ${rs.length} tests passed.`}</b> <span class="dim">Tolerance ±${ex.tol}</span></p>`;
        if (res.compileError) html += `<p class="bad ex-err">${escapeHtml(res.compileError)}</p>`;
        html += '<table class="ex-tests"><tbody>' + rs.map((r) => `<tr class="${r.ok ? 'pass' : 'fail'}"><td>${r.ok ? '✓' : '✗'}</td><td>${escapeHtml(r.label)}</td><td>${r.ok ? `<code>${escapeHtml(short(r.got))}</code>` : `${r.err ? `<span class="bad">${escapeHtml(r.err)}</span>` : `got <code>${escapeHtml(short(r.got))}</code>`}<br>want <code>${escapeHtml(short(r.exp))}</code>`}</td></tr>`).join('') + '</tbody></table>';
        if (res.logs && res.logs.length) html += `<pre class="ex-log">${escapeHtml(res.logs.join('\n'))}</pre>`;
        out.innerHTML = html;
        if (all) {
            store.set(LS_PASS(ex.name), ta.value);
            card.classList.add('is-done');
            t.complete();
            document.dispatchEvent(new CustomEvent('rx-passed', { detail: ex.name }));
        }
    }
    document.addEventListener('rx-passed', paintDeps);
    // Another tab edited this code or passed this exercise: follow along (unless we're typing here).
    onExternalChange(LS_CODE(ex.name), (v) => { if (typeof v === 'string' && document.activeElement !== ta) { ta.value = v; fit(); } });
    onExternalChange(LS_PASS(ex.name), (v) => { if (v) { card.classList.add('is-done'); document.dispatchEvent(new CustomEvent('rx-passed', { detail: ex.name })); } });
    return card;
}

// Grading uses the reference for the function itself plus every reference it calls.
function depCodeRef() { return REF_SRC; }
const short = (s) => (s && s.length > 160 ? s.slice(0, 157) + '…' : s ?? 'undefined');
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- The finale: an hour of real fixes ----------
function initFinale(root) {
    const canvas = root.querySelector('canvas');
    const panel = root.querySelector('.fig-controls');
    const view = fitCanvas(canvas, () => redraw());
    const redraw = redrawer(draw);
    const st = { mode: 'L1', off: {}, mine: null, ref: null, enu: null };
    let D = null;

    const modeRow = el('div', 'btn-row');
    panel.appendChild(el('span', 'ctl-head', '<span class="ctl-name">Measurement</span>'));
    panel.appendChild(modeRow);
    const modeBtns = [['L1', 'L1 + Klobuchar'], ['IF', 'Iono-free C1/P2']].map(([m, lab]) => {
        const b = button(modeRow, lab, () => { st.mode = m; modeBtns.forEach((x) => x.classList.toggle('primary', x === b)); compute(); });
        if (m === st.mode) b.classList.add('primary');
        return b;
    });
    panel.appendChild(el('div', 'ctl-sep', 'Turn corrections off'));
    const OFFS = [['clock', 'Satellite clock (all terms)'], ['rel', 'Relativistic term only'], ['tgd', 'TGD only (L1)'], ['sagnac', 'Earth rotation (Sagnac)'], ['iono', 'Klobuchar ionosphere'], ['tropo', 'Troposphere']];
    OFFS.forEach(([k, lab]) => {
        const row = el('label', 'chk');
        row.innerHTML = `<input type="checkbox"> <span>${lab}</span>`;
        row.querySelector('input').addEventListener('change', (e) => { st.off[k] = e.target.checked; compute(); });
        panel.appendChild(row);
    });
    const mineRow = el('div', 'btn-row');
    panel.appendChild(mineRow);
    const mineBtn = button(mineRow, 'Run my fixEpoch() on the hour', () => runMine(), 'primary');
    const out = readout(panel);
    const poll = challenges(root.parentElement.querySelector('.missions-slot'), 'ch-fix', [
        { id: 'mine2m', xp: 80, title: 'Your receiver works', desc: 'Run your own fixEpoch() over the whole hour with horizontal RMS under 2 m.', check: (s) => s.mineH != null && s.mineH < 2 },
        { id: 'sagnac', xp: 25, title: 'What Earth rotation costs', desc: 'Turn off the Sagnac correction and read the damage.', check: (s) => s.off.sagnac && s.refH > 10 },
        { id: 'clock', xp: 25, title: 'Ignore the satellite clock', desc: 'Drop the broadcast clock correction entirely.', check: (s) => s.off.clock },
        { id: 'quiet', xp: 25, title: 'When single frequency wins', desc: 'Compare: on this quiet ionosphere day, which mode has the lower vertical RMS?', check: (s) => s.seenBoth },
    ]);
    const seenModes = new Set();

    function enu(x) {
        const t = D.obs.approx;
        const [la, lo] = R.ecef2lla(t).map((v, i) => (i < 2 ? v * R.D2R : v));
        const d = R.sub(x, t);
        const sl = Math.sin(la), cl = Math.cos(la), so = Math.sin(lo), co = Math.cos(lo);
        return [-so * d[0] + co * d[1], -sl * co * d[0] - sl * so * d[1] + cl * d[2], cl * co * d[0] + cl * so * d[1] + sl * d[2]];
    }
    const rms = (arr, f) => { const v = arr.filter(Boolean).map(f); return v.length ? Math.sqrt(v.reduce((a, b) => a + b, 0) / v.length) : null; };

    async function compute() {
        D = D || await loadData();
        st.ref = D.obs.epochs.map((ep) => { const x = refFix(ep, D.nav, st.mode, st.off); return x ? enu(x) : null; });
        st.clean = D.obs.epochs.map((ep) => { const x = refFix(ep, D.nav, st.mode, {}); return x ? enu(x) : null; });
        seenModes.add(st.mode);
        report();
    }
    async function runMine() {
        D = D || await loadData();
        const passed = store.get(LS_PASS('fixEpoch'));
        const code = passed || store.get(LS_CODE('fixEpoch'));
        if (!code) { out.insertAdjacentHTML('afterbegin', '<p class="bad">Write fixEpoch() in exercise 12 first.</p>'); return; }
        mineBtn.disabled = true;
        const ex = EXERCISES.find((e) => e.name === 'fixEpoch');
        const res = await runInWorker({ run: true, name: 'fixEpoch', code, depCode: depCode(ex), epochs: D.obs.epochs, nav: D.nav, mode: st.mode }, 20000);
        mineBtn.disabled = false;
        if (res.timeout || res.compileError) { st.mine = null; out.insertAdjacentHTML('afterbegin', `<p class="bad">${res.timeout ? 'Timed out.' : escapeHtml(res.compileError)}</p>`); return; }
        st.mine = res.out.map((x) => (x ? enu(x) : null));
        st.mineMode = st.mode;
        report();
    }

    function report() {
        const H = (e) => e[0] ** 2 + e[1] ** 2, V = (e) => e[2] ** 2;
        const refH = rms(st.ref, H), refV = rms(st.ref, V);
        const cH = rms(st.clean, H), cV = rms(st.clean, V);
        const mineH = st.mine && st.mineMode === st.mode ? rms(st.mine, H) : null;
        const mineV = st.mine && st.mineMode === st.mode ? rms(st.mine, V) : null;
        const anyOff = Object.values(st.off).some(Boolean);
        out.innerHTML = `
          <div class="kv"><span>Reference ${anyOff ? '(corrections off)' : ''} H / V RMS</span><b class="${anyOff ? 'c-red' : 'c-yel'}">${fmt(refH)} / ${fmt(refV)}</b></div>
          ${anyOff ? `<div class="kv"><span>All corrections on</span><b>${fmt(cH)} / ${fmt(cV)}</b></div>` : ''}
          <div class="kv"><span>Your fixEpoch() H / V RMS</span><b class="${mineH != null && mineH < 2 ? 'ok' : ''}">${mineH != null ? `${fmt(mineH)} / ${fmt(mineV)}` : '—'}</b></div>
          <div class="kv"><span>Epochs</span><b>${st.ref.filter(Boolean).length} × 30 s</b></div>
          <p class="dim">Errors are relative to the station's surveyed position in the RINEX header.</p>`;
        poll({ mineH, refH, off: st.off, seenBoth: seenModes.size === 2 });
        redraw();
    }
    const fmt = (v) => (v == null ? '—' : v >= 1000 ? `${(v / 1000).toFixed(1)} km` : `${v.toFixed(2)} m`);

    function draw() {
        const { ctx, w, h } = view;
        ctx.fillStyle = COL.bg;
        ctx.fillRect(0, 0, w, h);
        if (!st.ref) { text(ctx, 'Loading RINEX data…', w / 2, h / 2, { color: COL.muted, align: 'center' }); return; }
        const series = [st.ref, st.mine && st.mineMode === st.mode ? st.mine : null].filter(Boolean);
        let m = 2;
        series.forEach((s) => s.forEach((e) => e && e.forEach((v) => { if (Math.abs(v) < 1e5) m = Math.max(m, Math.abs(v)); })));
        m = Math.min(m * 1.1, 1e5);
        const labels = [['East', COL.blue], ['North', COL.green], ['Up', COL.yel]];
        const rowH = (h - 30) / 3;
        labels.forEach(([lab, c], k) => {
            const f = plotFrame(view, { x0: 0, x1: 60, y0: -m, y1: m, pad: { l: 54, r: 14, t: 10 + k * rowH, b: h - (10 + (k + 1) * rowH) + (k === 2 ? 28 : 8) } });
            drawAxes(view, f, { xTicks: k === 2 ? [0, 10, 20, 30, 40, 50, 60] : [], yTicks: niceTicks(-m, m, 2), xLabel: k === 2 ? 'minutes after 2005-04-02 00:00 GPST' : null, yFmt: (v) => (Math.abs(v) >= 1000 ? `${v / 1000}k` : String(v)) });
            text(ctx, `${lab} error (m)`, f.L + 6, f.T + 8, { color: c, size: 11, weight: 600 });
            const plot = (s, color, width) => {
                ctx.strokeStyle = color; ctx.lineWidth = width;
                ctx.beginPath();
                let pen = false;
                s.forEach((e, i) => {
                    if (!e) { pen = false; return; }
                    const x = f.fx((i * 30) / 60), y = f.fy(Math.max(-m, Math.min(m, e[k])));
                    pen ? ctx.lineTo(x, y) : ctx.moveTo(x, y); pen = true;
                });
                ctx.stroke();
            };
            plot(st.ref, withAlpha(c, 0.85), 1.6);
            if (st.mine && st.mineMode === st.mode) plot(st.mine, COL.white, 1);
        });
        text(ctx, st.mine && st.mineMode === st.mode ? 'colored: reference · white: your fixEpoch()' : 'reference pipeline', w - 16, 14, { color: COL.muted, size: 10.5, align: 'right' });
    }
    compute();
}

// ---------- Mount ----------
export function initReceiverTrack() {
    let k = 0;
    EXERCISES.forEach((ex) => {
        k++;
        const slot = document.querySelector(`#${ex.ch} .ex-slot`);
        if (slot) slot.appendChild(exerciseCard(ex, k));
    });
    const fin = document.querySelector('#rx-finale');
    if (fin) initFinale(fin);
    if (window.MathJax && MathJax.typesetPromise) MathJax.startup.promise.then(() => MathJax.typesetPromise(document.querySelectorAll('.ex-prompt')));
}
