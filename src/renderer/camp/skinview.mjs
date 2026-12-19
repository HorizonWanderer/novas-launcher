// The turnable 3D figure on the Skin page: one camper, the same jointed body as round the fire,
// on a little stage of its own. It only draws while the page is open.
import * as THREE from '../../../node_modules/three/build/three.module.js';
import { Camper } from './people.mjs';

const canvas = document.getElementById('skinCanvas');
const still = matchMedia('(prefers-reduced-motion: reduce)');
let renderer, scene, camera, camper, raf = 0, turn = 0.45, drag = null, clock = 0, last = 0, wanted = null;

function setup() {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.shadowMap.enabled = true;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
  camera.position.set(0, 1.25, 4.6);
  camera.lookAt(0, 0.95, 0);

  scene.add(new THREE.HemisphereLight('#dfe9ff', '#3b4a32', 1.5));
  const key = new THREE.DirectionalLight('#fff1d6', 2.2);
  key.position.set(2, 3.5, 3);
  key.castShadow = true;
  scene.add(key);
  const rim = new THREE.DirectionalLight('#9fd0ff', 1.1); // picks the figure out from behind
  rim.position.set(-3, 2, -2.5);
  scene.add(rim);

  const floor = new THREE.Mesh(new THREE.CircleGeometry(0.85, 48), new THREE.ShadowMaterial({ opacity: 0.35 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  camper = new Camper(() => {});
  camper.idle = 1; // stands relaxed
  scene.add(camper.group);
}

function draw(now = performance.now()) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h || !camper?.mesh) return;
  const ratio = Math.min(2, devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  if (!still.matches) clock += Math.min(0.1, (now - (last || now)) / 1000);
  last = now;
  camper.pose(clock);
  camper.group.rotation.y = turn;
  renderer.render(scene, camera);
}

const visible = () => !document.hidden && canvas.offsetParent !== null;
function loop(now) {
  raf = 0;
  if (!visible()) return;
  draw(now);
  if (!still.matches) raf = requestAnimationFrame(loop);
}
function wake() {
  if (raf || !camper || !visible()) return;
  last = 0;
  raf = requestAnimationFrame(loop);
}

function load(url) {
  return new Promise((done, fail) => {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = fail;
    img.src = url;
  });
}

async function show(url, slim) {
  wanted = url;
  if (!url) { canvas.hidden = true; return; }
  try {
    if (!renderer) setup();
    const image = await load(url);
    if (wanted !== url) return; // a newer skin was picked while this one loaded
    camper.wear(image, slim);
    canvas.hidden = false;
    wake();
    if (still.matches) requestAnimationFrame(() => draw());
  } catch (e) {
    console.warn('Skin preview:', e);
    canvas.hidden = true;
    dispatchEvent(new CustomEvent('skinview:failed'));
  }
}

canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, turn }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', e => {
  if (!drag) return;
  turn = drag.turn + (e.clientX - drag.x) * 0.012;
  if (still.matches) draw();
});
canvas.addEventListener('pointerup', () => { drag = null; });
canvas.addEventListener('pointercancel', () => { drag = null; });
canvas.addEventListener('keydown', e => {
  const by = e.key === 'ArrowLeft' ? -0.3 : e.key === 'ArrowRight' ? 0.3 : 0;
  if (!by) return;
  e.preventDefault();
  turn += by;
  if (still.matches) draw();
});
document.addEventListener('visibilitychange', wake);
new ResizeObserver(() => { wake(); if (still.matches) draw(); }).observe(canvas.parentElement);

window.skinView = { show, wake };
dispatchEvent(new CustomEvent('skinview:ready'));
