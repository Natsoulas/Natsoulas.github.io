// Hero: the GPS constellation in 3D (inertial frame), with the receiver's lines of sight.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { makeStarfield, makeGlowTexture, onResize } from '../viz-common.js';
import { C, slider, segmented, readout, button, el } from './common.js';
import { SATS, satEci, OMEGA_E, GPS_A, R_E, geodeticToEcef, shared, visibleSats, refreshDop, GPS_INC } from './orbits.js';

const S = 1 / R_E; // scene units: Earth radii
const PLANE_COLORS = [C.yel, C.blue, C.green, C.pink, C.gold, C.purple].map((c) => new THREE.Color(c));
const v3 = ([x, y, z]) => new THREE.Vector3(x * S, z * S, -y * S); // ECI z → scene y

export function initHero(root) {
    const host = root.querySelector('.lab-viewport');
    const panel = root.querySelector('.fig-controls');

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);
    const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 1000);
    camera.position.set(9.5, 5.5, 11);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.minDistance = 2.2;
    controls.maxDistance = 30;
    controls.enableZoom = true;
    controls.zoomToCursor = false;
    // On touch screens the globe would swallow every swipe, so rotation is opt-in there.
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    if (coarse) {
        controls.enabled = false;
        renderer.domElement.style.touchAction = 'pan-y';
        const tog = document.createElement('button');
        tog.type = 'button';
        tog.className = 'rotate-toggle';
        const paint = () => { tog.innerHTML = controls.enabled ? '<iconify-icon icon="mdi:check"></iconify-icon> Done' : '<iconify-icon icon="mdi:rotate-3d-variant"></iconify-icon> Rotate'; tog.classList.toggle('on', controls.enabled); };
        tog.addEventListener('click', () => {
            controls.enabled = !controls.enabled;
            renderer.domElement.style.touchAction = controls.enabled ? 'none' : 'pan-y';
            paint();
        });
        paint();
        host.appendChild(tog);
    }

    scene.add(makeStarfield(THREE, 1400, 300));
    scene.add(new THREE.AmbientLight(0xffffff, 0.35));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(20, 6, 10);
    scene.add(sun);

    // Earth: dark sphere with a graticule; rotates with sidereal time.
    const earth = new THREE.Group();
    scene.add(earth);
    earth.add(new THREE.Mesh(new THREE.SphereGeometry(1, 64, 48), new THREE.MeshStandardMaterial({ color: 0x14304a, roughness: 0.9, metalness: 0 })));
    const grat = [];
    for (let lat = -75; lat <= 75; lat += 15) {
        for (let lon = 0; lon < 360; lon += 3) {
            [lon, lon + 3].forEach((L) => grat.push(v3(geodeticToEcef(lat, L, 2000))));
        }
    }
    for (let lon = 0; lon < 360; lon += 15) {
        for (let lat = -90; lat < 90; lat += 3) {
            [lat, lat + 3].forEach((la) => grat.push(v3(geodeticToEcef(la, lon, 2000))));
        }
    }
    earth.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(grat), new THREE.LineBasicMaterial({ color: 0x58c4dd, transparent: true, opacity: 0.16 })));
    const atmo = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeGlowTexture(THREE), color: 0x58c4dd, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending }));
    atmo.scale.set(2.9, 2.9, 1);
    scene.add(atmo);

    // Receiver marker + local horizon disc (children of Earth so they rotate with it)
    const rxMarker = new THREE.Mesh(new THREE.SphereGeometry(0.035, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    earth.add(rxMarker);
    const rxGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeGlowTexture(THREE), color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    rxGlow.scale.set(0.3, 0.3, 1);
    rxMarker.add(rxGlow);
    const horizon = new THREE.Mesh(new THREE.CircleGeometry(0.55, 48), new THREE.MeshBasicMaterial({ color: 0x83c167, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }));
    earth.add(horizon);

    // Orbit rings (fixed in inertial space)
    for (let p = 0; p < 6; p++) {
        const pts = [];
        for (let k = 0; k <= 128; k++) {
            const u = (k / 128) * Math.PI * 2;
            pts.push(v3(satEci({ raan: p * Math.PI / 3, u0: u }, 0)));
        }
        scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: PLANE_COLORS[p], transparent: true, opacity: 0.22 })));
    }

    // Satellites
    const satObjs = SATS.map((s) => {
        const g = new THREE.Group();
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.07), new THREE.MeshBasicMaterial({ color: PLANE_COLORS[s.plane] }));
        const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeGlowTexture(THREE), color: PLANE_COLORS[s.plane], transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
        glow.scale.set(0.45, 0.45, 1);
        g.add(body, glow);
        scene.add(g);
        return { g, body, glow };
    });

    // Lines of sight
    const losGeo = new THREE.BufferGeometry();
    losGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(24 * 6), 3));
    const los = new THREE.LineSegments(losGeo, new THREE.LineBasicMaterial({ color: 0xffd84d, transparent: true, opacity: 0.75 }));
    scene.add(los);

    // ---------- Controls ----------
    const st = { playing: true, warp: 1200, showLos: true };
    const playRow = el('div', 'btn-row');
    panel.appendChild(playRow);
    const playBtn = button(playRow, 'Pause', () => { st.playing = !st.playing; playBtn.textContent = st.playing ? 'Pause' : 'Play'; }, 'primary');
    button(playRow, 'Reset view', () => { camera.position.set(9.5, 5.5, 11); controls.target.set(0, 0, 0); });
    slider(panel, { label: 'Time warp', min: 0, max: 3600, step: 60, value: st.warp, fmt: (v) => `${v}×`, onInput: (v) => { st.warp = v; } });
    const latCtl = slider(panel, { label: 'Receiver latitude', min: -89, max: 89, step: 1, value: Math.round(shared.state.lat), fmt: (v) => `${v}°`, onInput: (v) => shared.set({ lat: v }, 'hero') });
    const lonCtl = slider(panel, { label: 'Receiver longitude', min: -180, max: 180, step: 1, value: Math.round(shared.state.lon), fmt: (v) => `${v}°`, onInput: (v) => shared.set({ lon: v }, 'hero') });
    const maskCtl = slider(panel, { label: 'Elevation mask', min: 0, max: 40, step: 1, value: shared.state.mask, fmt: (v) => `${v}°`, onInput: (v) => shared.set({ mask: v }, 'hero') });
    const out = readout(panel);
    shared.on((s, patch, src) => {
        if (src === 'hero') return;
        latCtl.set(Math.round(s.lat), true); lonCtl.set(Math.round(s.lon), true); maskCtl.set(s.mask, true);
    });

    onResize(host, (w, h) => {
        renderer.setSize(w, h, false);
        renderer.domElement.style.width = '100%';
        renderer.domElement.style.height = '100%';
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
    });

    let visible = true;
    new IntersectionObserver((e) => { visible = e[0].isIntersecting; }).observe(host);
    let last = performance.now(), lastUi = 0, lastOut = 0, simT = shared.state.t;
    renderer.setAnimationLoop((now) => {
        const dt = Math.min((now - last) / 1000, 0.1);
        last = now;
        if (!visible) return;
        if (st.playing && st.warp > 0) {
            simT += dt * st.warp;
            if (now - lastUi > 250) { shared.set({ t: simT }, 'hero'); lastUi = now; }
        } else simT = shared.state.t;
        const s = shared.state;
        const theta = OMEGA_E * simT;
        earth.rotation.y = theta; // ECEF → ECI about the scene's y (= ECI z)

        const rxE = geodeticToEcef(s.lat, s.lon, 0);
        const rxLocal = v3(rxE);
        rxMarker.position.copy(rxLocal);
        horizon.position.copy(rxLocal.clone().multiplyScalar(1.002));
        horizon.lookAt(rxLocal.clone().multiplyScalar(2));
        const rxWorld = rxLocal.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), theta);

        const vis = new Set(visibleSats({ ...s, t: simT }).map((v) => v.prn));
        const pos = losGeo.attributes.position.array;
        let k = 0;
        SATS.forEach((sat, i) => {
            const p = v3(satEci(sat, simT));
            satObjs[i].g.position.copy(p);
            const on = vis.has(sat.prn);
            satObjs[i].glow.material.opacity = on ? 1 : 0.35;
            satObjs[i].body.scale.setScalar(on ? 1.3 : 0.8);
            if (on && st.showLos) {
                pos.set([rxWorld.x, rxWorld.y, rxWorld.z, p.x, p.y, p.z], k * 6);
                k++;
            }
        });
        losGeo.setDrawRange(0, k * 2);
        losGeo.attributes.position.needsUpdate = true;
        if (now - lastOut > 300) {
            lastOut = now;
            const D = shared.state.dop;
            out.innerHTML = `<div class="kv"><span>Satellites above ${s.mask}° mask</span><b class="c-yel">${vis.size}</b></div>
              <div class="kv"><span>PDOP / HDOP / VDOP</span><b>${D ? `${D.PDOP.toFixed(2)} / ${D.HDOP.toFixed(2)} / ${D.VDOP.toFixed(2)}` : '—'}</b></div>
              <div class="kv"><span>Orbit</span><b>a = ${(GPS_A / 1e3).toFixed(0)} km · i = ${(GPS_INC * 180 / Math.PI).toFixed(0)}°</b></div>
              <div class="kv"><span>Sim time</span><b>${String(Math.floor((simT % 86400) / 3600)).padStart(2, '0')}:${String(Math.floor(simT / 60) % 60).padStart(2, '0')}</b></div>`;
        }
        controls.update();
        renderer.render(scene, camera);
    });
    shared.on((s, patch, src) => { if (src !== 'hero' && 't' in patch) simT = s.t; refreshDop(); });
    refreshDop();
}
