// Keplerian orbital elements — interactive 3D visualization
// Three.js (MIT) + lil-gui (MIT). Physics frame: X toward the reference direction,
// Z normal to the reference plane (Z is drawn "up").

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import GUI from 'lil-gui';
import { applyGuiTheme, makeStarfield, makeGlowTexture, onResize } from './viz-common.js';

const DEG = Math.PI / 180;
const MU = 4 * Math.PI * Math.PI;           // Sun, AU^3 / yr^2
const AU_PER_YR_TO_KMS = 4.740470463;

const COLORS = {
    orbit: 0x4dd8ff,
    satellite: 0xff5cf0,
    body: 0xffcf4a,
    refPlane: 0x7cb4ff,
    orbPlane: 0xffb47a,
    nodes: 0xb48cff,
    periapsis: 0xffffff,
    x: 0xff5f57, y: 0x32d74b, z: 0x0a84ff,
    argPeri: 0x7ee787,
};

const params = {
    a: 4.2, e: 0.3, i: 35, raan: 40, argp: 60, nu: 30,
    animate: true, speed: 1.0,
    autoRotate: false,
    showPlanes: true, showArcs: true, showLabels: true,
    preset: 'Custom',
};
const readout = { period: '', rp: '', ra: '', r: '', v: '' };

const container = document.getElementById('orbit-visualization');
let renderer, labelRenderer, scene, camera, controls, gui;
const lineMaterials = new Set();
const resolution = new THREE.Vector2(1, 1);
let dynamic;          // group rebuilt when the elements change
let satellite, satLabel;
let meanAnomaly = 0;

/* ---------------- helpers ---------------- */

function lineMat(color, width = 2, opts = {}) {
    const m = new LineMaterial({ color, linewidth: width, transparent: true, ...opts });
    m.resolution.copy(resolution);
    lineMaterials.add(m);
    return m;
}

function polyline(points, color, width, opts) {
    const g = new LineGeometry();
    g.setPositions(points.flatMap(p => [p.x, p.y, p.z]));
    const line = new Line2(g, lineMat(color, width, opts));
    if (opts && opts.dashed) line.computeLineDistances();
    return line;
}

function label(text, cls, color) {
    const el = document.createElement('div');
    el.className = 'viz-label ' + (cls || '');
    el.textContent = text;
    if (color !== undefined) el.style.setProperty('--c', '#' + new THREE.Color(color).getHexString());
    const obj = new CSS2DObject(el);
    obj.center.set(0.5, 0.5);
    return obj;
}

function rotation() {
    // Perifocal -> inertial: R3(-Ω) R1(-i) R3(-ω)
    return new THREE.Matrix4()
        .makeRotationZ(params.raan * DEG)
        .multiply(new THREE.Matrix4().makeRotationX(params.i * DEG))
        .multiply(new THREE.Matrix4().makeRotationZ(params.argp * DEG));
}

function planeRotation() {
    return new THREE.Matrix4()
        .makeRotationZ(params.raan * DEG)
        .multiply(new THREE.Matrix4().makeRotationX(params.i * DEG));
}

function radiusAt(nu) {
    const p = params.a * (1 - params.e * params.e);
    return p / (1 + params.e * Math.cos(nu));
}

function positionAt(nu, R = rotation()) {
    const r = radiusAt(nu);
    return new THREE.Vector3(r * Math.cos(nu), r * Math.sin(nu), 0).applyMatrix4(R);
}

function arc(radius, from, to, mapFn, color) {
    const pts = [];
    const n = Math.max(8, Math.ceil(Math.abs(to - from) / (2 * DEG)));
    for (let k = 0; k <= n; k++) pts.push(mapFn(from + (to - from) * k / n, radius));
    return polyline(pts, color, 2.5, { opacity: 0.95 });
}

function arrow(dir, length, color, text) {
    const g = new THREE.Group();
    const end = dir.clone().multiplyScalar(length);
    g.add(polyline([new THREE.Vector3(), end.clone().multiplyScalar(0.96)], color, 2.5));
    const head = new THREE.Mesh(
        new THREE.ConeGeometry(0.14, 0.42, 24),
        new THREE.MeshBasicMaterial({ color })
    );
    head.position.copy(end);
    head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    g.add(head);
    const l = label(text, 'axis', color);
    l.position.copy(dir.clone().multiplyScalar(length + 0.55));
    g.add(l);
    return g;
}

function disposeGroup(group) {
    group.traverse(o => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
            lineMaterials.delete(o.material);
            o.material.dispose();
        }
        if (o.isCSS2DObject) o.element.remove();
    });
}

/* ---------------- scene ---------------- */

function init() {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.appendChild(renderer.domElement);

    labelRenderer = new CSS2DRenderer();
    labelRenderer.domElement.className = 'viz-labels';
    container.appendChild(labelRenderer.domElement);

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x05070b);
    scene.add(makeStarfield(THREE, 1800, 400));

    camera = new THREE.PerspectiveCamera(45, 1, 0.1, 2000);
    camera.up.set(0, 0, 1);
    resetView();

    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 4;
    controls.maxDistance = 120;
    controls.autoRotateSpeed = 0.6;
    controls.enablePan = false;

    scene.add(new THREE.AmbientLight(0xffffff, 0.35));
    const sunLight = new THREE.PointLight(0xffffff, 60, 0, 1.6);
    scene.add(sunLight);

    // Central body with a soft glow
    const body = new THREE.Mesh(
        new THREE.SphereGeometry(0.42, 64, 64),
        new THREE.MeshStandardMaterial({ color: COLORS.body, emissive: COLORS.body, emissiveIntensity: 1.6, roughness: 0.6 })
    );
    scene.add(body);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: makeGlowTexture(THREE), color: COLORS.body, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.75,
    }));
    glow.scale.set(3.2, 3.2, 1);
    scene.add(glow);
    const bodyLabel = label('Central body', 'muted', COLORS.body);
    bodyLabel.position.set(0, 0, -0.95);
    scene.add(bodyLabel);

    // Satellite
    satellite = new THREE.Group();
    satellite.add(new THREE.Mesh(
        new THREE.SphereGeometry(0.13, 32, 32),
        new THREE.MeshBasicMaterial({ color: COLORS.satellite })
    ));
    const satGlow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: makeGlowTexture(THREE), color: COLORS.satellite, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.9,
    }));
    satGlow.scale.set(1.1, 1.1, 1);
    satellite.add(satGlow);
    satLabel = label('Satellite', '', COLORS.satellite);
    satLabel.center.set(-0.15, 1.3);
    satellite.add(satLabel);
    scene.add(satellite);

    dynamic = new THREE.Group();
    scene.add(dynamic);

    buildGui();
    syncMeanAnomaly();
    rebuild();

    onResize(container, resize);
    renderer.setAnimationLoop(tick);
}

function resetView() {
    const d = Math.max(16, params.a * (1 + params.e) * 3.1);
    camera.position.set(d * 0.78, -d * 0.62, d * 0.46);
    camera.lookAt(0, 0, 0);
    if (controls) { controls.target.set(0, 0, 0); controls.update(); }
}

function resize(width, height) {
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    labelRenderer.setSize(width, height);
    camera.aspect = width / height;
    // Keep a ~48° horizontal field of view on portrait screens.
    const fitFov = 2 * Math.atan(Math.tan(24 * DEG) / camera.aspect) / DEG;
    camera.fov = Math.min(Math.max(45, fitFov), 85);
    camera.updateProjectionMatrix();
    const dpr = renderer.getPixelRatio();
    resolution.set(width * dpr, height * dpr);
    lineMaterials.forEach(m => m.resolution.copy(resolution));
}

function rebuild() {
    disposeGroup(dynamic);
    dynamic.clear();

    const R = rotation();
    const P = planeRotation();
    const apo = params.a * (1 + params.e);
    const refRadius = Math.max(apo * 1.25, 6);

    // Reference plane: filled disk + polar grid
    const refGroup = new THREE.Group();
    refGroup.name = 'planes';
    const refDisk = new THREE.Mesh(
        new THREE.CircleGeometry(refRadius, 128),
        new THREE.MeshBasicMaterial({ color: COLORS.refPlane, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false })
    );
    refGroup.add(refDisk);
    const grid = new THREE.PolarGridHelper(refRadius, 12, 6, 128, COLORS.refPlane, COLORS.refPlane);
    grid.rotation.x = Math.PI / 2;
    grid.material.transparent = true;
    grid.material.opacity = 0.16;
    grid.material.depthWrite = false;
    refGroup.add(grid);
    const refLabel = label('Reference plane', 'muted', COLORS.refPlane);
    refLabel.position.set(refRadius * Math.cos(-120 * DEG), refRadius * Math.sin(-120 * DEG), 0);
    refGroup.add(refLabel);

    // Orbital plane: disk through the focus
    const orbRadius = apo * 1.12;
    const orbDisk = new THREE.Mesh(
        new THREE.CircleGeometry(orbRadius, 128),
        new THREE.MeshBasicMaterial({ color: COLORS.orbPlane, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false })
    );
    orbDisk.applyMatrix4(P);
    refGroup.add(orbDisk);
    const rim = [];
    for (let k = 0; k <= 128; k++) {
        const t = k / 128 * Math.PI * 2;
        rim.push(new THREE.Vector3(orbRadius * Math.cos(t), orbRadius * Math.sin(t), 0).applyMatrix4(P));
    }
    refGroup.add(polyline(rim, COLORS.orbPlane, 1, { opacity: 0.35 }));
    const orbLabel = label('Orbital plane', 'muted', COLORS.orbPlane);
    orbLabel.position.copy(new THREE.Vector3(orbRadius * Math.cos(135 * DEG), orbRadius * Math.sin(135 * DEG), 0).applyMatrix4(P));
    refGroup.add(orbLabel);
    refGroup.visible = params.showPlanes;
    dynamic.add(refGroup);

    // Inertial axes
    const axisLen = Math.min(refRadius * 0.85, Math.max(5, apo * 1.05));
    dynamic.add(arrow(new THREE.Vector3(1, 0, 0), axisLen, COLORS.x, 'X'));
    dynamic.add(arrow(new THREE.Vector3(0, 1, 0), axisLen, COLORS.y, 'Y'));
    dynamic.add(arrow(new THREE.Vector3(0, 0, 1), axisLen * 0.75, COLORS.z, 'Z'));

    // Orbit
    const pts = [];
    for (let k = 0; k <= 360; k++) pts.push(positionAt(k / 360 * Math.PI * 2, R));
    dynamic.add(polyline(pts, COLORS.orbit, 3));

    // Periapsis / apoapsis
    const peri = positionAt(0, R);
    dynamic.add(polyline([new THREE.Vector3(), peri], COLORS.periapsis, 1.5, { dashed: true, dashSize: 0.25, gapSize: 0.18, opacity: 0.85 }));
    const periMark = new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 16), new THREE.MeshBasicMaterial({ color: COLORS.periapsis }));
    periMark.position.copy(peri);
    dynamic.add(periMark);
    const periLabel = label('Periapsis', '', COLORS.periapsis);
    periLabel.position.copy(peri.clone().multiplyScalar(1.12));
    dynamic.add(periLabel);
    if (params.e > 0.02) {
        const apoPt = positionAt(Math.PI, R);
        dynamic.add(polyline([new THREE.Vector3(), apoPt], COLORS.periapsis, 1, { dashed: true, dashSize: 0.15, gapSize: 0.2, opacity: 0.35 }));
        const apoLabel = label('Apoapsis', 'muted', COLORS.periapsis);
        apoLabel.position.copy(apoPt.clone().multiplyScalar(1.08));
        dynamic.add(apoLabel);
    }

    // Line of nodes + ascending node
    const inclined = Math.abs(Math.sin(params.i * DEG)) > 1e-3;
    const nodeDir = new THREE.Vector3(Math.cos(params.raan * DEG), Math.sin(params.raan * DEG), 0);
    if (inclined) {
        const L = refRadius;
        dynamic.add(polyline([nodeDir.clone().multiplyScalar(-L), nodeDir.clone().multiplyScalar(L)], COLORS.nodes, 1.5,
            { dashed: true, dashSize: 0.35, gapSize: 0.2, opacity: 0.9 }));
        const an = positionAt(-params.argp * DEG, R);
        const anMark = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 16), new THREE.MeshBasicMaterial({ color: COLORS.nodes }));
        anMark.position.copy(an);
        dynamic.add(anMark);
        const anLabel = label('Ascending node', '', COLORS.nodes);
        anLabel.center.set(-0.08, 0.5);
        anLabel.position.copy(an.clone().multiplyScalar(1.06));
        dynamic.add(anLabel);
        const nLabel = label('Line of nodes', 'muted', COLORS.nodes);
        nLabel.position.copy(nodeDir.clone().multiplyScalar(-L * 0.92));
        dynamic.add(nLabel);
    }

    // Angle arcs: Ω (reference plane), i (about the node line), ω and ν (orbital plane)
    const arcs = new THREE.Group();
    arcs.name = 'arcs';
    const rp = params.a * (1 - params.e);
    const base = Math.max(0.9, Math.min(rp * 0.45, 2.4));
    const inRef = (t, r) => new THREE.Vector3(r * Math.cos(t), r * Math.sin(t), 0);
    const inOrb = (t, r) => new THREE.Vector3(r * Math.cos(t), r * Math.sin(t), 0).applyMatrix4(P);
    const arcLabel = (text, pos, color) => { const l = label(text, 'sym', color); l.position.copy(pos); arcs.add(l); };

    if (params.raan > 0.5 && inclined) {
        const r = base * 1.5;
        arcs.add(arc(r, 0, params.raan * DEG, inRef, COLORS.nodes));
        arcLabel('Ω', inRef(params.raan * DEG / 2, r + 0.45), COLORS.nodes);
    }
    if (inclined) {
        const r = base * 1.15;
        const perp = (t, rr) => new THREE.Vector3(0, rr * Math.cos(t), rr * Math.sin(t))
            .applyMatrix4(new THREE.Matrix4().makeRotationZ(params.raan * DEG));
        arcs.add(arc(r, 0, params.i * DEG, perp, COLORS.orbPlane));
        arcLabel('i', perp(params.i * DEG / 2, r + 0.4), COLORS.orbPlane);
    }
    if (params.argp > 0.5) {
        const r = base;
        arcs.add(arc(r, 0, params.argp * DEG, inOrb, COLORS.argPeri));
        arcLabel('ω', inOrb(params.argp * DEG / 2, r + 0.4), COLORS.argPeri);
    }
    const nuArc = new THREE.Group();
    nuArc.name = 'nuArc';
    arcs.add(nuArc);
    arcs.visible = params.showArcs;
    dynamic.add(arcs);

    resize(Math.max(container.clientWidth, 1), Math.max(container.clientHeight, 1));
    updateSatellite();
}

function updateSatellite() {
    const R = rotation();
    const nu = params.nu * DEG;
    satellite.position.copy(positionAt(nu, R));

    // ν arc, drawn in the orbital plane from periapsis to the satellite
    const arcs = dynamic.getObjectByName('arcs');
    const nuArc = arcs && arcs.getObjectByName('nuArc');
    if (nuArc) {
        disposeGroup(nuArc);
        nuArc.clear();
        if (params.nu > 0.5) {
            const rp = params.a * (1 - params.e);
            const r = Math.max(0.7, Math.min(rp * 0.3, 1.6));
            const inPeri = (t, rr) => new THREE.Vector3(rr * Math.cos(t), rr * Math.sin(t), 0).applyMatrix4(R);
            const a = arc(r, 0, nu, inPeri, COLORS.satellite);
            nuArc.add(a);
            const l = label('ν', 'sym', COLORS.satellite);
            l.position.copy(inPeri(nu / 2, r + 0.35));
            nuArc.add(l);
        }
    }

    const r = radiusAt(nu);
    const v = Math.sqrt(MU * (2 / r - 1 / params.a)) * AU_PER_YR_TO_KMS;
    readout.period = Math.pow(params.a, 1.5).toFixed(2) + ' yr';
    readout.rp = (params.a * (1 - params.e)).toFixed(2) + ' AU';
    readout.ra = (params.a * (1 + params.e)).toFixed(2) + ' AU';
    readout.r = r.toFixed(2) + ' AU';
    readout.v = v.toFixed(1) + ' km/s';
}

/* ---------------- Kepler propagation ---------------- */

function syncMeanAnomaly() {
    const nu = params.nu * DEG, e = params.e;
    const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));
    meanAnomaly = E - e * Math.sin(E);
}

function trueFromMean(M, e) {
    let E = e < 0.8 ? M : Math.PI;
    for (let k = 0; k < 30; k++) {
        const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
        E -= dE;
        if (Math.abs(dE) < 1e-10) break;
    }
    return 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
}

/* ---------------- GUI ---------------- */

const PRESETS = {
    'Custom': null,
    'Circular equatorial': { a: 4, e: 0, i: 0, raan: 0, argp: 0 },
    'Inclined ellipse': { a: 4.2, e: 0.3, i: 35, raan: 40, argp: 60 },
    'Polar': { a: 4, e: 0.05, i: 90, raan: 30, argp: 0 },
    'Molniya-like': { a: 5, e: 0.72, i: 63.4, raan: 60, argp: 270 },
    'Retrograde': { a: 4.5, e: 0.2, i: 150, raan: 120, argp: 45 },
};

function buildGui() {
    const host = document.getElementById('gui-container');
    gui = new GUI({ container: host, title: 'Controls' });
    applyGuiTheme(gui);

    gui.add(params, 'preset', Object.keys(PRESETS)).name('Preset').onChange(name => {
        const p = PRESETS[name];
        if (!p) return;
        Object.assign(params, p);
        gui.controllersRecursive().forEach(c => c.updateDisplay());
        syncMeanAnomaly();
        rebuild();
        resetView();
    });

    const el = gui.addFolder('Orbital elements');
    const changed = () => { params.preset = 'Custom'; gui.controllersRecursive().forEach(c => c.updateDisplay()); syncMeanAnomaly(); rebuild(); };
    el.add(params, 'a', 1, 10, 0.1).name('a — semi-major axis [AU]').onChange(changed);
    el.add(params, 'e', 0, 0.95, 0.01).name('e — eccentricity').onChange(changed);
    el.add(params, 'i', 0, 180, 0.5).name('i — inclination [°]').onChange(changed);
    el.add(params, 'raan', 0, 360, 1).name('Ω — RAAN [°]').onChange(changed);
    el.add(params, 'argp', 0, 360, 1).name('ω — arg. of periapsis [°]').onChange(changed);
    el.add(params, 'nu', 0, 360, 1).name('ν — true anomaly [°]').decimals(1).listen().onChange(() => { syncMeanAnomaly(); updateSatellite(); });

    const motion = gui.addFolder('Motion');
    motion.add(params, 'animate').name('Propagate (Kepler)');
    motion.add(params, 'speed', 0.1, 5, 0.1).name('Speed [yr/s]');

    const state = gui.addFolder('State');
    state.add(readout, 'period').name('Period T').disable().listen();
    state.add(readout, 'rp').name('Periapsis r_p').disable().listen();
    state.add(readout, 'ra').name('Apoapsis r_a').disable().listen();
    state.add(readout, 'r').name('Radius r').disable().listen();
    state.add(readout, 'v').name('Speed v').disable().listen();

    const view = gui.addFolder('View');
    view.add(params, 'autoRotate').name('Auto-rotate camera').onChange(v => { controls.autoRotate = v; });
    view.add(params, 'showPlanes').name('Planes').onChange(rebuild);
    view.add(params, 'showArcs').name('Angle arcs').onChange(rebuild);
    view.add(params, 'showLabels').name('Labels').onChange(v => { labelRenderer.domElement.style.display = v ? '' : 'none'; });
    view.add({ reset: resetView }, 'reset').name('Reset view');
}

/* ---------------- loop ---------------- */

const clock = new THREE.Clock();
function tick() {
    const dt = Math.min(clock.getDelta(), 0.1);
    if (params.animate) {
        const n = Math.sqrt(MU / Math.pow(params.a, 3)); // rad / yr
        meanAnomaly = (meanAnomaly + n * dt * params.speed) % (Math.PI * 2);
        let nu = trueFromMean(meanAnomaly, params.e);
        if (nu < 0) nu += Math.PI * 2;
        params.nu = nu / DEG;
        updateSatellite();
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
