// Progress storage: everything lives in this browser's localStorage under "gnss-" keys, which every
// tab of the site shares. This module adds cross-tab live sync, durable-storage requests, and
// backup/restore so progress can move between browsers or devices.
import { el } from './common.js';

const PREFIX = 'gnss-';
const META = 'gnss-meta';
const RESET = 'gnss-reset-epoch';

export function readJSON(key, fallback = {}) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
}
export function writeJSON(key, val) {
    try {
        localStorage.setItem(key, JSON.stringify(val));
        localStorage.setItem(META, JSON.stringify({ ...readJSON(META), updatedAt: Date.now() }));
        return true;
    } catch (e) { return false; }
}

// Calls fn(newValueParsed, key) when another tab changes a key with this prefix.
export function onExternalChange(prefix, fn) {
    window.addEventListener('storage', (e) => {
        if (e.storageArea !== localStorage || !e.key || !e.key.startsWith(prefix)) return;
        let v = null;
        try { v = e.newValue == null ? null : JSON.parse(e.newValue); } catch (err) { v = e.newValue; }
        fn(v, e.key);
    });
}

// A reset or restore in one tab reloads every other open tab, so stale memory can't resurrect old progress.
let loadedEpoch = null;
try { loadedEpoch = localStorage.getItem(RESET); } catch (e) { /* ignore */ }
window.addEventListener('storage', (e) => {
    if (e.key === RESET && e.newValue !== loadedEpoch) location.reload();
});
function bumpEpoch() { try { localStorage.setItem(RESET, String(Date.now())); } catch (e) { /* ignore */ } }

// Ask the browser not to evict our storage under pressure or inactivity (Chrome grants silently for
// engaged sites; Firefox may ask once; Safari decides by heuristics).
let persistAsked = false;
export async function requestPersistence() {
    if (persistAsked || !navigator.storage || !navigator.storage.persist) return null;
    persistAsked = true;
    try {
        if (await navigator.storage.persisted()) return true;
        return await navigator.storage.persist();
    } catch (e) { return null; }
}
async function persistenceStatus() {
    try { return navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : null; } catch (e) { return null; }
}

function allKeys() {
    const ks = [];
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(PREFIX)) ks.push(k); } } catch (e) { /* ignore */ }
    return ks;
}

export function exportProgress() {
    const data = {};
    allKeys().filter((k) => k !== RESET).forEach((k) => { data[k] = localStorage.getItem(k); });
    return { app: 'gnss-course', v: 1, exportedAt: new Date().toISOString(), data };
}
const toCode = (obj) => btoa(unescape(encodeURIComponent(JSON.stringify(obj))));
const fromCode = (s) => JSON.parse(decodeURIComponent(escape(atob(s.trim()))));

export function importProgress(obj) {
    if (!obj || obj.app !== 'gnss-course' || typeof obj.data !== 'object') throw new Error('Not a GNSS course backup.');
    const keys = Object.keys(obj.data).filter((k) => k.startsWith(PREFIX));
    if (!keys.length) throw new Error('The backup is empty.');
    allKeys().forEach((k) => localStorage.removeItem(k));
    keys.forEach((k) => localStorage.setItem(k, obj.data[k]));
    bumpEpoch();
    location.reload();
}

export function resetAll() {
    allKeys().forEach((k) => localStorage.removeItem(k));
    bumpEpoch();
    location.reload();
}

// ---------- Save & sync dialog ----------
let dlg;
export async function openSaveDialog() {
    if (!dlg) { dlg = el('dialog', 'practice save-dlg'); document.body.appendChild(dlg); }
    const meta = readJSON(META);
    const persisted = await persistenceStatus();
    const when = meta.updatedAt ? new Date(meta.updatedAt).toLocaleString() : 'nothing saved yet';
    const size = allKeys().reduce((s, k) => s + (localStorage.getItem(k) || '').length, 0);
    dlg.innerHTML = `
      <div class="pr-top"><button class="pr-x" type="button" aria-label="Close">×</button><b class="save-title">Your progress</b></div>
      <div class="pr-body save-body">
        <p>Progress saves automatically in <b>this browser</b> — every tab and window shares it, and open tabs update each other live. It's still here after you close the tab or restart the browser.</p>
        <div class="kv"><span>Last saved</span><b>${when}</b></div>
        <div class="kv"><span>Saved data</span><b>${(size / 1024).toFixed(1)} KB</b></div>
        <div class="kv"><span>Protected from automatic clearing</span><b class="${persisted ? 'ok' : 'c-gold'}">${persisted === true ? 'Yes' : persisted === false ? 'Not yet' : 'Unknown'}</b></div>
        ${persisted ? '' : '<p class="dim">Browsers can clear site data under storage pressure, and Safari clears it after about a week without a visit. <button type="button" class="linkish save-persist">Ask the browser to keep it</button>, and keep a backup.</p>'}
        <h4>Move to another browser or device</h4>
        <p class="dim">There are no accounts — a backup carries your XP, practice schedule, streak and code.</p>
        <div class="btn-row">
          <button class="fig-btn primary save-dl" type="button"><iconify-icon icon="mdi:download"></iconify-icon> Download backup</button>
          <label class="fig-btn save-up"><iconify-icon icon="mdi:upload"></iconify-icon> Restore from file<input type="file" accept=".json,application/json" hidden></label>
          <button class="fig-btn save-copy" type="button"><iconify-icon icon="mdi:content-copy"></iconify-icon> Copy save code</button>
        </div>
        <details class="save-paste"><summary>Paste a save code</summary>
          <textarea rows="3" placeholder="Paste a save code from another browser"></textarea>
          <button class="fig-btn save-load" type="button">Load save code</button>
        </details>
        <p class="save-msg"></p>
        <h4 class="danger">Start over</h4>
        <button class="fig-btn save-reset" type="button">Reset all progress</button>
      </div>`;
    const msg = (t, cls = '') => { const m = dlg.querySelector('.save-msg'); m.className = `save-msg ${cls}`; m.textContent = t; };
    dlg.querySelector('.pr-x').addEventListener('click', () => dlg.close());
    dlg.querySelector('.save-persist')?.addEventListener('click', async () => { persistAsked = false; const ok = await requestPersistence(); msg(ok ? 'The browser will keep your progress.' : 'The browser declined for now — keep a backup.', ok ? 'ok' : 'dim'); });
    dlg.querySelector('.save-dl').addEventListener('click', () => {
        const blob = new Blob([JSON.stringify(exportProgress(), null, 1)], { type: 'application/json' });
        const a = el('a');
        a.href = URL.createObjectURL(blob);
        a.download = `gnss-course-progress-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        msg('Backup downloaded.', 'ok');
    });
    dlg.querySelector('.save-up input').addEventListener('change', async (e) => {
        const f = e.target.files[0];
        if (!f) return;
        try {
            const obj = JSON.parse(await f.text());
            if (confirm('Replace the progress in this browser with this backup?')) importProgress(obj);
        } catch (err) { msg(err.message || 'Could not read that file.', 'bad'); }
    });
    dlg.querySelector('.save-copy').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(toCode(exportProgress())); msg('Save code copied. Paste it into this dialog in another browser.', 'ok'); }
        catch (err) { msg('Clipboard unavailable — use Download backup instead.', 'bad'); }
    });
    dlg.querySelector('.save-load').addEventListener('click', () => {
        try {
            const obj = fromCode(dlg.querySelector('.save-paste textarea').value);
            if (confirm('Replace the progress in this browser with this save code?')) importProgress(obj);
        } catch (err) { msg('That save code is not valid.', 'bad'); }
    });
    dlg.querySelector('.save-reset').addEventListener('click', () => {
        if (confirm('Erase all XP, practice history, streak and saved code in this browser? Download a backup first if you might want it back.')) resetAll();
    });
    if (!dlg.open) dlg.showModal();
}
