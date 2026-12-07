// Shared helpers for the interactive Three.js pages.

// Map lil-gui's theme variables onto the site's design tokens so the panel follows light/dark mode.
export function applyGuiTheme(gui) {
    gui.domElement.classList.add('site-gui');
    gui.domElement.style.width = '100%';
}

// Calls fn(width, height) whenever the element's box changes size.
export function onResize(el, fn) {
    const run = () => fn(Math.max(el.clientWidth, 1), Math.max(el.clientHeight, 1));
    run();
    if (window.ResizeObserver) new ResizeObserver(run).observe(el);
    else window.addEventListener('resize', run);
}

// Soft radial texture used for glows and round star points.
let glowTex;
export function makeGlowTexture(THREE) {
    if (glowTex) return glowTex;
    const size = 128;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.6, 'rgba(255,255,255,0.12)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    glowTex = new THREE.CanvasTexture(c);
    glowTex.colorSpace = THREE.SRGBColorSpace;
    return glowTex;
}

// A sphere of faint, round, slightly colored stars.
export function makeStarfield(THREE, count = 1500, radius = 300) {
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const tint = [[1, 1, 1], [0.8, 0.88, 1], [1, 0.92, 0.82]];
    for (let k = 0; k < count; k++) {
        const u = Math.random() * 2 - 1;
        const t = Math.random() * Math.PI * 2;
        const r = radius * (0.85 + Math.random() * 0.15);
        const s = Math.sqrt(1 - u * u);
        pos.set([r * s * Math.cos(t), r * s * Math.sin(t), r * u], k * 3);
        const b = 0.35 + Math.pow(Math.random(), 3) * 0.65;
        const c = tint[k % 3];
        col.set([c[0] * b, c[1] * b, c[2] * b], k * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = new THREE.PointsMaterial({
        size: 2.2,
        sizeAttenuation: false,
        map: makeGlowTexture(THREE),
        vertexColors: true,
        transparent: true,
        depthWrite: false,
    });
    const pts = new THREE.Points(g, m);
    pts.renderOrder = -10;
    return pts;
}
