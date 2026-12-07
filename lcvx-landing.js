// LCVX powered-descent replay: a procedural Falcon 9-style booster flying the convex-optimization
// solution exported from github.com/Natsoulas/lcvx-pdg (see tools/export_lcvx_trajectory.py).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import GUI from 'lil-gui';
import { applyGuiTheme, onResize, makeGlowTexture } from './viz-common.js';

const container = document.getElementById('lcvx-visualization');
const HOLD = 6;            // seconds shown after touchdown before looping
const LEG_DEPLOY = [7.5, 3.0]; // legs deploy between tEnd-7.5 s and tEnd-3 s

// ---------------------------------------------------------------- utilities
function mulberry32(a) {
    return function () {
        a |= 0; a = a + 0x6D2B79F5 | 0;
        let t = Math.imul(a ^ a >>> 15, 1 | a);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}
function hash2(ix, iy) {
    let h = (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}
function vnoise(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
    return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
}
function fbm(x, y, oct = 5) {
    let s = 0, a = 0.5, f = 1, n = 0;
    for (let i = 0; i < oct; i++) { s += a * vnoise(x * f, y * f); n += a; f *= 2.03; a *= 0.5; }
    return s / n;
}
const smoothstep = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
const isCoarse = window.matchMedia('(pointer: coarse)').matches;

// Solver frame: x = altitude, (y, z) = horizontal. Three.js (Y up), cyclic so handedness is kept.
const toThree = (a, out = new THREE.Vector3()) => out.set(a[2], a[0], a[1]);

// Catmull-Rom on an array of 3-vectors sampled every dt
function catmull(arr, t, out) {
    const n = arr.length;
    const k = clamp(Math.floor(t), 0, n - 2);
    const f = clamp(t - k, 0, 1);
    const p0 = arr[Math.max(k - 1, 0)], p1 = arr[k], p2 = arr[k + 1], p3 = arr[Math.min(k + 2, n - 1)];
    const f2 = f * f, f3 = f2 * f;
    for (let i = 0; i < 3; i++) {
        out[i] = 0.5 * ((2 * p1[i]) + (-p0[i] + p2[i]) * f + (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * f2 + (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * f3);
    }
    return out;
}

// ---------------------------------------------------------------- terrain
const craters = (() => {
    const rng = mulberry32(7);
    const list = [];
    for (let i = 0; i < 14; i++) {
        const d = 700 + rng() * 5200, a = rng() * Math.PI * 2;
        list.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, r: 60 + Math.pow(rng(), 2) * 420 });
    }
    return list;
})();
function terrainHeight(x, z) {
    const d = Math.hypot(x, z);
    let h = (fbm(x / 1100 + 3.1, z / 1100 - 1.7, 5) - 0.5) * 110;
    h += (fbm(x / 160 + 11, z / 160 - 7, 4) - 0.5) * 12;
    for (const c of craters) {
        const q = Math.hypot(x - c.x, z - c.z) / c.r;
        if (q < 1.6) {
            const depth = c.r * 0.16;
            h += q < 1 ? -depth * (1 - q * q) + depth * 0.18 : depth * 0.18 * Math.max(0, 1 - (q - 1) / 0.6) ** 2;
        }
    }
    const far = smoothstep(2600, 9000, d);
    h += far * Math.pow(fbm(x / 2200 + 5, z / 2200 + 9, 5), 2.2) * 1500;
    return -0.25 + h * smoothstep(70, 650, d);
}

function makeSkyTexture(sunDir) {
    const W = 1024, H = 512;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(W, H);
    const zen = new THREE.Color('#6f4a36'), mid = new THREE.Color('#b9845b'), hor = new THREE.Color('#e3b48a'), gnd = new THREE.Color('#8a5a3c');
    const halo = new THREE.Color('#d6e2f0');
    const col = new THREE.Color(), dir = new THREE.Vector3();
    for (let j = 0; j < H; j++) {
        const lat = Math.PI / 2 - (j + 0.5) / H * Math.PI;
        for (let i = 0; i < W; i++) {
            const phi = ((i + 0.5) / W - 0.5) * Math.PI * 2;
            dir.set(Math.cos(lat) * Math.cos(phi), Math.sin(lat), Math.cos(lat) * Math.sin(phi));
            const e = dir.y;
            if (e >= 0) {
                const t = Math.pow(e, 0.45);
                col.copy(hor).lerp(mid, smoothstep(0, 0.45, t)).lerp(zen, smoothstep(0.35, 1, t));
            } else {
                col.copy(hor).lerp(gnd, smoothstep(0, 0.25, -e));
            }
            const cs = dir.dot(sunDir);
            const g = Math.pow(Math.max(cs, 0), 24) * 0.55 + Math.pow(Math.max(cs, 0), 4) * 0.08;
            col.lerp(halo, Math.min(g, 0.85));
            if (cs > 0.99965) col.setRGB(1.6, 1.55, 1.45);
            const k = (j * W + i) * 4;
            col.convertLinearToSRGB(); // THREE.Color works in linear; the canvas is sRGB
            img.data[k] = Math.min(255, col.r * 255);
            img.data[k + 1] = Math.min(255, col.g * 255);
            img.data[k + 2] = Math.min(255, col.b * 255);
            img.data[k + 3] = 255;
        }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

// Periodic value noise so the ground detail texture tiles without seams
function tileNoise(x, y, P) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const w = (v) => ((v % P) + P) % P;
    const a = hash2(w(ix), w(iy)), b = hash2(w(ix + 1), w(iy)), c = hash2(w(ix), w(iy + 1)), d = hash2(w(ix + 1), w(iy + 1));
    return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
}
function makeNoiseTexture(size, seed, lo, hi, base) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    const rng = mulberry32(seed);
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
        let n = 0, amp = 0.5, tot = 0, P = base;
        for (let o = 0; o < 6; o++) {
            n += amp * tileNoise(i / size * P, j / size * P, P);
            tot += amp; amp *= 0.55; P *= 2;
        }
        const g = lo + (hi - lo) * clamp(n / tot * 1.25 - 0.12 + (rng() - 0.5) * 0.1, 0, 1);
        const k = (j * size + i) * 4;
        img.data[k] = img.data[k + 1] = img.data[k + 2] = g * 255;
        img.data[k + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

function buildTerrain(maxAniso) {
    const size = 26000, seg = isCoarse ? 300 : 420;
    const g = new THREE.PlaneGeometry(size, size, seg, seg);
    g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setY(i, terrainHeight(pos.getX(i), pos.getZ(i)));
    g.computeVertexNormals();
    const nrm = g.attributes.normal;
    const colors = new Float32Array(pos.count * 3);
    const dark = new THREE.Color('#5e3221'), base = new THREE.Color('#9c5434'), dust = new THREE.Color('#c48a5f'), c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), z = pos.getZ(i);
        const n = fbm(x / 300 + 2, z / 300 - 4, 4);
        const slope = 1 - nrm.getY(i);
        c.copy(base).lerp(dust, smoothstep(0.45, 0.75, n)).lerp(dark, clamp(slope * 4 + smoothstep(0.5, 0.2, n) * 0.4, 0, 1));
        colors.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const map = makeNoiseTexture(512, 3, 0.6, 1.0, 4);
    map.repeat.set(size / 40, size / 40);
    map.anisotropy = maxAniso;
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map, roughness: 0.96, metalness: 0 });
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    return mesh;
}

function buildRocks() {
    const rng = mulberry32(21);
    const g = new THREE.IcosahedronGeometry(1, 1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
        const v = new THREE.Vector3().fromBufferAttribute(p, i);
        const k = 0.75 + 0.5 * hash2(Math.round(v.x * 97), Math.round(v.y * 131 + v.z * 53));
        p.setXYZ(i, v.x * k, v.y * k * 0.7, v.z * k);
    }
    g.computeVertexNormals();
    const count = isCoarse ? 1400 : 2600;
    const mat = new THREE.MeshStandardMaterial({ color: '#6d3c26', roughness: 0.9, flatShading: true });
    const mesh = new THREE.InstancedMesh(g, mat, count);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), t = new THREE.Vector3(), e = new THREE.Euler();
    const tint = new THREE.Color();
    for (let i = 0; i < count; i++) {
        const d = 55 + Math.pow(rng(), 1.7) * 1900, a = rng() * Math.PI * 2;
        const x = Math.cos(a) * d, z = Math.sin(a) * d;
        const sc = 0.15 + Math.pow(rng(), 4) * (d < 120 ? 0.8 : 3.2);
        s.set(sc * (0.8 + rng() * 0.6), sc * (0.6 + rng() * 0.5), sc * (0.8 + rng() * 0.6));
        t.set(x, terrainHeight(x, z) + sc * 0.15, z);
        q.setFromEuler(e.set(rng() * 0.5, rng() * 6.28, rng() * 0.5));
        mesh.setMatrixAt(i, m.compose(t, q, s));
        mesh.setColorAt(i, tint.setHSL(0.045 + rng() * 0.02, 0.45, 0.17 + rng() * 0.12));
    }
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
}

function buildPad(maxAniso) {
    const S = 1024, c = document.createElement('canvas');
    c.width = c.height = S;
    const ctx = c.getContext('2d');
    const rng = mulberry32(5);
    ctx.fillStyle = '#8f8a84';
    ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 9000; i++) {
        const v = 110 + rng() * 60;
        ctx.fillStyle = `rgba(${v},${v - 4},${v - 9},${0.15 + rng() * 0.25})`;
        ctx.fillRect(rng() * S, rng() * S, 1 + rng() * 3, 1 + rng() * 3);
    }
    // expansion joints
    ctx.strokeStyle = 'rgba(60,56,52,0.35)'; ctx.lineWidth = 2;
    for (let k = 1; k < 8; k++) {
        ctx.beginPath(); ctx.moveTo(k * S / 8, 0); ctx.lineTo(k * S / 8, S); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, k * S / 8); ctx.lineTo(S, k * S / 8); ctx.stroke();
    }
    const cx = S / 2, r = S / 2;
    // scorch
    const sg = ctx.createRadialGradient(cx, cx, 0, cx, cx, r * 0.55);
    sg.addColorStop(0, 'rgba(25,20,18,0.85)'); sg.addColorStop(0.45, 'rgba(40,32,28,0.45)'); sg.addColorStop(1, 'rgba(40,32,28,0)');
    ctx.fillStyle = sg; ctx.fillRect(0, 0, S, S);
    // markings
    ctx.strokeStyle = 'rgba(236,232,224,0.92)';
    ctx.lineWidth = S * 0.022;
    ctx.beginPath(); ctx.arc(cx, cx, r * 0.78, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = S * 0.012;
    ctx.beginPath(); ctx.arc(cx, cx, r * 0.3, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = S * 0.018;
    for (const [a, b] of [[0, 1], [1, 0]]) {
        ctx.beginPath();
        ctx.moveTo(cx - a * r * 0.62, cx - b * r * 0.62); ctx.lineTo(cx - a * r * 0.38, cx - b * r * 0.38);
        ctx.moveTo(cx + a * r * 0.38, cx + b * r * 0.38); ctx.lineTo(cx + a * r * 0.62, cx + b * r * 0.62);
        ctx.stroke();
    }
    ctx.fillStyle = 'rgba(255,200,60,0.9)';
    ctx.beginPath(); ctx.arc(cx, cx, S * 0.012, 0, Math.PI * 2); ctx.fill();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    const group = new THREE.Group();
    const top = new THREE.Mesh(new THREE.CircleGeometry(42, 96).rotateX(-Math.PI / 2),
        new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }));
    top.position.y = 0.0;
    top.receiveShadow = true;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(42, 43.5, 0.8, 96, 1, true),
        new THREE.MeshStandardMaterial({ color: '#77716b', roughness: 0.9 }));
    rim.position.y = -0.4;
    rim.receiveShadow = true;
    group.add(top, rim);
    return group;
}

// ---------------------------------------------------------------- booster
function makeBodyTexture() {
    const W = 512, H = 2048;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    const rng = mulberry32(42);
    ctx.fillStyle = '#efeeea';
    ctx.fillRect(0, 0, W, H);
    // subtle panel tone variation
    for (let i = 0; i < 10; i++) {
        ctx.fillStyle = `rgba(${200 + rng() * 40},${200 + rng() * 40},${200 + rng() * 40},0.06)`;
        ctx.fillRect(0, i * H / 10, W, H / 10);
    }
    // barrel weld lines
    ctx.fillStyle = 'rgba(110,110,110,0.22)';
    for (let i = 1; i < 11; i++) ctx.fillRect(0, i * H / 11, W, 2);
    // sooting from the landing / entry burns: heavier on the windward side, streaming up from the base
    for (let i = 0; i < 700; i++) {
        const x = rng() * W;
        const side = Math.pow(0.5 + 0.5 * Math.cos((x / W) * Math.PI * 2 - 1.1), 2);
        const len = H * (0.03 + Math.pow(rng(), 3) * 0.5 * side);
        const w = 2 + rng() * 10;
        const a = (0.03 + 0.22 * side) * rng();
        const g = ctx.createLinearGradient(0, H, 0, H - len);
        g.addColorStop(0, `rgba(38,30,24,${a})`);
        g.addColorStop(1, 'rgba(38,30,24,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x, H - len, w, len);
    }
    for (let i = 0; i < 350; i++) {
        const x = rng() * W, len = H * (0.02 + Math.pow(rng(), 2) * 0.18), a = 0.03 + rng() * 0.12;
        const g = ctx.createLinearGradient(0, 0, 0, len);
        g.addColorStop(0, `rgba(45,38,32,${a})`);
        g.addColorStop(1, 'rgba(45,38,32,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x, 0, 1 + rng() * 4, len);
    }
    let g = ctx.createLinearGradient(0, H, 0, H * 0.8);
    g.addColorStop(0, 'rgba(30,24,20,0.85)'); g.addColorStop(1, 'rgba(30,24,20,0)');
    ctx.fillStyle = g; ctx.fillRect(0, H * 0.8, W, H * 0.2);
    g = ctx.createLinearGradient(0, 0, 0, H * 0.06);
    g.addColorStop(0, 'rgba(40,34,30,0.35)'); g.addColorStop(1, 'rgba(40,34,30,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H * 0.06);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    return tex;
}

function nozzleGeometry(rt, re, len) {
    const pts = [];
    // combustion chamber + throat + bell, top (y=0) to exit (y=-len-0.55)
    pts.push(new THREE.Vector2(0.2, 0.55));
    pts.push(new THREE.Vector2(0.3, 0.5));
    pts.push(new THREE.Vector2(0.3, 0.25));
    pts.push(new THREE.Vector2(rt, 0.0));
    for (let i = 1; i <= 24; i++) {
        const s = i / 24;
        pts.push(new THREE.Vector2(rt + (re - rt) * (1 - Math.pow(1 - s, 2.1)), -s * len));
    }
    const g = new THREE.LatheGeometry(pts, 40);
    g.translate(0, -0.55, 0);
    return g;
}

function gridFinGeometry() {
    const span = 1.5, chord = 1.25, depth = 0.24, bar = 0.028;
    const parts = [];
    const box = (w, h, d, x, y, z, ry = 0) => {
        const g = new THREE.BoxGeometry(w, h, d);
        if (ry) g.rotateY(ry);
        g.translate(x, y, z);
        parts.push(g);
    };
    box(span, depth, 0.07, span / 2, 0, -chord / 2);
    box(span, depth, 0.07, span / 2, 0, chord / 2);
    box(0.07, depth, chord + 0.07, span, 0, 0);
    box(0.12, depth, chord + 0.07, 0, 0, 0);
    // diagonal lattice, clipped to the frame
    const sp = 0.15;
    for (const sgn of [1, -1]) {
        const d = new THREE.Vector2(1, sgn).normalize(), n = new THREE.Vector2(-sgn, 1).normalize();
        const corners = [[0, -chord / 2], [span, -chord / 2], [0, chord / 2], [span, chord / 2]].map(([x, z]) => n.x * x + n.y * z);
        const cmin = Math.min(...corners), cmax = Math.max(...corners);
        for (let cc = cmin + sp / 2; cc < cmax; cc += sp) {
            const p0 = new THREE.Vector2(n.x * cc, n.y * cc);
            let t0 = -1e9, t1 = 1e9;
            for (const [pi, di, lo, hi] of [[p0.x, d.x, 0, span], [p0.y, d.y, -chord / 2, chord / 2]]) {
                const a = (lo - pi) / di, b = (hi - pi) / di;
                t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
            }
            if (t1 - t0 < 0.05) continue;
            const tm = (t0 + t1) / 2;
            box(t1 - t0, depth * 0.96, bar, p0.x + d.x * tm, 0, p0.y + d.y * tm, Math.atan2(-d.y, d.x));
        }
    }
    return mergeGeometries(parts);
}

function legGeometry(L) {
    const s = new THREE.Shape();
    const w0 = 0.62, w1 = 0.38;
    s.moveTo(-w0, 0); s.lineTo(w0, 0); s.lineTo(w1, L - 0.4); s.quadraticCurveTo(w1, L, 0, L); s.quadraticCurveTo(-w1, L, -w1, L - 0.4); s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.3, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 2, curveSegments: 6 });
    g.rotateY(Math.PI / 2); // extrude → +X (radially outward)
    return g;
}

function buildBooster(maxAniso) {
    const R = 1.83;
    const rocket = new THREE.Group();
    const body = new THREE.Group();
    rocket.add(body);

    const white = new THREE.MeshPhysicalMaterial({ map: makeBodyTexture(), roughness: 0.55, metalness: 0.0, clearcoat: 0.1, clearcoatRoughness: 0.6 });
    white.map.anisotropy = maxAniso;
    const black = new THREE.MeshPhysicalMaterial({ color: '#141414', roughness: 0.42, metalness: 0.1, clearcoat: 0.5, clearcoatRoughness: 0.35 });
    const aft = new THREE.MeshStandardMaterial({ color: '#2b2826', roughness: 0.75, metalness: 0.35 });
    const titanium = new THREE.MeshStandardMaterial({ color: '#6b6762', roughness: 0.42, metalness: 0.85 });
    const steel = new THREE.MeshStandardMaterial({ color: '#9a9ca0', roughness: 0.3, metalness: 0.9 });
    const nozzleMat = new THREE.MeshPhysicalMaterial({ color: '#3a3029', roughness: 0.38, metalness: 0.85, side: THREE.DoubleSide });
    const hotNozzle = nozzleMat.clone();
    hotNozzle.emissive = new THREE.Color('#ff5a1a');
    hotNozzle.emissiveIntensity = 0;

    const add = (geo, mat, y = 0, parent = body) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.y = y;
        m.castShadow = m.receiveShadow = true;
        parent.add(m);
        return m;
    };
    // stage sections (heights in metres; feet at y = 0 when legs are deployed)
    const yOcta = 3.5, yTank = 4.7, yInter = 41.2, yTop = 47.6;
    add(new THREE.CylinderGeometry(R, R, yTank - yOcta, 64), aft, (yOcta + yTank) / 2);
    add(new THREE.CylinderGeometry(R, R, yInter - yTank, 96, 1, true), white, (yTank + yInter) / 2);
    add(new THREE.CylinderGeometry(R + 0.01, R + 0.01, yTop - yInter, 96, 1, true), black, (yInter + yTop) / 2);
    add(new THREE.TorusGeometry(R - 0.03, 0.07, 8, 96).rotateX(Math.PI / 2), black, yTop);
    add(new THREE.CircleGeometry(R - 0.05, 64).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#1d1d1f', roughness: 0.8 }), yTop - 0.6);
    add(new THREE.CylinderGeometry(0.5, 0.5, 0.25, 32), steel, yTop - 0.45);
    // octaweb heat shield
    add(new THREE.CylinderGeometry(R, R * 0.98, 0.22, 64), new THREE.MeshStandardMaterial({ color: '#1f1c1a', roughness: 0.9 }), yOcta);
    // raceway along the tank
    const raceway = add(new THREE.BoxGeometry(0.28, yInter - yTank - 0.4, 0.42), new THREE.MeshStandardMaterial({ color: '#d9d8d4', roughness: 0.6 }), (yTank + yInter) / 2);
    raceway.position.set(Math.cos(0.38) * (R + 0.08), raceway.position.y, Math.sin(0.38) * (R + 0.08));
    raceway.rotation.y = -0.38;
    // cold-gas thruster pods
    for (const a of [Math.PI / 2, -Math.PI / 2]) {
        const pod = add(new THREE.BoxGeometry(0.4, 0.9, 0.6), black, yTop - 1.0);
        pod.position.x = Math.cos(a) * (R + 0.12); pod.position.z = Math.sin(a) * (R + 0.12);
        pod.rotation.y = -a;
    }
    // grid fins (deployed)
    const finGeo = gridFinGeometry();
    for (let k = 0; k < 4; k++) {
        const a = Math.PI / 4 + k * Math.PI / 2;
        const holder = new THREE.Group();
        holder.position.set(0, yTop - 2.1, 0);
        holder.rotation.y = -a;
        const fin = add(finGeo, titanium, 0, holder);
        fin.position.x = R + 0.08;
        const hinge = add(new THREE.BoxGeometry(0.3, 0.5, 0.5), titanium, 0, holder);
        hinge.position.x = R + 0.05;
        body.add(holder);
    }
    // nine Merlin-style engines: centre + ring of eight
    const nozGeo = nozzleGeometry(0.17, 0.44, 1.15);
    const engines = [];
    for (let k = 0; k < 9; k++) {
        const centre = k === 8;
        const a = k * Math.PI / 4;
        const m = add(nozGeo, centre ? hotNozzle : nozzleMat, yOcta - 0.1);
        if (!centre) { m.position.x = Math.cos(a) * 1.22; m.position.z = Math.sin(a) * 1.22; }
        engines.push(m);
    }
    const nozzleExitY = yOcta - 0.1 - 0.55 - 1.15;

    // landing legs: hinged at the base, stowed along the tank, rotate outward + down
    const legLen = 9.6, hingeY = 4.15;
    const legMat = black;
    const legGeo = legGeometry(legLen);
    const footGeo = new THREE.CylinderGeometry(0.62, 0.7, 0.22, 24);
    const strutGeo = new THREE.CylinderGeometry(0.09, 0.14, 1, 12).translate(0, 0.5, 0);
    const legs = [];
    for (let k = 0; k < 4; k++) {
        const a = k * Math.PI / 2;
        const root = new THREE.Group();
        root.position.set(Math.cos(a) * (R + 0.02), hingeY, Math.sin(a) * (R + 0.02));
        root.rotation.y = -a; // local +X = radially outward
        const pivot = new THREE.Group();
        root.add(pivot);
        const leg = add(legGeo, legMat, 0, pivot);
        leg.position.x = 0.02;
        const foot = add(footGeo, steel, legLen, pivot);
        foot.position.x = 0.2;
        const strut = add(strutGeo, steel, 0, body);
        body.add(root);
        legs.push({ a, pivot, foot, strut });
    }
    const deployedPhi = Math.PI - Math.acos((hingeY - 0.12) / legLen);

    function setLegs(f) {
        const phi = deployedPhi * (f * f * (3 - 2 * f));
        const tmp = new THREE.Vector3(), anchor = new THREE.Vector3();
        for (const L of legs) {
            L.pivot.rotation.z = -phi;
            L.foot.rotation.z = deployedPhi; // flat on the ground once deployed
            L.foot.visible = f > 0.02;
            const d = new THREE.Vector3(Math.cos(L.a), 0, Math.sin(L.a));
            const s = legLen * 0.72;
            tmp.copy(d).multiplyScalar(R + 0.2 + s * Math.sin(phi)).setY(hingeY + s * Math.cos(phi));
            anchor.copy(d).multiplyScalar(R - 0.05).setY(hingeY + 2.4);
            const v = tmp.clone().sub(anchor);
            L.strut.position.copy(anchor);
            L.strut.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.clone().normalize());
            L.strut.scale.set(1, Math.max(v.length(), 0.01), 1);
            L.strut.visible = f > 0.03;
        }
    }
    setLegs(0);
    return { rocket, setLegs, hotNozzle, nozzleExitY, height: yTop };
}

// ---------------------------------------------------------------- plume & dust
const plumeVert = /* glsl */`
varying float vAlong; varying float vAng; varying vec3 vN; varying vec3 vV;
void main() {
    vAlong = -position.y;
    vAng = atan(position.z, position.x);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vV = -mv.xyz;
    vN = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mv;
}`;
const plumeFrag = /* glsl */`
uniform float uTime; uniform float uIntensity; uniform float uDiamonds; uniform float uSoft;
uniform vec3 uCore; uniform vec3 uMid; uniform vec3 uTail;
varying float vAlong; varying float vAng; varying vec3 vN; varying vec3 vV;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
    float facing = abs(dot(normalize(vN), normalize(vV)));
    float body = pow(facing, uSoft);
    float a = clamp(vAlong, 0.0, 1.0);
    float n = noise(vec2(vAng * 3.0, a * 9.0 - uTime * 13.0)) * 0.6 + noise(vec2(vAng * 8.0 + 3.0, a * 23.0 - uTime * 27.0)) * 0.4;
    float fade = pow(1.0 - a, 1.7) * smoothstep(0.0, 0.05, a + 0.015);
    float diamonds = 1.0 + uDiamonds * pow(0.5 + 0.5 * cos(a * 42.0 - 0.6), 8.0) * (1.0 - a);
    float I = body * fade * (0.6 + 0.8 * n) * diamonds * uIntensity;
    vec3 col = mix(uCore, uMid, smoothstep(0.0, 0.3, a));
    col = mix(col, uTail, smoothstep(0.25, 0.85, a));
    gl_FragColor = vec4(col * I, 1.0);
}`;
function makePlumeLayer(rTop, rBot, opts) {
    const g = new THREE.CylinderGeometry(rTop, rBot, 1, 48, 32, true).translate(0, -0.5, 0);
    const m = new THREE.ShaderMaterial({
        vertexShader: plumeVert, fragmentShader: plumeFrag,
        uniforms: {
            uTime: { value: 0 }, uIntensity: { value: 1 }, uDiamonds: { value: opts.diamonds ?? 0 }, uSoft: { value: opts.soft ?? 1.6 },
            uCore: { value: new THREE.Color(opts.core) }, uMid: { value: new THREE.Color(opts.mid) }, uTail: { value: new THREE.Color(opts.tail) },
        },
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    return mesh;
}

const dustVert = /* glsl */`
attribute float aSize; attribute float aAlpha;
uniform float uScale;
varying float vAlpha;
void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = min(aSize * uScale / max(-mv.z, 0.1), 900.0);
    vAlpha = aAlpha;
    gl_Position = projectionMatrix * mv;
}`;
const dustFrag = /* glsl */`
uniform sampler2D uMap; uniform vec3 uColor; uniform vec3 uGlow; uniform float uGlowAmt;
varying float vAlpha;
void main() {
    vec4 t = texture2D(uMap, gl_PointCoord);
    gl_FragColor = vec4(uColor + uGlow * uGlowAmt, t.a * vAlpha);
}`;
class Dust {
    constructor(max, map) {
        this.max = max;
        this.pos = new Float32Array(max * 3);
        this.vel = new Float32Array(max * 3);
        this.life = new Float32Array(max);
        this.age = new Float32Array(max).fill(1e9);
        this.size0 = new Float32Array(max);
        this.size = new Float32Array(max);
        this.alpha = new Float32Array(max);
        this.next = 0;
        this.carry = 0;
        this.rng = mulberry32(99);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
        g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
        g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
        this.mat = new THREE.ShaderMaterial({
            vertexShader: dustVert, fragmentShader: dustFrag, transparent: true, depthWrite: false,
            uniforms: { uScale: { value: 500 }, uMap: { value: map }, uColor: { value: new THREE.Color('#a87452') }, uGlow: { value: new THREE.Color('#ff8a3a') }, uGlowAmt: { value: 0 } },
        });
        this.points = new THREE.Points(g, this.mat);
        this.points.frustumCulled = false;
        this.points.renderOrder = 4;
    }
    reset() { this.age.fill(1e9); this.alpha.fill(0); this.carry = 0; }
    emit(n, cx, cz, strength) {
        const r = this.rng;
        for (let k = 0; k < n; k++) {
            const i = this.next; this.next = (this.next + 1) % this.max;
            const a = r() * Math.PI * 2, rad = r() * 4;
            this.pos[i * 3] = cx + Math.cos(a) * rad; this.pos[i * 3 + 1] = 0.3 + r() * 0.8; this.pos[i * 3 + 2] = cz + Math.sin(a) * rad;
            const sp = (14 + r() * 32) * strength;
            this.vel[i * 3] = Math.cos(a) * sp; this.vel[i * 3 + 1] = (0.6 + r() * 4.5) * strength; this.vel[i * 3 + 2] = Math.sin(a) * sp;
            this.age[i] = 0; this.life[i] = 2.5 + r() * 3.5; this.size0[i] = 1.5 + r() * 2.5;
        }
    }
    update(dt) {
        const drag = Math.exp(-1.15 * dt);
        for (let i = 0; i < this.max; i++) {
            if (this.age[i] > this.life[i]) { this.alpha[i] = 0; continue; }
            this.age[i] += dt;
            const f = this.age[i] / this.life[i];
            for (let j = 0; j < 3; j++) this.vel[i * 3 + j] *= drag;
            this.vel[i * 3 + 1] -= 0.25 * dt;
            this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] = Math.max(0.2, this.pos[i * 3 + 1] + this.vel[i * 3 + 1] * dt); this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
            this.size[i] = this.size0[i] * (1 + f * 5.5);
            this.alpha[i] = Math.max(0, Math.sin(Math.min(f * 6, 1) * Math.PI / 2) * (1 - f)) * 0.42;
        }
        const g = this.points.geometry;
        g.attributes.position.needsUpdate = g.attributes.aSize.needsUpdate = g.attributes.aAlpha.needsUpdate = true;
    }
}

// ---------------------------------------------------------------- main
async function main() {
    const data = await (await fetch('data/lcvx-trajectory.json')).json();
    container.querySelector('.viz-loading')?.remove();

    const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, isCoarse ? 1.5 : 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.prepend(renderer.domElement);
    const maxAniso = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);

    const scene = new THREE.Scene();
    const sunDir = new THREE.Vector3(0.62, 0.36, -0.7).normalize();
    const sky = makeSkyTexture(sunDir);
    scene.background = sky;
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromEquirectangular(sky).texture;
    scene.environmentIntensity = 0.55;
    scene.fog = new THREE.FogExp2('#d2a27c', 0.00009);

    const camera = new THREE.PerspectiveCamera(40, 1, 1, 40000);

    const sun = new THREE.DirectionalLight('#fff1dd', 3.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(isCoarse ? 1024 : 2048, isCoarse ? 1024 : 2048);
    Object.assign(sun.shadow.camera, { left: -38, right: 38, top: 38, bottom: -38, near: 1, far: 9000 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    scene.add(sun, sun.target);
    scene.add(new THREE.HemisphereLight('#e8c4a0', '#5a3422', 0.6));

    scene.add(buildTerrain(maxAniso));
    scene.add(buildRocks());
    scene.add(buildPad(maxAniso));

    const booster = buildBooster(maxAniso);
    scene.add(booster.rocket);

    // plume (child of rocket so it follows thrust direction)
    const plume = new THREE.Group();
    plume.position.y = booster.nozzleExitY;
    const plumeOuter = makePlumeLayer(0.42, 3.4, { core: '#ffe2b0', mid: '#ff9a3c', tail: '#c2401a', soft: 1.4 });
    const plumeInner = makePlumeLayer(0.36, 0.9, { core: '#fffaf0', mid: '#ffd68a', tail: '#ff8a3a', soft: 2.2, diamonds: 1.4 });
    plume.add(plumeOuter, plumeInner);
    booster.rocket.add(plume);
    const glowTex = makeGlowTexture(THREE);
    const nozzleGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: '#ffc47a', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    nozzleGlow.position.y = booster.nozzleExitY - 0.5;
    booster.rocket.add(nozzleGlow);
    const engineLight = new THREE.PointLight('#ff9a4a', 0, 160, 2);
    engineLight.position.y = booster.nozzleExitY - 4;
    booster.rocket.add(engineLight);
    const groundGlow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ map: glowTex, color: '#ff8a3a', blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
    groundGlow.position.y = 0.08;
    groundGlow.renderOrder = 3;
    scene.add(groundGlow);
    const dust = new Dust(isCoarse ? 900 : 1800, glowTex);
    scene.add(dust.points);

    // guidance overlays
    const resolution = new THREE.Vector2(1, 1);
    const pathMat = new LineMaterial({ linewidth: 2.5, vertexColors: true, transparent: true, opacity: 0.9, resolution, depthWrite: false });
    const path = new Line2(new LineGeometry(), pathMat);
    scene.add(path);
    const cone = new THREE.Group();
    {
        const H = 2700, tg = Math.tan(THREE.MathUtils.degToRad(data.glideslope_deg));
        const pts = [];
        for (let k = 0; k < 24; k++) {
            const a = k / 24 * Math.PI * 2;
            pts.push(0, 0.5, 0, Math.cos(a) * H / tg, H, Math.sin(a) * H / tg);
        }
        for (const h of [250, 500, 1000, 1500, 2000, 2500]) {
            for (let k = 0; k < 96; k++) {
                const a0 = k / 96 * Math.PI * 2, a1 = (k + 1) / 96 * Math.PI * 2, r = h / tg;
                pts.push(Math.cos(a0) * r, h, Math.sin(a0) * r, Math.cos(a1) * r, h, Math.sin(a1) * r);
            }
        }
        const lg = new THREE.BufferGeometry();
        lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
        cone.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: '#9cc4ff', transparent: true, opacity: 0.22, depthWrite: false, fog: false })));
        const surf = new THREE.Mesh(new THREE.ConeGeometry(H / tg, H, 96, 1, true).rotateX(Math.PI).translate(0, H / 2, 0),
            new THREE.MeshBasicMaterial({ color: '#7cb4ff', transparent: true, opacity: 0.035, side: THREE.DoubleSide, depthWrite: false, fog: false }));
        cone.add(surf);
    }
    scene.add(cone);
    const thrustArrow = new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), new THREE.Vector3(), 30, 0xffcf4a, 5, 2.4);
    thrustArrow.line.material.depthTest = false; thrustArrow.cone.material.depthTest = false;
    thrustArrow.renderOrder = 10;
    scene.add(thrustArrow);

    // post-processing
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    const composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.55, 0.45, 0.92);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 20;
    controls.maxDistance = 9000;
    controls.maxPolarAngle = Math.PI * 0.495;

    // ------------------------------------------------------------ state
    const state = {
        solution: 'min_fuel', time: 0, speed: 1, playing: true, loop: true, camera: 'Cinematic',
        path: true, cone: true, arrow: false, hud: true, bloom: true,
    };
    let sol, tEnd, rArr, uArr;
    const tmpA = [0, 0, 0], tmpB = [0, 0, 0];
    const rocketPos = new THREE.Vector3(), thrustDir = new THREE.Vector3(0, 1, 0), vel = new THREE.Vector3();
    let throttle = 0, thrustN = 0, mass = data.m0;

    function loadSolution(key) {
        sol = data.solutions[key];
        tEnd = (sol.r.length - 1) * data.dt;
        rArr = sol.r; uArr = sol.u;
        const pos = [], col = [];
        const cLo = new THREE.Color('#4c8dff'), cHi = new THREE.Color('#ff8a3a'), c = new THREE.Color(), p = new THREE.Vector3();
        for (let t = 0; t <= tEnd + 1e-6; t += 0.25) {
            catmull(rArr, t / data.dt, tmpA);
            toThree(tmpA, p);
            pos.push(p.x, p.y + 20, p.z);
            const k = Math.min(Math.round(t / data.dt), sol.thrust.length - 1);
            c.copy(cLo).lerp(cHi, clamp((sol.thrust[k] - data.rho1) / (data.Tmax - data.rho1), 0, 1));
            col.push(c.r, c.g, c.b);
        }
        path.geometry.dispose();
        path.geometry = new LineGeometry();
        path.geometry.setPositions(pos);
        path.geometry.setColors(col);
        path.computeLineDistances();
        hudSol.textContent = key === 'min_fuel' ? 'Min fuel' : 'Min error';
    }

    function sample(t) {
        const tc = clamp(t, 0, tEnd);
        const s = tc / data.dt;
        catmull(rArr, s, tmpA); toThree(tmpA, rocketPos);
        catmull(uArr, s, tmpB); toThree(tmpB, thrustDir);
        const accel = thrustDir.length();
        thrustDir.normalize();
        const e = 0.05;
        catmull(rArr, Math.min(s + e, rArr.length - 1), tmpA);
        const p2 = toThree(tmpA, new THREE.Vector3());
        catmull(rArr, Math.max(s - e, 0), tmpA);
        const p1 = toThree(tmpA, new THREE.Vector3());
        vel.subVectors(p2, p1).divideScalar(Math.max((Math.min(s + e, rArr.length - 1) - Math.max(s - e, 0)) * data.dt, 1e-6));
        if (tc >= tEnd) vel.set(0, 0, 0);
        const k = clamp(Math.floor(s), 0, sol.m.length - 2), f = s - k;
        mass = sol.m[k] + (sol.m[k + 1] - sol.m[k]) * f;
        const cutoff = t >= tEnd ? Math.max(0, 1 - (t - tEnd) / 0.35) : 1;
        thrustN = accel * mass * cutoff;
        throttle = thrustN / data.Tmax;
        if (t >= tEnd) rocketPos.y = 0; // settle on the pad
    }

    // ------------------------------------------------------------ HUD
    const hud = document.getElementById('lcvx-hud');
    const hudSol = document.getElementById('hud-sol');
    const H = Object.fromEntries(['clock', 'alt', 'speed', 'range', 'thrust', 'bar', 'tilt', 'prop', 'event'].map(k => [k, document.getElementById('hud-' + k)]));
    let lastHud = -1;
    function updateHud(t, force = false) {
        if (!state.hud) return;
        const now = performance.now();
        if (!force && now - lastHud < 80) return;
        lastHud = now;
        const tc = Math.min(t, tEnd + HOLD);
        const mm = Math.floor(tc / 60), ss = (tc % 60).toFixed(1).padStart(4, '0');
        H.clock.textContent = `T+ ${String(mm).padStart(2, '0')}:${ss}`;
        H.alt.textContent = `${Math.max(rocketPos.y, 0).toFixed(rocketPos.y < 100 ? 1 : 0)} m`;
        H.speed.textContent = `${vel.length().toFixed(1)} m/s`;
        H.range.textContent = `${Math.hypot(rocketPos.x, rocketPos.z).toFixed(rocketPos.y < 100 ? 1 : 0)} m`;
        H.thrust.textContent = `${(thrustN / 1000).toFixed(1)} kN · ${(throttle * 100).toFixed(0)}%`;
        H.bar.style.width = `${clamp(throttle, 0, 1) * 100}%`;
        H.tilt.textContent = `${THREE.MathUtils.radToDeg(Math.acos(clamp(thrustDir.y, -1, 1))).toFixed(1)}°`;
        H.prop.textContent = `${Math.max(mass - (data.m0 - data.mf), 0).toFixed(1)} kg`;
        let ev = '';
        if (t < 3) ev = 'Powered descent initiation';
        else if (t > tEnd - LEG_DEPLOY[0] && t < tEnd - LEG_DEPLOY[1]) ev = 'Landing legs deploy';
        else if (t >= tEnd - 0.05 && t < tEnd + HOLD) ev = 'Touchdown';
        else if (throttle > 0.5 && t < tEnd) ev = 'Landing burn';
        H.event.textContent = ev;
    }

    // ------------------------------------------------------------ cameras
    const lookTarget = new THREE.Vector3();
    const padCam = new THREE.Vector3(205, 3.5, -170);
    const nearCam = new THREE.Vector3(84, 8, -66);
    let cinematicAngle = 0;
    let lastMode = null;
    const prevRocket = new THREE.Vector3();
    function rocketCentre(out) {
        return out.copy(thrustDir).multiplyScalar(booster.height * 0.5).add(rocketPos);
    }
    function frameFov(dist, size) {
        return clamp(THREE.MathUtils.radToDeg(2 * Math.atan((size / 2) / dist)), 1.2, 60);
    }
    function setFov(f) {
        if (Math.abs(camera.fov - f) > 1e-3) { camera.fov = f; camera.updateProjectionMatrix(); }
    }
    function cinematicShot(t) {
        if (t < 14) return 'chaseHigh';
        if (t < 31) return 'ground';
        if (t < tEnd - 8) return 'chaseLow';
        return 'pad';
    }
    function updateCamera(t, dt) {
        const mode = state.camera;
        const centre = rocketCentre(new THREE.Vector3());
        if (mode === 'Cinematic') {
            controls.enabled = false;
            const shot = cinematicShot(t);
            if (shot === 'chaseHigh') {
                cinematicAngle = -0.25 + t * 0.03;
                camera.position.set(Math.cos(cinematicAngle) * 135, 18 - t * 0.6, Math.sin(cinematicAngle) * 135).add(centre);
                lookTarget.copy(centre);
                setFov(34);
            } else if (shot === 'ground') {
                camera.position.copy(padCam);
                lookTarget.copy(centre);
                setFov(frameFov(camera.position.distanceTo(centre), booster.height * 2.6));
            } else if (shot === 'chaseLow') {
                const a = -0.45 + (t - 14) * 0.02;
                camera.position.set(Math.cos(a) * 95, -38, Math.sin(a) * 95).add(centre);
                camera.position.y = Math.max(camera.position.y, terrainHeight(camera.position.x, camera.position.z) + 4);
                lookTarget.copy(centre).addScaledVector(thrustDir, -14);
                setFov(42);
            } else {
                camera.position.copy(nearCam);
                lookTarget.copy(centre).lerp(new THREE.Vector3(0, 16, 0), smoothstep(80, 0, rocketPos.y) * 0.55);
                setFov(clamp(frameFov(camera.position.distanceTo(centre), booster.height * 2.2), 30, 52));
            }
            camera.lookAt(lookTarget);
        } else if (mode === 'Chase') {
            controls.enabled = true;
            if (lastMode !== 'Chase') {
                if (lastMode !== 'Cinematic') camera.position.copy(centre).add(new THREE.Vector3(-80, 25, 110));
                controls.target.copy(centre);
                setFov(40);
                prevRocket.copy(centre);
            }
            const delta = centre.clone().sub(prevRocket);
            camera.position.add(delta);
            controls.target.add(delta);
            prevRocket.copy(centre);
            controls.update();
        } else if (mode === 'Ground tracking') {
            controls.enabled = false;
            camera.position.copy(padCam);
            camera.lookAt(centre);
            setFov(frameFov(camera.position.distanceTo(centre), booster.height * 2.6));
        } else { // Overview
            controls.enabled = true;
            if (lastMode !== 'Overview') {
                camera.position.set(2300, 1500, 3400);
                controls.target.set(-150, 900, 150);
                setFov(40);
            }
            controls.update();
        }
        if (camera.position.y < terrainHeight(camera.position.x, camera.position.z) + 2) camera.position.y = terrainHeight(camera.position.x, camera.position.z) + 2;
        lastMode = mode;
    }
    // Taking over the view from the cinematic camera
    function takeOver() {
        if (state.camera !== 'Cinematic' && state.camera !== 'Ground tracking') return;
        const centre = rocketCentre(new THREE.Vector3());
        controls.target.copy(centre);
        prevRocket.copy(centre);
        lastMode = 'Chase';
        state.camera = 'Chase';
        controls.enabled = true;
        camCtrl.updateDisplay();
        setFov(40);
    }
    renderer.domElement.addEventListener('pointerdown', takeOver, { capture: true });
    renderer.domElement.addEventListener('wheel', takeOver, { capture: true, passive: true });

    // ------------------------------------------------------------ GUI
    const gui = new GUI({ container: document.getElementById('gui-container'), title: 'Powered-descent replay' });
    applyGuiTheme(gui);
    const fPlay = gui.addFolder('Playback');
    const playBtn = { toggle: () => { state.playing = !state.playing; playCtrl.name(state.playing ? 'Pause' : 'Play'); } };
    const playCtrl = fPlay.add(playBtn, 'toggle').name('Pause');
    fPlay.add({ restart: () => { state.time = 0; dust.reset(); state.playing = true; playCtrl.name('Pause'); } }, 'restart').name('Restart');
    let timeCtrl;
    fPlay.add(state, 'speed', { '0.25×': 0.25, '0.5×': 0.5, '1× (real time)': 1, '2×': 2, '4×': 4 }).name('Speed');
    fPlay.add(state, 'loop').name('Loop');
    const fSol = gui.addFolder('Guidance solution');
    fSol.add(state, 'solution', { 'Minimum fuel': 'min_fuel', 'Minimum landing error': 'min_error' }).name('Problem')
        .onChange(k => { loadSolution(k); state.time = 0; dust.reset(); });
    const fCam = gui.addFolder('Camera');
    const camCtrl = fCam.add(state, 'camera', ['Cinematic', 'Chase', 'Ground tracking', 'Overview']).name('View')
        .onChange(() => { lastMode = null; });
    const fDisp = gui.addFolder('Display');
    fDisp.add(state, 'path').name('Planned trajectory').onChange(v => (path.visible = v));
    fDisp.add(state, 'cone').name('Glide-slope cone').onChange(v => (cone.visible = v));
    fDisp.add(state, 'arrow').name('Thrust vector');
    fDisp.add(state, 'hud').name('Telemetry').onChange(v => hud.classList.toggle('hidden', !v));
    fDisp.add(state, 'bloom').name('Bloom').onChange(v => (bloom.enabled = v));

    loadSolution(state.solution);
    timeCtrl = fPlay.add(state, 'time', 0, tEnd + HOLD, 0.05).name('Time [s]').listen()
        .onChange(() => { dust.reset(); });

    // ------------------------------------------------------------ resize / visibility
    onResize(container, (w, h) => {
        renderer.setSize(w, h, false);
        composer.setSize(w, h);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.getDrawingBufferSize(resolution);
        pathMat.resolution.copy(resolution);
    });
    let visible = true;
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(container);

    // ------------------------------------------------------------ frame update
    let simClock = 0;
    function step(dt) {
        if (state.playing) {
            state.time += dt * state.speed;
            if (state.time > tEnd + HOLD) {
                if (state.loop) { state.time = 0; dust.reset(); }
                else { state.time = tEnd + HOLD; }
            }
        }
        const t = state.time;
        const sdt = state.playing ? dt * state.speed : 0;
        simClock += sdt;
        sample(t);

        booster.rocket.position.copy(rocketPos);
        booster.rocket.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), thrustDir);
        const deploy = clamp((t - (tEnd - LEG_DEPLOY[0])) / (LEG_DEPLOY[0] - LEG_DEPLOY[1]), 0, 1);
        booster.setLegs(deploy);

        // plume
        const thr = clamp(throttle, 0, 1.15);
        const on = thr > 0.005;
        plume.visible = nozzleGlow.visible = on;
        const exit = new THREE.Vector3(0, booster.nozzleExitY, 0).applyQuaternion(booster.rocket.quaternion).add(rocketPos);
        const exitAlt = Math.max(exit.y, 0.01);
        const downCos = Math.max(thrustDir.y, 0.2);
        let len = 10 + 26 * thr;
        const ground = exitAlt / downCos;
        const squash = clamp(ground / len, 0.12, 1);
        len = Math.min(len, ground + 1.5);
        const flick = 0.92 + 0.08 * Math.sin(simClock * 53) * Math.sin(simClock * 31);
        plumeOuter.scale.set(1 + (1 - squash) * 1.6, len, 1 + (1 - squash) * 1.6);
        plumeInner.scale.set(1, Math.min(len, 6 + 9 * thr), 1);
        for (const m of [plumeOuter, plumeInner]) {
            m.material.uniforms.uTime.value = simClock;
            m.material.uniforms.uIntensity.value = (m === plumeInner ? 2.6 : 1.5) * (0.35 + thr) * flick;
        }
        nozzleGlow.scale.setScalar(5 + 7 * thr);
        nozzleGlow.material.opacity = 0.65 * Math.min(thr * 3, 1);
        booster.hotNozzle.emissiveIntensity = 1.4 * Math.min(thr * 2.5, 1);
        engineLight.intensity = on ? 900 * thr * flick : 0;

        // ground interaction
        const proximity = on ? smoothstep(55, 4, exitAlt) : 0;
        const impact = exit.clone().addScaledVector(thrustDir, -exitAlt / downCos);
        groundGlow.position.set(impact.x, 0.08, impact.z);
        groundGlow.scale.setScalar(10 + 40 * proximity);
        groundGlow.material.opacity = 0.9 * proximity * Math.min(thr * 2, 1);
        groundGlow.visible = proximity > 0.001;
        if (sdt > 0 && proximity > 0) {
            dust.carry += sdt * 700 * proximity * Math.min(thr * 1.8, 1);
            const n = Math.floor(dust.carry);
            dust.carry -= n;
            if (n) dust.emit(n, impact.x, impact.z, 0.5 + proximity);
        }
        if (sdt > 0) dust.update(sdt);
        dust.mat.uniforms.uGlowAmt.value = 0.35 * proximity * thr;

        thrustArrow.visible = state.arrow && on;
        if (thrustArrow.visible) {
            thrustArrow.position.copy(rocketPos).addScaledVector(thrustDir, booster.height + 2);
            thrustArrow.setDirection(thrustDir);
            thrustArrow.setLength(10 + 45 * thr, 6, 3);
        }

        // sun shadow follows the booster
        sun.target.position.copy(rocketPos).addScaledVector(thrustDir, booster.height * 0.45);
        sun.position.copy(sun.target.position).addScaledVector(sunDir, 3000);

        updateCamera(t, dt);
        const padDist = camera.position.length();
        cone.children[0].material.opacity = 0.24 * smoothstep(200, 900, padDist);
        cone.children[1].material.opacity = 0.035 * smoothstep(200, 900, padDist);
        const h = renderer.getDrawingBufferSize(new THREE.Vector2()).y;
        dust.mat.uniforms.uScale.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
        updateHud(t);
    }

    const clock = new THREE.Clock();
    let manual = false;
    function frame() {
        const dt = Math.min(clock.getDelta(), 0.05);
        if (!manual && visible) { step(dt); composer.render(); }
    }
    renderer.setAnimationLoop(frame);
    step(0); composer.render();

    // Hooks used to render the site thumbnail and preview clip deterministically.
    window.__lcvx = {
        manual(on) { manual = on; clock.getDelta(); },
        seek(t) { dust.reset(); const was = state.playing; state.playing = true; state.time = Math.max(t - 4, 0); for (let i = 0; i < 120; i++) step(1 / 30); state.time = t; state.playing = was; step(0); updateHud(t, true); composer.render(); },
        step(dt) { step(dt); composer.render(); },
        // Render one frame at w×h and POST it to a local dev server (only used offline).
        async capture(name, w, h, q = 0.9, keep = false) {
            const pr = renderer.getPixelRatio();
            const size = renderer.getDrawingBufferSize(new THREE.Vector2());
            if (size.x !== w || size.y !== h || pr !== 1) {
                renderer.setPixelRatio(1); renderer.setSize(w, h, false);
                composer.setPixelRatio(1); composer.setSize(w, h);
            }
            camera.aspect = w / h; camera.updateProjectionMatrix();
            pathMat.resolution.set(w, h);
            dust.mat.uniforms.uScale.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
            composer.render();
            const url = renderer.domElement.toDataURL('image/jpeg', q);
            if (!keep) {
                const dpr = Math.min(window.devicePixelRatio, isCoarse ? 1.5 : 2);
                renderer.setPixelRatio(dpr); composer.setPixelRatio(dpr);
                const cw = Math.max(container.clientWidth, 1), ch = Math.max(container.clientHeight, 1);
                renderer.setSize(cw, ch, false); composer.setSize(cw, ch);
                camera.aspect = cw / ch; camera.updateProjectionMatrix();
                renderer.getDrawingBufferSize(resolution); pathMat.resolution.copy(resolution);
            }
            await fetch('/__save/' + name, { method: 'POST', body: await (await fetch(url)).blob() });
        },
        rocket: booster.rocket, path, state, camera, controls, scene, canvas: renderer.domElement, tEnd: () => tEnd, render: () => composer.render(),
    };
}

main().catch(err => {
    console.error(err);
    container.innerHTML = '<div class="viz-error">The 3D view couldn’t load. Try a browser with WebGL 2 enabled.</div>';
});
