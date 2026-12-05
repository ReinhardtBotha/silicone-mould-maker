import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { defaultParams, MouldParams, MouldResult } from './core/mould';
import { parseSTL, writeSTL } from './core/stl';
import type { Mesh } from './core/marching';
import MouldWorker from './worker?worker';

// ---------------------------------------------------------------- parameters UI
type NumKey = { [K in keyof MouldParams]: MouldParams[K] extends number ? K : never }[keyof MouldParams];
type BoolKey = { [K in keyof MouldParams]: MouldParams[K] extends boolean ? K : never }[keyof MouldParams];
interface NumDef { key: NumKey; label: string; min: number; max: number; step: number; unit?: string; tip: string }
interface BoolDef { key: BoolKey; label: string; tip: string }
interface SelectDef { key: 'joints' | 'seam'; label: string; tip: string; options: [string, string][]; select: true }
type Def = NumDef | BoolDef | SelectDef | 'split';

const basic: Def[] = [
  { key: 'siliconeThickness', label: 'Silicone thickness', min: 2, max: 20, step: 0.5, unit: 'mm', tip: 'Gap between the master and the shell, filled with silicone.' },
  { key: 'wallThickness', label: 'Shell wall', min: 1.2, max: 6, step: 0.2, unit: 'mm', tip: 'Thickness of the printed shell.' },
  { key: 'smoothing', label: 'Shape smoothing', min: 0, max: 25, step: 1, unit: 'mm', tip: 'Bridges gaps and concave detail so the shell is simpler. 0 follows the model as closely as possible (least silicone).' },
  'split',
  { key: 'splitOffset', label: 'Split offset', min: -100, max: 100, step: 0.5, unit: 'mm', tip: 'Moves the split plane away from the model centre.' },
  { key: 'resolution', label: 'Quality', min: 80, max: 500, step: 10, tip: 'Grid cells along the longest side. Higher = smoother but slower; memory grows with the cube of this (170 ≈ a few hundred MB, 400+ can need several GB).' },
  { key: 'siliconeDensity', label: 'Silicone density', min: 0.9, max: 1.6, step: 0.01, unit: 'g/ml', tip: 'Density of your mixed silicone (on its datasheet as specific gravity). Most mould-making silicones are 1.07–1.20.' },
];
const advanced: Def[] = [
  {
    key: 'joints', label: 'Halves joined by', select: true,
    tip: 'Alignment pins: sockets in both halves plus loose pins; hold the halves together with external clamps. Bolts: holes straight through both flanges.',
    options: [['pins', 'Alignment pins + clamps'], ['bolts', 'Bolts'], ['none', 'Nothing (clamps only)']],
  },
  { key: 'pinDiameter', label: 'Pin Ø', min: 1.5, max: 10, step: 0.1, unit: 'mm', tip: 'Diameter of the alignment pins. Use the printed pins, or metal dowels / filament offcuts of this diameter.' },
  { key: 'pinDepth', label: 'Socket depth', min: 1, max: 10, step: 0.5, unit: 'mm', tip: 'Depth of the pin socket in each half (capped at flange thickness − 0.8 mm).' },
  { key: 'pinClearance', label: 'Pin clearance', min: 0, max: 0.6, step: 0.05, unit: 'mm', tip: 'Extra radius on the sockets so the pins slide in. Increase if your printer prints holes tight.' },
  { key: 'boltDiameter', label: 'Bolt hole Ø', min: 2, max: 8, step: 0.1, unit: 'mm', tip: '3.4 mm suits M3 bolts.' },
  { key: 'jointSpacing', label: 'Pin / bolt spacing', min: 10, max: 120, step: 1, unit: 'mm', tip: 'Minimum distance between pins or bolts.' },
  { key: 'flangeWidth', label: 'Flange width', min: 4, max: 25, step: 0.5, unit: 'mm', tip: 'How far the flange sticks out from the shell (clamping / joint surface).' },
  { key: 'flangeThickness', label: 'Flange thickness', min: 2, max: 10, step: 0.5, unit: 'mm', tip: 'Thickness of each flange half.' },
  { key: 'pourDiameter', label: 'Pour hole Ø', min: 4, max: 30, step: 0.5, unit: 'mm', tip: 'Placed automatically at the highest point of the cavity.' },
  { key: 'funnelHeight', label: 'Funnel height', min: 0, max: 40, step: 1, unit: 'mm', tip: 'Flared funnel above the pour hole (0 = just a hole).' },
  { key: 'vents', label: 'Auto vents', tip: 'Drill vent holes above every pocket where air would be trapped.' },
  { key: 'ventDiameter', label: 'Vent Ø', min: 1, max: 6, step: 0.1, unit: 'mm', tip: 'Diameter of the air vents.' },
  { key: 'ventMinPocket', label: 'Min air pocket', min: 0.3, max: 10, step: 0.1, unit: 'mm', tip: 'Ignore air pockets shallower than this.' },
  {
    key: 'seam', label: 'Side seam seal', select: true,
    tip: 'Tongue & groove: a rib on half A fits a groove in half B (no extra parts; halves print standing on their lip). Gasket: channel in both faces + separate TPU strip or O-ring cord. Flat: plain faces.',
    options: [['tongue', 'Tongue & groove'], ['gasket', 'Gasket channel'], ['flat', 'Flat (no seal)']],
  },
  { key: 'sealWidth', label: 'Tongue / gasket width', min: 0.8, max: 5, step: 0.1, unit: 'mm', tip: 'Width of the tongue (or of the gasket strip).' },
  { key: 'sealDepth', label: 'Tongue height', min: 0.6, max: 4, step: 0.1, unit: 'mm', tip: 'How far the tongue sticks out (gasket: total channel depth; the gasket is 0.4 mm thicker so it gets squeezed).' },
  { key: 'sealClearance', label: 'Groove clearance', min: 0, max: 0.6, step: 0.05, unit: 'mm', tip: 'Extra room per side in the groove. Raise it if the tongue is too tight on your printer.' },
  { key: 'lipWidth', label: 'Bottom lip width', min: 0, max: 30, step: 0.5, unit: 'mm', tip: 'Outward lip at the bottom of each half. It sits on the base plate and is where you clamp the halves to the base. 0 = no lip.' },
  { key: 'lipThickness', label: 'Bottom lip thickness', min: 1, max: 8, step: 0.5, unit: 'mm', tip: 'Thickness of the bottom lip.' },
  { key: 'basePegs', label: 'Base pegs', tip: 'Pegs on the base plate that drop into holes in the bottom lip to line the shell up with the base.' },
  { key: 'pegDiameter', label: 'Peg Ø', min: 2, max: 8, step: 0.1, unit: 'mm', tip: 'Diameter of the base pegs (holes in the lip are 0.4 mm bigger).' },
  { key: 'baseWithMaster', label: 'Print master with base', tip: 'Fuse the master to the base plate in one STL so it sits exactly in place for the halves. Off = separate base with a footprint pocket to glue the master into.' },
  { key: 'baseLabel', label: 'Engrave grams under base', tip: 'Engrave "SILICONE" and the silicone needed (in grams) into the underside of the base plate, mirrored so it reads when the plate is turned over.' },
  { key: 'baseBossHeight', label: 'Base platform height', min: 0, max: 10, step: 0.5, unit: 'mm', tip: 'Raised platform the master sits on. The shell walls wrap around it, which seals the bottom of the mould.' },
  { key: 'bossClearance', label: 'Platform clearance', min: 0, max: 0.8, step: 0.05, unit: 'mm', tip: 'Gap between the platform and the shell wall. Smaller = tighter seal.' },
  { key: 'baseThickness', label: 'Base thickness', min: 1.5, max: 10, step: 0.5, unit: 'mm', tip: 'Thickness of the base plate under the lip.' },
  { key: 'baseMargin', label: 'Base margin', min: 0, max: 20, step: 0.5, unit: 'mm', tip: 'How far the base plate extends beyond the bottom lip.' },
  { key: 'printUpright', label: 'Print halves upright', tip: 'Export halves standing on their bottom lip (needs supports under the top of the shell). Off = lying on the split face (no supports, not possible for the tongue half).' },
];

const params: MouldParams = { ...defaultParams };
try {
  Object.assign(params, JSON.parse(localStorage.getItem('mould-params') ?? '{}'));
} catch { /* ignore */ }
for (const k of Object.keys(params)) if (!(k in defaultParams)) delete (params as unknown as Record<string, unknown>)[k];
if (!['pins', 'bolts', 'none'].includes(params.joints)) params.joints = defaultParams.joints;
if (!['tongue', 'gasket', 'flat'].includes(params.seam)) params.seam = defaultParams.seam;
const saveParams = () => { try { localStorage.setItem('mould-params', JSON.stringify(params)); } catch { /* ignore */ } };

function renderParams(host: HTMLElement, defs: Def[]) {
  for (const d of defs) {
    const row = document.createElement('label');
    row.className = 'param';
    if (d === 'split') {
      row.innerHTML = `<span title="Plane the shell is cut along">Split plane</span>
        <select><option value="x">YZ plane (left / right)</option><option value="y">XZ plane (front / back)</option></select>`;
      const sel = row.querySelector('select')!;
      sel.value = params.splitAxis;
      sel.onchange = () => { params.splitAxis = sel.value as 'x' | 'y'; saveParams(); updateSplitPreview(); };
    } else if ('select' in d) {
      row.innerHTML = `<span title="${d.tip}">${d.label}</span><select>${d.options.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>`;
      const sel = row.querySelector('select')!;
      sel.value = params[d.key];
      sel.onchange = () => { (params[d.key] as string) = sel.value; saveParams(); updateJointRows(); };
    } else if ('min' in d) {
      row.innerHTML = `<span title="${d.tip}">${d.label}</span><input type="number" min="${d.min}" max="${d.max}" step="${d.step}" value="${params[d.key]}" /><em>${d.unit ?? ''}</em>`;
      const inp = row.querySelector('input')!;
      inp.oninput = () => {
        const v = parseFloat(inp.value);
        if (!isNaN(v)) { params[d.key] = v; saveParams(); if (d.key === 'splitOffset') updateSplitPreview(); updateJointRows(); }
      };
    } else {
      row.innerHTML = `<span title="${d.tip}">${d.label}</span><input type="checkbox" ${params[d.key] ? 'checked' : ''} />`;
      const inp = row.querySelector('input')!;
      inp.onchange = () => { params[d.key] = inp.checked; saveParams(); updateJointRows(); };
    }
    if (d !== 'split') row.dataset.key = d.key;
    host.appendChild(row);
  }
}
/** Only show the pin or bolt settings that apply to the selected joint type. */
function updateJointRows() {
  const show: Record<string, boolean> = {
    pinDiameter: params.joints === 'pins', pinDepth: params.joints === 'pins', pinClearance: params.joints === 'pins',
    boltDiameter: params.joints === 'bolts', jointSpacing: params.joints !== 'none',
    sealWidth: params.seam !== 'flat', sealDepth: params.seam !== 'flat', sealClearance: params.seam !== 'flat',
    lipThickness: params.lipWidth > 0, basePegs: params.lipWidth > 0, pegDiameter: params.lipWidth > 0 && params.basePegs,
    bossClearance: params.baseBossHeight > 0,
  };
  for (const [k, v] of Object.entries(show))
    document.querySelector<HTMLElement>(`[data-key="${k}"]`)?.classList.toggle('hidden', !v);
}
renderParams(document.getElementById('params')!, basic);
renderParams(document.getElementById('advParams')!, advanced);
updateJointRows();
document.getElementById('resetParams')!.onclick = () => {
  // Settings are remembered between visits; this clears them (handy when a feature seems to have vanished).
  try { localStorage.removeItem('mould-params'); } catch { /* ignore */ }
  location.reload();
};

// ---------------------------------------------------------------- viewer
THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
const view = document.getElementById('view')!;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
view.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1d2026);
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 5000);
camera.position.set(160, -220, 140);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xffffff, 0x404050, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(1, -1.5, 2);
camera.add(sun);
scene.add(camera);
const gridHelper = new THREE.GridHelper(400, 40, 0x3a3f4a, 0x2a2e36);
gridHelper.rotation.x = Math.PI / 2;
scene.add(gridHelper);

function resize() {
  const r = view.getBoundingClientRect();
  renderer.setSize(r.width, r.height, false);
  renderer.domElement.style.width = r.width + 'px';
  renderer.domElement.style.height = r.height + 'px';
  camera.aspect = r.width / Math.max(1, r.height);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(view);
resize();
renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });

const mat = (color: number, opts: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.05, side: THREE.DoubleSide, ...opts });

function toGeometry(positions: Float32Array, index?: Uint32Array, crease = false) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (index) geo.setIndex(new THREE.BufferAttribute(index, 1));
  // Mould parts: keep edges sharper than 40° crisp, so small features like the tongue, groove and
  // sockets stay visible at high quality (smooth normals blur them into hairlines on fine meshes).
  if (crease) return toCreasedNormals(geo, (40 * Math.PI) / 180);
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------- model state
let rawTris: Float32Array | null = null; // as loaded
let tris: Float32Array | null = null; // oriented, scaled, sitting on z = 0, centred in xy
let modelName = 'model';
const rotation = new THREE.Matrix4();
let modelMesh: THREE.Mesh | null = null;
let splitPlane: THREE.Mesh | null = null;
let result: MouldResult | null = null;
const resultGroup = new THREE.Group();
scene.add(resultGroup);
const parts: Record<'halfA' | 'halfB' | 'base' | 'gasket', THREE.Mesh | null> = { halfA: null, halfB: null, base: null, gasket: null };

function bounds(t: Float32Array) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i += 3)
    for (let a = 0; a < 3; a++) {
      if (t[i + a] < min[a]) min[a] = t[i + a];
      if (t[i + a] > max[a]) max[a] = t[i + a];
    }
  return { min, max };
}

function rebuildModel() {
  if (!rawTris) return;
  const scale = parseFloat((document.getElementById('scale') as HTMLInputElement).value) || 1;
  const m = new THREE.Matrix4().makeScale(scale, scale, scale).premultiply(rotation);
  const out = new Float32Array(rawTris.length);
  const v = new THREE.Vector3();
  for (let i = 0; i < rawTris.length; i += 3) {
    v.set(rawTris[i], rawTris[i + 1], rawTris[i + 2]).applyMatrix4(m);
    out[i] = v.x; out[i + 1] = v.y; out[i + 2] = v.z;
  }
  // Scaling by a negative determinant would flip winding; rotations + uniform scale never do.
  const { min, max } = bounds(out);
  const cx = (min[0] + max[0]) / 2, cy = (min[1] + max[1]) / 2;
  for (let i = 0; i < out.length; i += 3) { out[i] -= cx; out[i + 1] -= cy; out[i + 2] -= min[2]; }
  tris = out;
  clearResult();
  if (modelMesh) { scene.remove(modelMesh); modelMesh.geometry.dispose(); }
  modelMesh = new THREE.Mesh(toGeometry(tris), mat(0xe0b070, { roughness: 0.5 }));
  scene.add(modelMesh);
  const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  document.getElementById('modelInfo')!.innerHTML =
    `<b>${modelName}</b><br>${(tris.length / 9).toLocaleString()} triangles · ${size.map((s) => s.toFixed(1)).join(' × ')} mm`;
  if (Math.max(...size) < 10) document.getElementById('modelInfo')!.innerHTML += '<br><span class="warn">Very small — is the model in inches or metres? Adjust the scale.</span>';
  (document.getElementById('generate') as HTMLButtonElement).disabled = false;
  document.getElementById('empty')?.remove();
  updateSplitPreview();
  frame(size);
}

function frame(size: number[]) {
  const r = Math.max(...size) * 1.1 + 40;
  controls.target.set(0, 0, size[2] / 2);
  camera.position.set(r * 1.2, -r * 1.7, size[2] / 2 + r * 0.9);
  controls.update();
}

function updateSplitPreview() {
  if (splitPlane) { scene.remove(splitPlane); splitPlane.geometry.dispose(); splitPlane = null; }
  if (!tris || result) return;
  const { min, max } = bounds(tris);
  const pad = params.siliconeThickness + params.wallThickness + params.flangeWidth;
  const w = (params.splitAxis === 'x' ? max[1] - min[1] : max[0] - min[0]) + 2 * pad;
  const hgt = max[2] - min[2] + pad;
  splitPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(w, hgt),
    new THREE.MeshBasicMaterial({ color: 0x5aa9ff, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false }),
  );
  splitPlane.rotation.x = Math.PI / 2;
  if (params.splitAxis === 'x') splitPlane.rotation.y = Math.PI / 2;
  const off = params.splitOffset + (params.splitAxis === 'x' ? (min[0] + max[0]) / 2 : (min[1] + max[1]) / 2);
  splitPlane.position.set(params.splitAxis === 'x' ? off : 0, params.splitAxis === 'y' ? off : 0, hgt / 2);
  scene.add(splitPlane);
}

function clearResult() {
  result = null;
  for (const c of [...resultGroup.children]) {
    resultGroup.remove(c);
    if (c instanceof THREE.Mesh) c.geometry.dispose();
  }
  parts.halfA = parts.halfB = parts.base = parts.gasket = null;
  gridHelper.position.z = 0;
  document.getElementById('results')!.classList.add('hidden');
}

async function loadFile(file: File) {
  modelName = file.name.replace(/\.stl$/i, '');
  rawTris = parseSTL(await file.arrayBuffer());
  if (rawTris.length === 0) { alert('Could not read any triangles from this file.'); return; }
  resetRotation();
  rebuildModel();
}

const fileInput = document.getElementById('file') as HTMLInputElement;
fileInput.onchange = () => { if (fileInput.files?.[0]) loadFile(fileInput.files[0]); };
const drop = document.getElementById('drop')!;
for (const el of [drop, view]) {
  el.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  el.addEventListener('dragleave', () => drop.classList.remove('over'));
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    const f = (e as DragEvent).dataTransfer?.files[0];
    if (f) loadFile(f);
  });
}
// Rotation: angles about the world X, then Y, then Z axes (degrees, 0.5° steps); the 90° buttons add to them.
const rotInputs = (['x', 'y', 'z'] as const).map((a) => document.getElementById(`rot${a.toUpperCase()}`) as HTMLInputElement);
function applyRotation() {
  const [ax, ay, az] = rotInputs.map((el) => ((parseFloat(el.value) || 0) * Math.PI) / 180);
  rotation.makeRotationFromEuler(new THREE.Euler(ax, ay, az, 'ZYX'));
  rebuildModel();
}
function resetRotation() {
  for (const el of rotInputs) el.value = '0';
  rotation.identity();
}
for (const el of rotInputs) el.oninput = applyRotation;
document.querySelectorAll<HTMLButtonElement>('[data-rot]').forEach((b) => {
  b.onclick = () => {
    const el = rotInputs['xyz'.indexOf(b.dataset.rot!)];
    let v = ((parseFloat(el.value) || 0) + 90) % 360;
    if (v > 180) v -= 360;
    el.value = String(v);
    applyRotation();
  };
});
document.getElementById('rotReset')!.onclick = () => { resetRotation(); rebuildModel(); };
(document.getElementById('scale') as HTMLInputElement).onchange = rebuildModel;
document.getElementById('inch')!.onclick = () => {
  (document.getElementById('scale') as HTMLInputElement).value = '25.4';
  rebuildModel();
};

// ---------------------------------------------------------------- worker
let worker: Worker | null = null;
const progressEl = document.getElementById('progress')!;
const genBtn = document.getElementById('generate') as HTMLButtonElement;

function newWorker() {
  worker?.terminate();
  worker = new MouldWorker();
  worker.onerror = (ev) => {
    // Usually the worker ran out of memory (very high quality setting).
    genBtn.disabled = false;
    genBtn.textContent = 'Generate mould';
    progressEl.classList.add('hidden');
    alert('Mould generation stopped unexpectedly' + (ev.message ? ` (${ev.message})` : '') + '. This usually means the browser ran out of memory — try a lower quality setting.');
    newWorker();
  };
  worker.onmessage = (ev) => {
    const msg = ev.data;
    if (msg.type === 'demo') {
      rawTris = msg.tris;
      modelName = 'Demo teddy';
      resetRotation();
      rebuildModel();
    } else if (msg.type === 'progress') {
      progressEl.classList.remove('hidden');
      (progressEl.firstElementChild as HTMLElement).style.width = `${msg.fraction * 100}%`;
      progressEl.querySelector('span')!.textContent = msg.stage;
    } else if (msg.type === 'result') {
      genBtn.disabled = false;
      genBtn.textContent = 'Generate mould';
      progressEl.classList.add('hidden');
      showResult(msg.result);
    } else if (msg.type === 'error') {
      genBtn.disabled = false;
      genBtn.textContent = 'Generate mould';
      progressEl.classList.add('hidden');
      alert('Mould generation failed: ' + msg.message);
    }
  };
}
newWorker();

document.getElementById('demo')!.onclick = () => worker!.postMessage({ type: 'demo' });

genBtn.onclick = () => {
  if (!tris) return;
  genBtn.disabled = true;
  genBtn.textContent = 'Working…';
  clearResult();
  const copy = tris.slice();
  worker!.postMessage({ type: 'generate', tris: copy, params: { ...params } }, [copy.buffer]);
};

// ---------------------------------------------------------------- results
function showResult(res: MouldResult) {
  clearResult();
  result = res;
  if (splitPlane) { scene.remove(splitPlane); splitPlane = null; }
  const colors = { halfA: 0x4f9dde, halfB: 0x58c48a, base: 0x9aa3b5 };
  for (const k of ['halfA', 'halfB', 'base'] as const) {
    const m = new THREE.Mesh(toGeometry(res[k].positions, res[k].index, true), mat(colors[k], k === 'base' ? {} : { transparent: true, opacity: 0.92 }));
    parts[k] = m;
    resultGroup.add(m);
  }
  if (res.gasket) {
    // The gasket is generated flat (x = along the seam, y = height, z = thickness); show it in the seam.
    const src = res.gasket.positions, p = new Float32Array(src.length);
    for (let i = 0; i < src.length; i += 3) {
      const s = res.splitPos + src[i + 2] - res.gasketThickness / 2;
      if (res.splitAxis === 'x') { p[i] = s; p[i + 1] = src[i]; } else { p[i] = src[i]; p[i + 1] = s; }
      p[i + 2] = src[i + 1];
    }
    parts.gasket = new THREE.Mesh(toGeometry(p, res.gasket.index), mat(0xf08a3c));
    resultGroup.add(parts.gasket);
  }
  // Drop the floor grid to the underside of the base plate so it doesn't show through the plate.
  baseMinZ = 0;
  for (let i = 2; i < res.base.positions.length; i += 3) baseMinZ = Math.min(baseMinZ, res.base.positions[i]);
  const markerGeo = new THREE.SphereGeometry(1.6, 16, 12);
  const pourMarker = new THREE.Mesh(markerGeo, new THREE.MeshBasicMaterial({ color: 0xffd34d }));
  pourMarker.position.set(res.pour.x, res.pour.y, res.pour.z);
  resultGroup.add(pourMarker);
  for (const t of res.traps) {
    const mk = new THREE.Mesh(markerGeo, new THREE.MeshBasicMaterial({ color: t.vented ? 0x7be0ff : 0xff5a5a }));
    mk.position.set(t.x, t.y, t.z);
    resultGroup.add(mk);
  }
  const s = res.stats;
  const saving = s.boxSiliconeVolumeMl > 0 ? (1 - s.siliconeVolumeMl / s.boxSiliconeVolumeMl) * 100 : 0;
  document.getElementById('stats')!.innerHTML = `
    <div class="kpis">
      <div><b>${s.siliconeGrams.toFixed(0)} g</b><span>silicone needed (${s.siliconeVolumeMl.toFixed(0)} ml). Mix ≈${Math.ceil(s.siliconeGrams * 1.1)} g to allow ~10% for waste.</span></div>
      <div><b>${saving.toFixed(0)}%</b><span>less than a box mould (${s.boxSiliconeVolumeMl.toFixed(0)} ml)</span></div>
      <div><b>${s.modelVolumeMl.toFixed(0)} ml</b><span>resin per cast</span></div>
      <div><b>${s.shellVolumeCm3.toFixed(0)} cm³</b><span>plastic to print</span></div>
    </div>
    <p class="${res.seamNote.includes('NOT') ? 'warn' : 'seamnote'}">${res.seamNote}</p>
    <small>${jointText(res)} · voxel ${s.voxelSize.toFixed(2)} mm · ${(s.millis / 1000).toFixed(1)} s</small>`;
  const vented = res.traps.filter((t) => t.vented).length;
  const blocked = res.traps.filter((t) => !t.vented);
  let html = `<p class="legend"><i style="background:#ffd34d"></i> pour funnel`;
  if (vented) html += ` · <i style="background:#7be0ff"></i> ${vented} air vent${vented > 1 ? 's' : ''} added`;
  html += '</p>';
  if (blocked.length) {
    html += `<div class="warnbox"><b>${blocked.length} air pocket${blocked.length > 1 ? 's' : ''} can't be vented</b> (red):<ul>${[...new Set(blocked.map((b) => b.reason))]
      .map((r) => `<li>${r}</li>`).join('')}</ul>Brush a thin coat of silicone onto those areas first, or rotate the model.</div>`;
  }
  document.getElementById('trapList')!.innerHTML = html;
  document.querySelector<HTMLElement>('[data-dl="pins"]')!.classList.toggle('hidden', !res.pins);
  document.querySelector<HTMLElement>('[data-dl="gasket"]')!.classList.toggle('hidden', !res.gasket);
  document.getElementById('showGasketLabel')!.classList.toggle('hidden', !res.gasket);
  document.getElementById('printHint')!.textContent = res.printUpright
    ? 'Halves are exported standing on their bottom lip (add supports under the top of the shell).'
    : res.seam === 'tongue'
      ? 'Half B is exported lying on its split face; half A (with the tongue) stands on its bottom lip.'
      : 'Halves are exported lying on their flat split face, ready to print.';
  document.querySelector<HTMLElement>('[data-dl="base"]')!.textContent = res.baseWithMaster ? 'Base + master .stl' : 'Base plate .stl';
  document.getElementById('baseHint')!.textContent =
    (res.baseWithMaster
      ? 'The base and master come as one STL, so the master sits exactly where the halves expect it. They overlap by a hidden fraction of a millimetre, which the slicer merges. '
      : 'Glue the master into the footprint pocket on the base platform. ') +
    (res.baseLabel ? `The underside of the base is engraved “${res.baseLabel}”.` : '');
  document.getElementById('results')!.classList.remove('hidden');
  applyVisibility();
}

function jointText(res: MouldResult) {
  const n = res.joints.length;
  if (res.jointType === 'none') return 'no pins or bolts';
  if (res.jointType === 'pins') return `${n} alignment pin${n === 1 ? '' : 's'}`;
  return `${n} bolt hole${n === 1 ? '' : 's'}`;
}

let baseMinZ = 0;
const explode = document.getElementById('explode') as HTMLInputElement;
function applyVisibility() {
  if (!result) return;
  const e = parseFloat(explode.value) * 60;
  const dir = result.splitAxis === 'x' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  parts.halfA?.position.copy(dir.clone().multiplyScalar(-e));
  parts.halfB?.position.copy(dir.clone().multiplyScalar(e));
  parts.base?.position.set(0, 0, -e * 0.5);
  gridHelper.position.z = baseMinZ - e * 0.5 - 0.05;
  const chk = (id: string) => (document.getElementById(id) as HTMLInputElement).checked;
  if (modelMesh) modelMesh.visible = chk('showModel');
  if (parts.halfA) parts.halfA.visible = chk('showA');
  if (parts.halfB) parts.halfB.visible = chk('showB');
  if (parts.base) parts.base.visible = chk('showBase');
  if (parts.gasket) parts.gasket.visible = chk('showGasket');
}
explode.oninput = applyVisibility;
for (const id of ['showModel', 'showA', 'showB', 'showBase', 'showGasket']) document.getElementById(id)!.onchange = applyVisibility;

// ---------------------------------------------------------------- export
/** Rotates a shell half so its flat split face lies on the print bed (z = 0). */
function orientForPrint(m: Mesh, which: 'halfA' | 'halfB' | 'base', res: MouldResult): Mesh {
  const p = new Float32Array(m.positions);
  const mtx = new THREE.Matrix4();
  const flat = !res.printUpright && !(which === 'halfA' && res.seam === 'tongue');
  if (which !== 'base' && flat) {
    // Half A's split face points along +axis, half B's along -axis; turn that normal to -Z.
    const sgn = which === 'halfA' ? 1 : -1;
    if (res.splitAxis === 'x') mtx.makeRotationY((sgn * Math.PI) / 2);
    else mtx.makeRotationX((-sgn * Math.PI) / 2);
  }
  const v = new THREE.Vector3();
  for (let i = 0; i < p.length; i += 3) {
    v.set(p[i], p[i + 1], p[i + 2]).applyMatrix4(mtx);
    p[i] = v.x; p[i + 1] = v.y; p[i + 2] = v.z;
  }
  const { min, max } = bounds(p);
  const cx = (min[0] + max[0]) / 2, cy = (min[1] + max[1]) / 2;
  for (let i = 0; i < p.length; i += 3) { p[i] -= cx; p[i + 1] -= cy; p[i + 2] -= min[2]; }
  return { positions: p, index: m.index };
}

function download(data: ArrayBuffer, name: string) {
  const url = URL.createObjectURL(new Blob([data], { type: 'model/stl' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

document.querySelectorAll<HTMLButtonElement>('[data-dl]').forEach((b) => {
  b.onclick = () => {
    const which = b.dataset.dl!;
    const safe = modelName.replace(/[^\w-]+/g, '_');
    if (which === 'master') {
      if (!tris) return;
      download(writeSTL(tris, Uint32Array.from({ length: tris.length / 3 }, (_, i) => i)), `${safe}_master.stl`);
      return;
    }
    if (!result) return;
    if (which === 'pins' || which === 'gasket') {
      const m = result[which];
      if (m) {
        const o = orientForPrint(m, 'base', result);
        download(writeSTL(o.positions, o.index), `${safe}_mould_${which}.stl`);
      }
      return;
    }
    const k = which as 'halfA' | 'halfB' | 'base';
    if (k === 'base' && result.baseWithMaster && tris) {
      // One STL holding the base and the master in place; they overlap slightly, so slicers merge them.
      const nb = result.base.positions.length;
      const pos = new Float32Array(nb + tris.length);
      pos.set(result.base.positions);
      pos.set(tris, nb);
      const idx = new Uint32Array(result.base.index.length + tris.length / 3);
      idx.set(result.base.index);
      for (let i = 0; i < tris.length / 3; i++) idx[result.base.index.length + i] = nb / 3 + i;
      const o = orientForPrint({ positions: pos, index: idx }, 'base', result);
      download(writeSTL(o.positions, o.index), `${safe}_mould_base_with_master.stl`);
      return;
    }
    download(writeSTL(...(Object.values(orientForPrint(result[k], k, result)) as [Float32Array, Uint32Array])), `${safe}_mould_${k}.stl`);
  };
});

// Expose a tiny hook for automated testing.
(window as unknown as { __mould: unknown }).__mould = { get result() { return result; }, camera, controls };
