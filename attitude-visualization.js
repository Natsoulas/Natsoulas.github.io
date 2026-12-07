// Attitude dynamics — interactive 3D visualization
// Three.js (MIT) + lil-gui (MIT).
// Conventions (Schaub & Junkins): β is the scalar-first quaternion (Euler parameters) of [BN],
// the DCM [BN] maps inertial (N) components into body (B) components, and ω is expressed in B.
// Internally the body's Three.js quaternion is the active rotation B -> N, i.e. [NB] = [BN]^T.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import GUI from 'lil-gui';
import { applyGuiTheme, makeStarfield, onResize } from './viz-common.js';

const DEG = Math.PI / 180;
const COLORS = { b1: 0xff5f57, b2: 0x32d74b, b3: 0x0a84ff, omega: 0xffcf4a, trace: 0x4dd8ff, inertial: 0x9aa6b5 };

const container = document.getElementById('attitude-visualization');
let renderer, labelRenderer, scene, camera, controls, gui;
let body, omegaArrow, inertialFrame, bodyLabels = [];
let traceLine, tracePts = [];
const resolution = new THREE.Vector2(1, 1);
const lineMaterials = new Set();

const att = new THREE.Quaternion();                 // [NB] as an active rotation
const beta = { b0: 1, b1: 0, b2: 0, b3: 0, phi: '0.00°' };
const euler = { yaw: 0, pitch: 0, roll: 0 };
const omega = { w1: 20, w2: 0, w3: 0, preset: 'Spin about b₁' };
const view = { inertial: true, labels: true, omegaVec: true, trace: true };
let spinning = false;
let spinCtrl, dcmInputs = [], betaCtrls = [], eulerCtrls = [];
let editingEuler = false;

/* ---------------- math ---------------- */

// [BN] as a row-major array from the current attitude
function dcmBN() {
    const e = new THREE.Matrix4().makeRotationFromQuaternion(att).elements; // column-major [NB]
    // [BN] = [NB]^T  ->  row r of [BN] = column r of [NB]
    return [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10]];
}

function setFromDCM(C) {
    // [NB] = C^T; Matrix4.set takes row-major arguments
    const m = new THREE.Matrix4().set(
        C[0], C[3], C[6], 0,
        C[1], C[4], C[7], 0,
        C[2], C[5], C[8], 0,
        0, 0, 0, 1);
    att.setFromRotationMatrix(m).normalize();
}

function eulerFromAttitude() {
    const C = dcmBN();
    const s = Math.max(-1, Math.min(1, -C[2]));
    return {
        yaw: Math.atan2(C[1], C[0]) / DEG,
        pitch: Math.asin(s) / DEG,
        roll: Math.atan2(C[5], C[8]) / DEG,
    };
}

function dcmFromEuler321(yaw, pitch, roll) {
    const [c1, s1] = [Math.cos(yaw * DEG), Math.sin(yaw * DEG)];
    const [c2, s2] = [Math.cos(pitch * DEG), Math.sin(pitch * DEG)];
    const [c3, s3] = [Math.cos(roll * DEG), Math.sin(roll * DEG)];
    return [
        c2 * c1, c2 * s1, -s2,
        s3 * s2 * c1 - c3 * s1, s3 * s2 * s1 + c3 * c1, s3 * c2,
        c3 * s2 * c1 + s3 * s1, c3 * s2 * s1 - s3 * c1, c3 * c2,
    ];
}

/* ---------------- scene helpers ---------------- */

function lineMat(color, width, opts = {}) {
    const m = new LineMaterial({ color, linewidth: width, transparent: true, ...opts });
    m.resolution.copy(resolution);
    lineMaterials.add(m);
    return m;
}

function label(text, cls, color) {
    const el = document.createElement('div');
    el.className = 'viz-label ' + (cls || '');
    el.innerHTML = text;
    if (color !== undefined) el.style.setProperty('--c', '#' + new THREE.Color(color).getHexString());
    const o = new CSS2DObject(el);
    o.center.set(0.5, 0.5);
    return o;
}

function solidArrow(dir, length, color, radius = 0.028, emissive = 0.6) {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: emissive, roughness: 0.4, metalness: 0.1 });
    const headLen = Math.min(0.28, length * 0.25);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length - headLen, 24), mat);
    shaft.position.y = (length - headLen) / 2;
    const head = new THREE.Mesh(new THREE.ConeGeometry(radius * 3.2, headLen, 32), mat);
    head.position.y = length - headLen / 2;
    g.add(shaft, head);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    return g;
}

/* ---------------- Sputnik ---------------- */

function buildSputnik() {
    const g = new THREE.Group();
    const R = 0.6;

    const shell = new THREE.MeshPhysicalMaterial({
        color: 0xd9dde3, metalness: 1, roughness: 0.16, clearcoat: 0.6, clearcoatRoughness: 0.12, envMapIntensity: 1.25,
    });
    g.add(new THREE.Mesh(new THREE.SphereGeometry(R, 96, 64), shell));

    // Seam ring between the two hemispheres
    const seam = new THREE.Mesh(
        new THREE.TorusGeometry(R * 1.003, 0.014, 16, 128),
        new THREE.MeshStandardMaterial({ color: 0x8a9099, metalness: 1, roughness: 0.35 })
    );
    seam.rotation.y = Math.PI / 2;
    g.add(seam);

    // Four swept-back antennas with small mounts
    const antMat = new THREE.MeshStandardMaterial({ color: 0xe6e8eb, metalness: 1, roughness: 0.2 });
    const mountMat = new THREE.MeshStandardMaterial({ color: 0x6f7680, metalness: 0.9, roughness: 0.4 });
    const L = 4.6;
    const antennas = [
        [0.3, -0.3, 0.4, -0.8, -0.4, 0.2],
        [0.3, -0.3, -0.4, -0.8, -0.4, -0.2],
        [0.3, 0.3, 0.4, -0.8, 0.4, 0.2],
        [0.3, 0.3, -0.4, -0.8, 0.4, -0.2],
    ];
    const up = new THREE.Vector3(0, 1, 0);
    antennas.forEach(([x, y, z, dx, dy, dz]) => {
        const attach = new THREE.Vector3(x, y, z).normalize().multiplyScalar(R);
        const dir = new THREE.Vector3(dx, dy, dz).normalize();
        const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.02, L, 16), antMat);
        rod.quaternion.setFromUnitVectors(up, dir);
        rod.position.copy(attach).addScaledVector(dir, L / 2);
        const mount = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.12, 24), mountMat);
        mount.quaternion.setFromUnitVectors(up, dir);
        mount.position.copy(attach).addScaledVector(dir, 0.03);
        g.add(rod, mount);
    });

    // Body frame B
    const axisLen = 1.35;
    [[new THREE.Vector3(1, 0, 0), COLORS.b1, 'b̂<sub>1</sub>'],
     [new THREE.Vector3(0, 1, 0), COLORS.b2, 'b̂<sub>2</sub>'],
     [new THREE.Vector3(0, 0, 1), COLORS.b3, 'b̂<sub>3</sub>']].forEach(([d, c, t]) => {
        g.add(solidArrow(d, axisLen, c));
        const l = label(t, 'axis', c);
        l.position.copy(d).multiplyScalar(axisLen + 0.22);
        g.add(l);
        bodyLabels.push(l);
    });

    // Angular velocity vector (body frame)
    omegaArrow = new THREE.Group();
    g.add(omegaArrow);
    return g;
}

function updateOmegaArrow() {
    omegaArrow.clear();
    const w = new THREE.Vector3(omega.w1, omega.w2, omega.w3);
    const mag = w.length();
    omegaArrow.visible = view.omegaVec && mag > 1e-6;
    if (!omegaArrow.visible) return;
    const len = 0.9 + Math.min(mag / 90, 1) * 1.1;
    omegaArrow.add(solidArrow(w, len, COLORS.omega, 0.022, 0.9));
    const l = label('ω', 'sym', COLORS.omega);
    l.position.copy(w.clone().normalize().multiplyScalar(len + 0.2));
    omegaArrow.add(l);
}

function buildInertialFrame() {
    const g = new THREE.Group();
    const L = 2.4;
    [[new THREE.Vector3(1, 0, 0), 'n̂<sub>1</sub>'], [new THREE.Vector3(0, 1, 0), 'n̂<sub>2</sub>'], [new THREE.Vector3(0, 0, 1), 'n̂<sub>3</sub>']]
        .forEach(([d, t]) => {
            const geo = new LineGeometry();
            geo.setPositions([0, 0, 0, d.x * L, d.y * L, d.z * L]);
            const line = new Line2(geo, lineMat(COLORS.inertial, 1.5, { dashed: true, dashSize: 0.08, gapSize: 0.06, opacity: 0.7 }));
            line.computeLineDistances();
            g.add(line);
            const l = label(t, 'axis muted', COLORS.inertial);
            l.position.copy(d).multiplyScalar(L + 0.2);
            g.add(l);
        });
    return g;
}

/* ---------------- init ---------------- */

function init() {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    container.appendChild(renderer.domElement);

    labelRenderer = new CSS2DRenderer();
    labelRenderer.domElement.className = 'viz-labels';
    container.appendChild(labelRenderer.domElement);

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x05070b);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.add(makeStarfield(THREE, 1600, 200));

    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(5, 6, 4);
    scene.add(key, new THREE.AmbientLight(0xffffff, 0.15));

    camera = new THREE.PerspectiveCamera(40, 1, 0.1, 1000);
    resetView();

    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.minDistance = 3;
    controls.maxDistance = 25;
    // Left-drag / one finger rotates the spacecraft (handled below); right-drag / two fingers orbit the camera.
    controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    controls.touches = { ONE: null, TWO: THREE.TOUCH.DOLLY_ROTATE };

    body = buildSputnik();
    scene.add(body);
    inertialFrame = buildInertialFrame();
    scene.add(inertialFrame);

    traceLine = new Line2(new LineGeometry(), lineMat(COLORS.trace, 2, { opacity: 0.85 }));
    traceLine.frustumCulled = false;
    scene.add(traceLine);

    setupDrag();
    buildGui();
    updateOmegaArrow();
    syncAll();

    onResize(container, resize);
    renderer.setAnimationLoop(tick);
}

function resetView() {
    camera.position.set(5.2, 3.4, 7.6);
    camera.lookAt(0, 0, 0);
    if (controls) { controls.target.set(0, 0, 0); controls.update(); }
}

function resize(width, height) {
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    labelRenderer.setSize(width, height);
    camera.aspect = width / height;
    const fitFov = 2 * Math.atan(Math.tan(22 * DEG) / camera.aspect) / DEG;
    camera.fov = Math.min(Math.max(40, fitFov), 80);
    camera.updateProjectionMatrix();
    const dpr = renderer.getPixelRatio();
    resolution.set(width * dpr, height * dpr);
    lineMaterials.forEach(m => m.resolution.copy(resolution));
}

/* ---------------- interaction ---------------- */

function setupDrag() {
    const el = renderer.domElement;
    const pointers = new Map();
    let last = null;

    el.addEventListener('contextmenu', e => e.preventDefault());
    el.addEventListener('pointerdown', e => {
        pointers.set(e.pointerId, e);
        if (pointers.size === 1 && e.button === 0) {
            last = { x: e.clientX, y: e.clientY };
            if (spinning) setSpinning(false);
        } else {
            last = null; // a second finger or right button: camera gesture
        }
    });
    el.addEventListener('pointermove', e => {
        if (!pointers.has(e.pointerId)) return;
        pointers.set(e.pointerId, e);
        if (!last || pointers.size !== 1) return;
        const dx = e.clientX - last.x, dy = e.clientY - last.y;
        last = { x: e.clientX, y: e.clientY };
        const s = 0.008;
        const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
        const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
        const dq = new THREE.Quaternion().setFromAxisAngle(up, dx * s)
            .multiply(new THREE.Quaternion().setFromAxisAngle(right, dy * s));
        att.premultiply(dq).normalize();
        syncAll();
    });
    const end = e => { pointers.delete(e.pointerId); if (pointers.size === 0) last = null; };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('pointerleave', end);
}

function setSpinning(on) {
    spinning = on;
    if (spinCtrl) spinCtrl.name(on ? '■  Stop spin' : '▶  Start spin');
    if (spinCtrl) spinCtrl.domElement.classList.toggle('is-active', on);
}

/* ---------------- GUI ---------------- */

const PRESETS = {
    'Spin about b₁': [20, 0, 0],
    'Spin about b₂': [0, 20, 0],
    'Spin about b₃': [0, 0, 20],
    'Slow tumble': [10, 15, 5],
    'Fast tumble': [40, 30, 20],
};

function buildGui() {
    gui = new GUI({ container: document.getElementById('gui-container'), title: 'Controls' });
    applyGuiTheme(gui);

    // Quaternion
    const fq = gui.addFolder('Quaternion β  (scalar-first)');
    betaCtrls = ['b0', 'b1', 'b2', 'b3'].map((k, i) => fq.add(beta, k).step(0.0001).decimals(4).name(`β${'₀₁₂₃'[i]}`));
    fq.add(beta, 'phi').name('Principal angle Φ').disable();
    fq.add({ apply() {
        const q = new THREE.Quaternion(beta.b1, beta.b2, beta.b3, beta.b0);
        if (q.lengthSq() < 1e-12) { flash(fq, 'β cannot be all zeros'); return; }
        att.copy(q.normalize());
        setSpinning(false);
        syncAll();
    } }, 'apply').name('Apply β (normalized)');
    fq.add({ identity() { att.identity(); setSpinning(false); clearTrace(); syncAll(); } }, 'identity').name('Reset to identity');

    // DCM
    const fd = gui.addFolder('Direction cosine matrix  [BN]');
    const grid = document.createElement('div');
    grid.className = 'gui-matrix';
    dcmInputs = [];
    for (let k = 0; k < 9; k++) {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.inputMode = 'decimal';
        inp.setAttribute('aria-label', `C${Math.floor(k / 3) + 1}${k % 3 + 1}`);
        grid.appendChild(inp);
        dcmInputs.push(inp);
    }
    fd.$children.prepend(grid);
    fd.add({ apply() {
        const C = dcmInputs.map(i => parseFloat(i.value));
        if (C.some(Number.isNaN)) { flash(fd, 'Every entry must be a number'); return; }
        setFromDCM(C);
        setSpinning(false);
        syncAll();
    } }, 'apply').name('Apply DCM');

    // Euler angles
    const fe = gui.addFolder('Euler angles  3-2-1  [°]');
    const fromEuler = () => {
        editingEuler = true;
        setFromDCM(dcmFromEuler321(euler.yaw, euler.pitch, euler.roll));
        setSpinning(false);
        syncAll();
        editingEuler = false;
    };
    eulerCtrls = [
        fe.add(euler, 'yaw', -180, 180, 0.5).name('ψ  yaw').onChange(fromEuler),
        fe.add(euler, 'pitch', -89.5, 89.5, 0.5).name('θ  pitch').onChange(fromEuler),
        fe.add(euler, 'roll', -180, 180, 0.5).name('φ  roll').onChange(fromEuler),
    ];

    // Angular velocity
    const fw = gui.addFolder('Angular velocity  ω  (body)  [°/s]');
    fw.add(omega, 'preset', Object.keys(PRESETS)).name('Preset').onChange(name => {
        [omega.w1, omega.w2, omega.w3] = PRESETS[name];
        fw.controllers.forEach(c => c.updateDisplay());
        updateOmegaArrow();
    });
    ['w1', 'w2', 'w3'].forEach((k, i) =>
        fw.add(omega, k, -90, 90, 1).name(`ω${'₁₂₃'[i]}`).onChange(updateOmegaArrow));
    spinCtrl = fw.add({ toggle() {
        if (!spinning && Math.hypot(omega.w1, omega.w2, omega.w3) < 1e-9) { flash(fw, 'Set a nonzero ω first'); return; }
        setSpinning(!spinning);
    } }, 'toggle');
    spinCtrl.domElement.classList.add('gui-primary');
    setSpinning(false);

    // Display
    const fv = gui.addFolder('Display');
    fv.add(view, 'inertial').name('Inertial frame N').onChange(v => { inertialFrame.visible = v; });
    fv.add(view, 'omegaVec').name('ω vector').onChange(updateOmegaArrow);
    fv.add(view, 'trace').name('Trace b̂₁ tip').onChange(v => { traceLine.visible = v; if (!v) clearTrace(); });
    fv.add(view, 'labels').name('Labels').onChange(v => { labelRenderer.domElement.style.display = v ? '' : 'none'; });
    fv.add({ clearTrace }, 'clearTrace').name('Clear trace');
    fv.add({ resetView }, 'resetView').name('Reset camera');
    fv.close();
}

function flash(folder, msg) {
    const note = document.createElement('div');
    note.className = 'gui-note';
    note.textContent = msg;
    folder.$children.appendChild(note);
    setTimeout(() => note.remove(), 2200);
}

function syncAll() {
    body.quaternion.copy(att);

    beta.b0 = att.w; beta.b1 = att.x; beta.b2 = att.y; beta.b3 = att.z;
    if (beta.b0 < 0) { beta.b0 *= -1; beta.b1 *= -1; beta.b2 *= -1; beta.b3 *= -1; } // short-rotation set
    beta.phi = (2 * Math.acos(Math.min(1, Math.abs(beta.b0))) / DEG).toFixed(2) + '°';
    if (gui) {
        betaCtrls.forEach(c => c.updateDisplay());
        gui.controllersRecursive().forEach(c => { if (c.property === 'phi') c.updateDisplay(); });
    }

    const C = dcmBN();
    dcmInputs.forEach((inp, k) => {
        if (document.activeElement !== inp) inp.value = (Math.abs(C[k]) < 5e-5 ? 0 : C[k]).toFixed(4);
    });

    if (!editingEuler) {
        Object.assign(euler, eulerFromAttitude());
        eulerCtrls.forEach(c => c.updateDisplay());
    }
}

/* ---------------- trace ---------------- */

const TRACE_MAX = 900;
function clearTrace() {
    tracePts = [];
    traceLine.geometry.dispose();
    traceLine.geometry = new LineGeometry();
    traceLine.visible = false;
}

function pushTrace() {
    const tip = new THREE.Vector3(1.35, 0, 0).applyQuaternion(att);
    const lastPt = tracePts[tracePts.length - 1];
    if (lastPt && lastPt.distanceToSquared(tip) < 1e-5) return;
    tracePts.push(tip);
    if (tracePts.length > TRACE_MAX) tracePts.shift();
    if (tracePts.length < 2) return;
    const g = new LineGeometry();
    g.setPositions(tracePts.flatMap(p => [p.x, p.y, p.z]));
    traceLine.geometry.dispose();
    traceLine.geometry = g;
    traceLine.computeLineDistances();
    traceLine.visible = view.trace;
}

/* ---------------- loop ---------------- */

const clock = new THREE.Clock();
let syncTimer = 0;
function tick() {
    const dt = Math.min(clock.getDelta(), 0.1);
    if (spinning) {
        // Constant body-frame ω:  q(t+dt) = q(t) ⊗ exp(½ ω dt)
        const w = new THREE.Vector3(omega.w1, omega.w2, omega.w3).multiplyScalar(DEG);
        const ang = w.length() * dt;
        if (ang > 0) att.multiply(new THREE.Quaternion().setFromAxisAngle(w.normalize(), ang)).normalize();
        body.quaternion.copy(att);
        if (view.trace) pushTrace();
        syncTimer += dt;
        if (syncTimer > 0.05) { syncTimer = 0; syncAll(); }
    }
    controls.update();
    renderer.render(scene, camera);
    labelRenderer.render(scene, camera);
}

try {
    init();
} catch (err) {
    console.error(err);
    container.innerHTML = '<div class="viz-error">WebGL could not start in this browser. Try enabling hardware acceleration or another browser.</div>';
}
