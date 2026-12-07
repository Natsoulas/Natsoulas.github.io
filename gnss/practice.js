// Duolingo-style layer: spaced-repetition review, daily streak, short practice sessions with
// hearts, per-chapter mastery crowns, and a learning path that unlocks chapters in order.
import { el } from './common.js';
import { GENERATORS } from './practice-gen.js';
import { chapterProgress, onProgress, toast } from './game.js';
import { readJSON, writeJSON, onExternalChange, openSaveDialog } from './save.js';

const KEY = 'gnss-practice-v1';
const INTERVALS = [0, 1, 3, 7, 16, 35]; // days until next review, by Leitner box 0..5
const SESSION_LEN = 8;
const HEARTS = 3;
const DAILY_GOAL = 1; // sessions per day to keep the streak

const EMPTY = () => ({ items: {}, streak: { count: 0, last: null, best: 0 }, xp: 0, sessionsToday: 0, today: null, skipped: [] });
let S = { ...EMPTY(), ...readJSON(KEY) };
let pendingXp = 0; // XP earned in this tab since the last save (added to the stored total)

// Merge another tab's saved state with ours: newest review per item wins, streaks keep the most
// recent day, XP accumulates.
function merge(stored, mine) {
    const out = { ...EMPTY(), ...stored };
    out.items = { ...(stored.items || {}) };
    Object.entries(mine.items || {}).forEach(([k, it]) => {
        const o = out.items[k];
        if (!o || (it.t || 0) >= (o.t || 0)) out.items[k] = it;
    });
    const a = stored.streak || {}, b = mine.streak || {};
    const newer = (b.last ?? -1) > (a.last ?? -1) || ((b.last ?? -1) === (a.last ?? -1) && (b.count || 0) >= (a.count || 0)) ? b : a;
    out.streak = { ...newer, best: Math.max(a.best || 0, b.best || 0) };
    out.skipped = [...new Set([...(stored.skipped || []), ...(mine.skipped || [])])];
    if (stored.today === mine.today) out.sessionsToday = Math.max(stored.sessionsToday || 0, mine.sessionsToday || 0);
    else if ((mine.today || 0) > (stored.today || 0)) { out.today = mine.today; out.sessionsToday = mine.sessionsToday; }
    out.xp = (stored.xp || 0) + pendingXp;
    return out;
}
const save = () => { S = merge(readJSON(KEY), S); pendingXp = 0; writeJSON(KEY, S); };
onExternalChange(KEY, (v) => { if (v) { S = { ...EMPTY(), ...v }; emit(); } });

const dayNum = (d = new Date()) => Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 86400000);
const today = () => dayNum();
if (S.today !== today()) { S.today = today(); S.sessionsToday = 0; save(); }

let CHAPTERS = [];
let PS = {};
const listeners = new Set();
const emit = () => listeners.forEach((f) => f());

// ---------- Scheduling ----------
function schedule(key, ch, ok) {
    const it = S.items[key] || (S.items[key] = { box: 0, due: today(), right: 0, wrong: 0, ch });
    if (ok) { it.box = Math.min(it.box + 1, 5); it.right++; }
    else { it.box = 0; it.wrong++; }
    it.due = today() + INTERVALS[it.box];
    it.ch = ch;
    it.t = Date.now();
    save();
}
export function dueItems() {
    const t = today();
    return Object.entries(S.items).filter(([, it]) => it.due <= t).sort((a, b) => a[1].box - b[1].box || a[1].due - b[1].due).map(([k]) => k);
}

// Problem-set answers feed the scheduler: misses come back today, first solves in a day.
document.addEventListener('gnss-answer', (e) => {
    const { chapter, qi, ok } = e.detail;
    const key = `ps:${chapter}:${qi}`;
    const it = S.items[key];
    if (!ok) schedule(key, chapter, false);
    else if (!it) { S.items[key] = { box: 1, due: today() + 1, right: 1, wrong: 0, ch: chapter, t: Date.now() }; save(); }
    emit();
});

// ---------- Mastery & path ----------
// Crowns 0–5: the average Leitner box over the chapter's generated problems (unseen count as 0).
export function crowns(ch) {
    const gens = GENERATORS.filter((g) => g.ch === ch);
    if (!gens.length) return null;
    const avg = gens.reduce((s, g) => s + (S.items[`gen:${g.id}`]?.box || 0), 0) / gens.length;
    return Math.floor(avg + 1e-9);
}
// A chapter unlocks when the previous one is half done (XP), has a crown, or was skipped ahead.
export function unlocked(ch) {
    const i = CHAPTERS.indexOf(ch);
    if (i <= 0 || S.skipped.includes(ch)) return true;
    const prev = CHAPTERS[i - 1];
    const p = chapterProgress(prev);
    return (p.all && p.got / p.all >= 0.5) || (crowns(prev) || 0) >= 1;
}
function nextChapter() {
    return CHAPTERS.find((ch) => { const p = chapterProgress(ch); return !p.all || p.got < p.all; }) || CHAPTERS[CHAPTERS.length - 1];
}

// ---------- Building a session ----------
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

function makeQuestion(key) {
    if (key.startsWith('gen:')) {
        const g = GENERATORS.find((x) => `gen:${x.id}` === key);
        if (!g) return null;
        return { key, ch: g.ch, kind: 'num', ...g.gen() };
    }
    const [, ch, qi] = key.split(':');
    const q = PS[ch] && PS[ch][+qi];
    if (!q) return null;
    const ans = typeof q.answer === 'function' ? q.answer() : q.answer;
    return q.type === 'mc'
        ? { key, ch, kind: 'mc', q: q.q, options: q.options, answer: q.answer, why: q.why }
        : { key, ch, kind: 'num', q: q.q, answer: ans, unit: q.unit, tol: q.tol, abs: q.abs, why: q.why };
}

function buildSession(focusCh) {
    const keys = [];
    const pool = focusCh ? [focusCh] : CHAPTERS.filter((ch) => unlocked(ch) && (chapterProgress(ch).got > 0 || ch === CHAPTERS[0]));
    const due = dueItems().filter((k) => !focusCh || S.items[k].ch === focusCh);
    keys.push(...due.slice(0, focusCh ? 3 : 5));
    const gens = shuffle(GENERATORS.filter((g) => pool.includes(g.ch)).map((g) => `gen:${g.id}`))
        .sort((a, b) => (S.items[a]?.box ?? -1) - (S.items[b]?.box ?? -1));
    for (const k of gens) { if (keys.length >= SESSION_LEN) break; if (!keys.includes(k)) keys.push(k); }
    // Small chapters: allow repeats of generators with fresh numbers.
    let guard = 0;
    while (keys.length < SESSION_LEN && gens.length && guard++ < 20) keys.push(gens[guard % gens.length]);
    return shuffle(keys).map(makeQuestion).filter(Boolean);
}

// ---------- Session UI ----------
let modal;
function typeset(node) { if (window.MathJax && MathJax.typesetPromise) MathJax.typesetPromise([node]).catch(() => {}); }
const CH_TITLE = (ch) => document.querySelector(`#${ch} .ch-head h2`)?.textContent || ch;

export function startSession(focusCh) {
    const queue = buildSession(focusCh);
    if (!queue.length) { toast('Nothing to practice yet — open a chapter first.'); return; }
    const st = { queue, i: 0, hearts: HEARTS, correct: 0, answered: 0, total: queue.length, xp: 0, missed: new Set() };
    if (!modal) {
        modal = el('dialog', 'practice');
        document.body.appendChild(modal);
        modal.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    }
    const close = () => { modal.close(); document.body.classList.remove('no-scroll'); emit(); };

    function render() {
        const q = st.queue[st.i];
        modal.current = q; // exposed for automated testing
        const pct = (100 * st.correct) / st.total;
        modal.innerHTML = `
          <div class="pr-top">
            <button class="pr-x" type="button" aria-label="Close">×</button>
            <div class="pr-bar"><div style="width:${pct}%"></div></div>
            <span class="pr-hearts" aria-label="${st.hearts} hearts">${'<iconify-icon icon="mdi:heart"></iconify-icon>'.repeat(st.hearts)}${'<iconify-icon class="lost" icon="mdi:heart-outline"></iconify-icon>'.repeat(HEARTS - st.hearts)}</span>
          </div>
          <div class="pr-body">
            <p class="pr-ch">${S.items[q.key]?.wrong && st.missed.has(q.key) ? 'Again · ' : ''}${CH_TITLE(q.ch)}${q.key.startsWith('ps:') ? ' · review' : ''}</p>
            <div class="pr-q">${q.q}</div>
            <div class="pr-ans"></div>
          </div>
          <div class="pr-foot"><div class="pr-fb"></div><button class="fig-btn primary pr-go" type="button" disabled>Check</button></div>`;
        modal.querySelector('.pr-x').addEventListener('click', close);
        const ans = modal.querySelector('.pr-ans');
        const go = modal.querySelector('.pr-go');
        let choice = null, input = null;
        if (q.kind === 'mc') {
            q.options.forEach((o, oi) => {
                const b = el('button', 'pq-opt', o);
                b.type = 'button';
                b.addEventListener('click', () => { if (go.dataset.done) return; choice = oi; ans.querySelectorAll('.pq-opt').forEach((x) => x.classList.toggle('sel', x === b)); go.disabled = false; });
                ans.appendChild(b);
            });
        } else {
            const row = el('div', 'pq-num');
            input = el('input');
            Object.assign(input, { type: 'text', inputMode: 'decimal', placeholder: 'answer', autocomplete: 'off' });
            row.append(input, el('span', 'pq-unit', q.unit || ''));
            ans.appendChild(row);
            input.addEventListener('input', () => { go.disabled = !input.value.trim(); });
            input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !go.disabled) go.click(); });
            setTimeout(() => input.focus(), 50);
        }
        go.addEventListener('click', () => {
            if (go.dataset.done) { next(); return; }
            let ok;
            if (q.kind === 'mc') ok = choice === q.answer;
            else {
                const v = parseFloat(input.value.replace(/[−–]/g, '-').replace(/,/g, ''));
                if (!isFinite(v)) return;
                const tol = q.tol ?? 0.02;
                ok = Math.abs(v - q.answer) <= Math.abs(q.answer) * tol + (q.abs || 0) + 1e-9;
                input.disabled = true;
            }
            st.answered++;
            schedule(q.key, q.ch, ok);
            const fb = modal.querySelector('.pr-fb');
            if (ok) {
                st.correct++;
                const gain = st.missed.has(q.key) ? 2 : 5;
                st.xp += gain;
                modal.querySelector('.pr-foot').classList.add('good');
                fb.innerHTML = `<b>Correct</b> +${gain} XP<div class="pr-why">${q.why}</div>`;
            } else {
                st.hearts--;
                st.missed.add(q.key);
                st.queue.push(q.kind === 'num' && q.key.startsWith('gen:') ? makeQuestion(q.key) : q); // comes back, with fresh numbers
                modal.querySelector('.pr-foot').classList.add('bad');
                const shown = q.kind === 'mc' ? q.options[q.answer] : `${fmt(q.answer)} ${q.unit || ''}`;
                fb.innerHTML = `<b>Answer:</b> ${shown}<div class="pr-why">${q.why}</div>`;
                if (q.kind === 'mc') ans.querySelectorAll('.pq-opt').forEach((x, k) => { if (k === q.answer) x.classList.add('right'); else if (k === choice) x.classList.add('wrong'); });
            }
            modal.querySelector('.pr-bar div').style.width = `${(100 * st.correct) / st.total}%`;
            go.textContent = 'Continue';
            go.dataset.done = '1';
            go.focus();
            typeset(fb);
        });
        typeset(modal);
    }

    function next() {
        st.i++;
        if (st.hearts <= 0) return finish(false);
        if (st.i >= st.queue.length || st.correct >= st.total) return finish(true);
        render();
    }

    function finish(complete) {
        if (complete) {
            S.sessionsToday++;
            const t = today();
            if (S.streak.last !== t) {
                S.streak.count = S.streak.last === t - 1 ? S.streak.count + 1 : 1;
                S.streak.last = t;
                S.streak.best = Math.max(S.streak.best, S.streak.count);
            }
        }
        S.xp += st.xp;
        pendingXp += st.xp;
        save();
        modal.innerHTML = `
          <div class="pr-top"><button class="pr-x" type="button" aria-label="Close">×</button></div>
          <div class="pr-body pr-end">
            <iconify-icon class="pr-big ${complete ? 'win' : 'lose'}" icon="${complete ? 'mdi:satellite-variant' : 'mdi:heart-broken'}"></iconify-icon>
            <h3>${complete ? 'Session complete' : 'Out of hearts'}</h3>
            <p>${st.correct} correct of ${st.answered} answered · +${st.xp} practice XP</p>
            ${complete ? `<p class="pr-streak"><iconify-icon icon="mdi:fire"></iconify-icon> ${S.streak.count}-day streak${S.streak.count === S.streak.best && S.streak.count > 1 ? ' — personal best' : ''}</p>` : '<p class="dim">Missed problems are scheduled for review. Read the solutions, then go again.</p>'}
            <p class="dim">${dueItems().length} item${dueItems().length === 1 ? '' : 's'} still due for review.</p>
            <div class="btn-row"><button class="fig-btn primary pr-again" type="button">Practice again</button><button class="fig-btn pr-done" type="button">Done</button></div>
          </div>`;
        modal.querySelector('.pr-x').addEventListener('click', close);
        modal.querySelector('.pr-done').addEventListener('click', close);
        modal.querySelector('.pr-again').addEventListener('click', () => startSession(focusCh));
        emit();
    }

    document.body.classList.add('no-scroll');
    if (!modal.open) modal.showModal();
    render();
}
const fmt = (v) => (Math.abs(v) >= 1000 ? v.toLocaleString('en-US', { maximumFractionDigits: 0 }) : Math.abs(v) >= 10 ? v.toFixed(1) : Math.abs(v) >= 0.1 ? v.toFixed(3) : v.toPrecision(3));

// ---------- HUD, path and locks ----------
export function initPractice(problemSets) {
    PS = problemSets;
    CHAPTERS = [...document.querySelectorAll('.chapter')].map((c) => c.id);

    // HUD: streak, practice button with due count, continue.
    const hud = document.querySelector('.hud-inner');
    const box = el('div', 'hud-practice');
    box.innerHTML = `<span class="hud-streak" title="Daily streak"><iconify-icon icon="mdi:fire"></iconify-icon><b>0</b></span>
      <button class="fig-btn primary hud-go" type="button"><iconify-icon icon="mdi:lightning-bolt"></iconify-icon> Practice<span class="hud-due"></span></button>
      <a class="fig-btn hud-next" href="#">Continue</a>`;
    hud.insertBefore(box, hud.querySelector('.hud-chapters'));
    const resetBtn = hud.querySelector('.hud-reset');
    if (resetBtn) {
        const saveBtn = resetBtn.cloneNode(false);
        saveBtn.className = 'hud-save icon-btn';
        saveBtn.title = 'Progress: saved in this browser · backup & restore';
        saveBtn.setAttribute('aria-label', 'Progress, backup and restore');
        saveBtn.innerHTML = '<iconify-icon icon="mdi:content-save-outline"></iconify-icon>';
        saveBtn.addEventListener('click', openSaveDialog);
        resetBtn.replaceWith(saveBtn);
    }
    box.querySelector('.hud-go').addEventListener('click', () => startSession());
    box.querySelector('.hud-next').addEventListener('click', (e) => { e.preventDefault(); document.getElementById(nextChapter()).scrollIntoView({ behavior: 'smooth' }); });

    // Syllabus cards: crowns, lock state, per-chapter practice.
    document.querySelectorAll('.syl[data-ch]').forEach((card) => {
        const ch = card.dataset.ch;
        card.insertAdjacentHTML('beforeend', '<span class="syl-crowns"></span>');
        if (GENERATORS.some((g) => g.ch === ch)) {
            const b = el('button', 'syl-practice', '<iconify-icon icon="mdi:lightning-bolt"></iconify-icon>');
            b.type = 'button';
            b.title = 'Practice this chapter';
            b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); if (unlocked(ch)) startSession(ch); else toast('Locked — finish the previous chapter or skip ahead.'); });
            card.appendChild(b);
        }
    });

    // Soft locks: a banner over the missions/problem set of chapters not yet reached.
    CHAPTERS.forEach((ch, i) => {
        const sec = document.getElementById(ch);
        const pset = sec.querySelector('.pset');
        if (pset) {
            const banner = el('div', 'lock-banner');
            banner.innerHTML = `<iconify-icon icon="mdi:lock-outline"></iconify-icon><div><b>Problem set locked.</b> Earn half of Chapter ${i}'s XP (or one crown in its practice) to unlock it. The lab above is always open.</div><button class="fig-btn" type="button">Skip ahead</button>`;
            banner.querySelector('button').addEventListener('click', () => { S.skipped.push(ch); save(); emit(); });
            pset.insertAdjacentElement('beforebegin', banner);
        }
        // "Practice this chapter" button at the end of each chapter with generators.
        if (GENERATORS.some((g) => g.ch === ch)) {
            const end = el('div', 'ch-practice');
            end.innerHTML = '<div><b>Lock it in.</b> <span class="dim">A short practice session with fresh numbers. Wrong answers come back until you get them; everything you solve returns for review on a spaced schedule.</span></div>';
            const b = el('button', 'fig-btn primary', '<iconify-icon icon="mdi:lightning-bolt"></iconify-icon> Practice this chapter');
            b.type = 'button';
            b.addEventListener('click', () => startSession(ch));
            end.appendChild(b);
            sec.appendChild(end);
        }
    });

    const paint = () => {
        const due = dueItems().length;
        const alive = S.streak.last != null && S.streak.last >= today() - 1;
        box.querySelector('.hud-streak b').textContent = alive ? S.streak.count : 0;
        box.querySelector('.hud-streak').classList.toggle('lit', S.streak.last === today());
        box.querySelector('.hud-streak').title = S.streak.last === today() ? 'Streak extended today' : alive ? 'Practice today to keep your streak' : 'Start a streak: finish one practice session';
        box.querySelector('.hud-due').textContent = due ? String(due) : '';
        const nx = nextChapter();
        box.querySelector('.hud-next').href = `#${nx}`;
        document.querySelectorAll('.syl[data-ch]').forEach((card) => {
            const ch = card.dataset.ch;
            const c = crowns(ch);
            card.querySelector('.syl-crowns').innerHTML = c == null ? '' : Array.from({ length: 5 }, (_, k) => `<iconify-icon class="${k < c ? 'on' : ''}" icon="mdi:crown"></iconify-icon>`).join('');
            card.classList.toggle('locked', !unlocked(ch));
            card.classList.toggle('next', ch === nx);
        });
        CHAPTERS.forEach((ch) => document.getElementById(ch).classList.toggle('is-locked', !unlocked(ch)));
    };
    listeners.add(paint);
    onProgress(paint);
    paint();
}
