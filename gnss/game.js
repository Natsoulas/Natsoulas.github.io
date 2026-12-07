// Game layer: XP, ranks, live lab challenges and problem sets, persisted in localStorage.
import { el } from './common.js';
import { readJSON, writeJSON, onExternalChange, requestPersistence, resetAll } from './save.js';

const KEY = 'gnss-course-progress-v1';
const saved = readJSON(KEY);
const done = new Set(saved.done || []);
const tries = saved.tries || {};

const items = new Map(); // id → { xp, kind, chapter, title, el }
const listeners = new Set();

// Receiver-state ranks, from cold start to centimeter-level.
// Thresholds are fractions of the total XP on the page, so adding content keeps the ladder honest.
export const RANKS = [
    { f: 0, name: 'Cold start', note: 'No almanac, no time, no position.' },
    { f: 0.03, name: 'Searching', note: 'Sweeping code phase and Doppler.' },
    { f: 0.08, name: 'Acquired', note: 'You found a correlation peak.' },
    { f: 0.15, name: 'Code lock', note: 'DLL is pulling in.' },
    { f: 0.24, name: 'Carrier lock', note: 'PLL locked, data bits decoding.' },
    { f: 0.35, name: '3D fix', note: 'Four unknowns, four (or more) equations.' },
    { f: 0.48, name: 'Integrity monitored', note: 'You can tell when a fix is lying.' },
    { f: 0.62, name: 'Receiver builder', note: 'Your own code turns RINEX into a position.' },
    { f: 0.8, name: 'Meter-level', note: 'Every correction accounted for.' },
    { f: 0.95, name: 'RTK fixed', note: 'Integer ambiguities resolved. Centimeters.' },
].map((r) => ({ ...r, get xp() { return Math.round(r.f * maxXp()); } }));

// Merge with what other tabs saved since we loaded, so no tab can overwrite another's progress.
function persist() {
    const cur = readJSON(KEY);
    (cur.done || []).forEach((id) => done.add(id));
    Object.entries(cur.tries || {}).forEach(([k, v]) => { tries[k] = Math.max(tries[k] || 0, v); });
    writeJSON(KEY, { done: [...done], tries });
}

// Live sync: progress made in another tab shows up here without a reload.
onExternalChange(KEY, (v) => {
    if (!v) return;
    let changed = false;
    (v.done || []).forEach((id) => {
        if (done.has(id)) return;
        done.add(id);
        changed = true;
        const it = items.get(id);
        if (it && it.el) it.el.classList.add('is-done', ...(it.kind === 'quiz' ? ['answered'] : []));
    });
    if (changed) emit();
});

export function totalXp() {
    let s = 0;
    items.forEach((it, id) => { if (done.has(id)) s += it.xp; });
    return s;
}
export function maxXp() { let s = 0; items.forEach((it) => { s += it.xp; }); return s; }
export function rankFor(xp) {
    let r = RANKS[0];
    for (const k of RANKS) if (xp >= k.xp) r = k;
    return r;
}
export function onProgress(fn) { listeners.add(fn); fn(); }
function emit(id) { listeners.forEach((fn) => fn(id)); }

export function chapterProgress(chapter) {
    let got = 0, all = 0;
    items.forEach((it, id) => { if (it.chapter === chapter) { all += it.xp; if (done.has(id)) got += it.xp; } });
    return { got, all };
}

function complete(id) {
    if (done.has(id)) return;
    done.add(id);
    persist();
    requestPersistence();
    const it = items.get(id);
    if (it && it.el) it.el.classList.add('is-done');
    toast(`+${it ? it.xp : 0} XP · ${it ? it.title : ''}`);
    emit(id);
}

export function resetProgress() { resetAll(); }

// ---------- Toasts ----------
let toastBox;
export function toast(msg) {
    if (!toastBox) { toastBox = el('div', 'toast-box'); document.body.appendChild(toastBox); }
    const t = el('div', 'toast', msg);
    toastBox.appendChild(t);
    setTimeout(() => t.classList.add('out'), 2600);
    setTimeout(() => t.remove(), 3200);
}

// ---------- Generic tasks (coding exercises) ----------
// Registers an XP item whose completion the caller decides. Returns { done, complete }.
export function task(chapter, key, xp, title, el) {
    const id = `${chapter}:${key}`;
    items.set(id, { xp, kind: 'code', chapter, title, el });
    if (done.has(id) && el) el.classList.add('is-done');
    return { get done() { return done.has(id); }, complete: () => complete(id) };
}

// ---------- Lab challenges ----------
// A challenge is a goal the reader reaches by manipulating a figure. check(state) is polled on every update.
export function challenges(container, chapter, list) {
    const box = el('div', 'missions');
    box.appendChild(el('div', 'missions-head', '<iconify-icon icon="mdi:flag-checkered"></iconify-icon> Lab missions'));
    const entries = list.map((c) => {
        const id = `${chapter}:${c.id}`;
        const row = el('div', 'mission');
        row.innerHTML = `<span class="mission-check"></span><div><b>${c.title}</b><p>${c.desc}</p></div><span class="xp">${c.xp} XP</span>`;
        box.appendChild(row);
        items.set(id, { xp: c.xp, kind: 'lab', chapter, title: c.title, el: row });
        if (done.has(id)) row.classList.add('is-done');
        return { id, check: c.check };
    });
    container.appendChild(box);
    return (state) => {
        entries.forEach((e) => {
            if (done.has(e.id)) return;
            let ok = false;
            try { ok = e.check(state); } catch (err) { ok = false; }
            if (ok) complete(e.id);
        });
    };
}

// ---------- Problem sets ----------
// Question kinds: { type: 'mc', q, options, answer (index), why } and
// { type: 'num', q, answer, tol (relative), unit, why } (answer may be a function for randomized params).
export function problemSet(container, chapter, questions) {
    const box = el('div', 'pset');
    box.appendChild(el('div', 'pset-head', '<iconify-icon icon="mdi:pencil-ruler"></iconify-icon> Problem set'));
    questions.forEach((qq, qi) => {
        const id = `${chapter}:q${qi + 1}`;
        const xp = qq.xp || (qq.type === 'num' ? 30 : 20);
        const card = el('div', 'pq');
        items.set(id, { xp, kind: 'quiz', chapter, title: `Problem ${qi + 1}`, el: card });
        card.innerHTML = `<div class="pq-top"><span class="pq-n">${qi + 1}</span><div class="pq-q">${qq.q}</div><span class="xp">${xp} XP</span></div>`;
        const body = el('div', 'pq-body');
        card.appendChild(body);
        const fb = el('div', 'pq-fb');
        const why = el('div', 'pq-why', `<b>Solution.</b> ${qq.why}`);
        const reveal = () => { why.classList.add('show'); typeset(why); };
        if (qq.type === 'mc') {
            const opts = el('div', 'pq-opts');
            qq.options.forEach((o, oi) => {
                const b = el('button', 'pq-opt', o);
                b.type = 'button';
                b.addEventListener('click', () => {
                    if (card.classList.contains('answered')) return;
                    tries[id] = (tries[id] || 0) + 1;
                    announce(id, chapter, qi, oi === qq.answer);
                    if (oi === qq.answer) {
                        b.classList.add('right');
                        card.classList.add('answered');
                        fb.innerHTML = '<span class="ok">Correct.</span>';
                        complete(id);
                        reveal();
                    } else {
                        b.classList.add('wrong');
                        b.disabled = true;
                        fb.innerHTML = '<span class="bad">Not quite — try again.</span>';
                    }
                    persist();
                });
                opts.appendChild(b);
            });
            body.appendChild(opts);
        } else {
            const row = el('div', 'pq-num');
            const input = el('input');
            Object.assign(input, { type: 'text', inputMode: 'decimal', placeholder: 'your answer', autocomplete: 'off' });
            const unit = el('span', 'pq-unit', qq.unit || '');
            const check = el('button', 'fig-btn primary', 'Check');
            check.type = 'button';
            const giveUp = el('button', 'fig-btn', 'Show solution');
            giveUp.type = 'button';
            row.append(input, unit, check, giveUp);
            body.appendChild(row);
            const go = () => {
                const v = parseFloat(input.value.replace(/[−–]/g, '-').replace(/,/g, ''));
                if (!isFinite(v)) { fb.innerHTML = '<span class="dim">Enter a number.</span>'; return; }
                tries[id] = (tries[id] || 0) + 1;
                const ans = typeof qq.answer === 'function' ? qq.answer() : qq.answer;
                const tol = qq.tol ?? 0.03;
                const right = Math.abs(v - ans) <= Math.abs(ans) * tol + (qq.abs || 0);
                announce(id, chapter, qi, right);
                if (right) {
                    fb.innerHTML = `<span class="ok">Correct</span> <span class="dim">(${fmtAns(ans)} ${qq.unit || ''})</span>`;
                    card.classList.add('answered');
                    complete(id);
                    reveal();
                } else {
                    fb.innerHTML = `<span class="bad">Not within tolerance (±${Math.round(tol * 100)}%).</span>${tries[id] >= 2 ? ' <span class="dim">Hint: ' + (qq.hint || 'check units.') + '</span>' : ''}`;
                }
                persist();
            };
            check.addEventListener('click', go);
            input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
            giveUp.addEventListener('click', () => {
                const ans = typeof qq.answer === 'function' ? qq.answer() : qq.answer;
                fb.innerHTML = `<span class="dim">Answer: ${fmtAns(ans)} ${qq.unit || ''} (no XP)</span>`;
                reveal();
            });
        }
        if (done.has(id)) { card.classList.add('is-done', 'answered'); why.classList.add('show'); fb.innerHTML = '<span class="ok">Solved.</span>'; }
        card.append(fb, why);
        box.appendChild(card);
    });
    container.appendChild(box);
}

// Lets the practice scheduler review problem-set questions (missed ones come back first).
function announce(id, chapter, qi, ok) {
    document.dispatchEvent(new CustomEvent('gnss-answer', { detail: { id, chapter, qi, ok } }));
}

function fmtAns(v) {
    const a = Math.abs(v);
    if (a === 0) return '0';
    if (a >= 1000) return v.toLocaleString(undefined, { maximumFractionDigits: 0 });
    if (a >= 10) return v.toFixed(1);
    if (a >= 0.1) return v.toFixed(3);
    return v.toPrecision(3);
}

function typeset(node) {
    if (window.MathJax && MathJax.typesetPromise) MathJax.typesetPromise([node]).catch(() => {});
}
