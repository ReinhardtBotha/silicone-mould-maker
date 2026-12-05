import { edt3 } from './edt';
import { Grid, voxelize } from './grid';
import { Mesh, marchingCubes, signedVolume, taubinSmooth } from './marching';
import { segDistance, textSegments, textWidth } from './font';

export interface MouldParams {
  /** Silicone layer thickness between the master and the shell (mm). */
  siliconeThickness: number;
  /** Printed shell wall thickness (mm). */
  wallThickness: number;
  /** Bridges concave gaps smaller than ~2x this radius so the shell is simpler (mm). 0 = follow every detail. */
  smoothing: number;
  splitAxis: 'x' | 'y';
  /** Offset of the split plane from the model centre along the split axis (mm). */
  splitOffset: number;
  flangeWidth: number;
  flangeThickness: number;
  /** How the two halves are aligned / fastened. Pins = blind sockets in both halves + loose pins, clamp externally. */
  joints: 'pins' | 'bolts' | 'none';
  boltDiameter: number;
  pinDiameter: number;
  /** Depth of each pin socket (per half), limited to flange thickness - 0.8 mm. */
  pinDepth: number;
  /** Extra radius added to the sockets so pins slide in. */
  pinClearance: number;
  jointSpacing: number;
  pourDiameter: number;
  funnelHeight: number;
  vents: boolean;
  ventDiameter: number;
  /** Ignore air pockets shallower than this (mm). */
  ventMinPocket: number;
  baseThickness: number;
  /** How far the base plate sticks out beyond the bottom lip (mm). */
  baseMargin: number;
  /** Height of the raised platform the master sits on; the shell walls wrap around it (mm). */
  baseBossHeight: number;
  /** Gap between the platform and the shell's inner wall (mm). */
  bossClearance: number;
  /** Width of the outward lip at the bottom of each half, clamped to the base plate (mm). */
  lipWidth: number;
  lipThickness: number;
  /** Pegs on the base plate that fit holes in the bottom lip. */
  basePegs: boolean;
  pegDiameter: number;
  /** The master is printed fused to the base plate (no glue pocket; a small hidden overlap joins them). */
  baseWithMaster: boolean;
  /** Engrave "SILICONE / <grams> g" into the underside of the base plate. */
  baseLabel: boolean;
  /**
   * Seal along the split faces:
   *  tongue = rib on half A fitting a groove in half B (printed in one piece),
   *  gasket = channel in both faces + separate gasket strip, flat = plain faces.
   */
  seam: 'tongue' | 'gasket' | 'flat';
  /** Tongue / gasket width (mm). */
  sealWidth: number;
  /** Tongue height, or total channel depth for the gasket (mm). */
  sealDepth: number;
  /** Fit clearance per side for the groove (mm). */
  sealClearance: number;
  /** Export halves standing on their bottom lip (true) or lying on the split face (false; not possible for the tongue half). */
  printUpright: boolean;
  /** Grid cells along the longest side of the working volume. */
  resolution: number;
  /** Density of the mixed silicone (g/ml), used to report the silicone needed in grams. */
  siliconeDensity: number;
}

export const defaultParams: MouldParams = {
  siliconeThickness: 5,
  wallThickness: 2.4,
  smoothing: 6,
  splitAxis: 'x',
  splitOffset: 0,
  flangeWidth: 12,
  flangeThickness: 4,
  joints: 'pins',
  boltDiameter: 3.4,
  pinDiameter: 4,
  pinDepth: 3,
  pinClearance: 0.15,
  jointSpacing: 35,
  pourDiameter: 12,
  funnelHeight: 12,
  vents: true,
  ventDiameter: 3,
  ventMinPocket: 1.5,
  baseThickness: 3,
  baseMargin: 1.5,
  baseBossHeight: 3,
  bossClearance: 0.2,
  lipWidth: 12,
  lipThickness: 3,
  basePegs: true,
  pegDiameter: 4,
  baseWithMaster: true,
  baseLabel: true,
  seam: 'tongue',
  sealWidth: 2,
  sealDepth: 1.6,
  sealClearance: 0.2,
  printUpright: true,
  resolution: 170,
  siliconeDensity: 1.1,
};

export interface Point3 { x: number; y: number; z: number }
export interface Trap extends Point3 { depth: number; vented: boolean; reason?: string }

export interface MouldResult {
  halfA: Mesh;
  halfB: Mesh;
  base: Mesh;
  pour: Point3;
  traps: Trap[];
  /** Base peg positions (x, y), at the bottom lip. */
  pegs: { x: number; y: number }[];
  /** Bolt hole or pin socket centres on the split plane. */
  joints: Point3[];
  jointType: MouldParams['joints'];
  /** Loose alignment pins to print (only for joints = 'pins'). */
  pins: Mesh | null;
  /** Flat gasket strip for the split-face channel, laid out for printing (x = along seam, y = height, z = thickness). */
  gasket: Mesh | null;
  gasketThickness: number;
  seam: MouldParams['seam'];
  /** Human-readable summary of the side seam seal that was built, or why it was skipped. */
  seamNote: string;
  printUpright: boolean;
  /** Base plate was built to be printed together with the master (see MouldParams.baseWithMaster). */
  baseWithMaster: boolean;
  /** Text engraved under the base plate ('' if none fitted). */
  baseLabel: string;
  /** Bottom of the shell halves (underside of the lip) — they stand on this plane. */
  zBottom: number;
  splitAxis: 'x' | 'y';
  splitPos: number;
  z0: number;
  stats: {
    voxelSize: number;
    gridCells: number;
    modelVolumeMl: number;
    siliconeVolumeMl: number;
    siliconeGrams: number;
    boxSiliconeVolumeMl: number;
    shellVolumeCm3: number;
    millis: number;
  };
}

type Progress = (stage: string, fraction: number) => void;

export function generateMould(tris: Float32Array, P: MouldParams, progress: Progress = () => {}): MouldResult {
  const t0 = performance.now();
  if (tris.length < 9) throw new Error('The model has no triangles.');

  // ---- bounds & grid ---------------------------------------------------------------------------
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < tris.length; i += 3) {
    const x = tris[i], y = tris[i + 1], z = tris[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const g = P.siliconeThickness, w = P.wallThickness, R = Math.max(0, P.smoothing);
  const fw = P.flangeWidth, ft = P.flangeThickness;
  const z0 = minZ;

  const lateral = Math.max(g + w + Math.max(fw, P.lipWidth) + P.baseMargin + 1, g + R + w + 1);
  const top = Math.max(g + w + 3 + P.funnelHeight + w * 3 + 2, g + R + w + 1);
  const bossH = Math.max(0, P.baseBossHeight);
  const bottom = Math.max(P.baseThickness + bossH + 2, g + R + 1);
  const ext = Math.max(maxX - minX + 2 * lateral, maxY - minY + 2 * lateral, maxZ - minZ + top + bottom);
  const h = Math.max(0.25, ext / P.resolution);
  const pad = 3 * h;
  // Tiny irrational jitter keeps grid rays from hitting mesh vertices of axis-aligned models exactly.
  const grid: Grid = {
    h,
    ox: minX - lateral - pad + h * 0.0137,
    oy: minY - lateral - pad + h * 0.0291,
    oz: minZ - bottom - pad + h * 0.0419,
    nx: 0, ny: 0, nz: 0,
  };
  grid.nx = Math.ceil((maxX + lateral + pad - grid.ox) / h) + 1;
  grid.ny = Math.ceil((maxY + lateral + pad - grid.oy) / h) + 1;
  grid.nz = Math.ceil((maxZ + top + pad - grid.oz) / h) + 1;
  const { nx, ny, nz, ox, oy, oz } = grid;
  const N = nx * ny * nz, sy = nx, sz = nx * ny;
  // Roughly 22 bytes per grid cell are live at peak. Browsers usually can't give one worker much more than ~2-4 GB.
  const MAX_CELLS = 110e6;
  if (N > MAX_CELLS)
    throw new Error(
      `Quality ${P.resolution} needs a ${nx}×${ny}×${nz} grid (${(N / 1e6).toFixed(0)}M cells, ≈${((N * 22) / 1e9).toFixed(1)} GB of memory), ` +
      `which is more than a browser can handle. Try quality ${Math.floor(P.resolution * Math.cbrt(MAX_CELLS / N) / 10) * 10} or lower.`,
    );
  const kz0 = Math.max(0, Math.ceil((z0 - oz) / h));

  // ---- master classification & distance fields ------------------------------------------------
  progress('Voxelising model', 0.05);
  const inside = voxelize(tris, grid);

  progress('Distance field', 0.15);
  const phi = edt3(inside, nx, ny, nz); // squared voxel distances -> converted in place below
  for (let i = 0; i < N; i++) phi[i] = inside[i] ? 0 : Math.max(0, Math.sqrt(phi[i]) - 0.5) * h;

  // phi := signed offset distance of the silicone cavity boundary (cavity where phi <= 0).
  if (R > 0) {
    progress('Smoothing shell shape', 0.25);
    const outer = new Uint8Array(N);
    const lim = g + R;
    for (let i = 0; i < N; i++) outer[i] = phi[i] > lim ? 1 : 0;
    const E = edt3(outer, nx, ny, nz);
    for (let i = 0; i < N; i++) {
      const D = phi[i];
      phi[i] = D <= lim ? R - Math.max(0, Math.sqrt(E[i]) - 0.5) * h : D - g;
    }
  } else {
    for (let i = 0; i < N; i++) phi[i] -= g;
  }

  // Light separable [1 2 1] blur removes the voxel stair-stepping of the distance transform.
  progress('Smoothing distance field', 0.3);
  blur3(phi, nx, ny, nz, 2);

  // ---- split plane ------------------------------------------------------------------------------
  const sAxis = P.splitAxis === 'x' ? 0 : 1;
  const sp = (sAxis === 0 ? (minX + maxX) / 2 : (minY + maxY) / 2) + P.splitOffset;
  const inFlangeZone = (x: number, y: number) => Math.abs((sAxis === 0 ? x : y) - sp) <= ft;
  const bodySolidAt = (id: number, x: number, y: number) => {
    const f = phi[id];
    return f >= 0 && (f <= w || (inFlangeZone(x, y) && f <= w + fw));
  };

  // ---- cavity analysis: volume + air traps (merge tree over height) ----------------------------
  progress('Analysing air traps', 0.35);
  const cav = new Uint8Array(N);
  let cavCount = 0, modelCount = 0;
  for (let k = kz0; k < nz; k++)
    for (let q = k * sz, e = q + sz; q < e; q++) {
      if (inside[q]) modelCount++;
      else if (phi[q] <= 0) { cav[q] = 1; cavCount++; }
    }

  let parent = new Int32Array(N).fill(-1);
  let slotOf = new Int32Array(N).fill(-1);
  const birthK: number[] = [], birthId: number[] = [], sumI: number[] = [], sumJ: number[] = [], cnt: number[] = [];
  const deaths: { slot: number; depth: number }[] = [];
  const find = (a: number) => {
    let r = a;
    while (parent[r] !== r) r = parent[r];
    while (parent[a] !== r) { const n = parent[a]; parent[a] = r; a = n; }
    return r;
  };
  const merge = (ra: number, rb: number, k: number) => {
    if (ra === rb) return ra;
    const a = slotOf[ra], b = slotOf[rb];
    const aElder = birthK[a] > birthK[b] || (birthK[a] === birthK[b] && cnt[a] >= cnt[b]);
    const [er, yr, es, ys] = aElder ? [ra, rb, a, b] : [rb, ra, b, a];
    if (birthK[es] === k && birthK[ys] === k) { sumI[es] += sumI[ys]; sumJ[es] += sumJ[ys]; cnt[es] += cnt[ys]; }
    else deaths.push({ slot: ys, depth: (birthK[ys] - k) * h });
    parent[yr] = er;
    return er;
  };
  for (let k = nz - 2; k >= kz0; k--)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const id = i + j * sy + k * sz;
        if (!cav[id]) continue;
        let root = -1;
        for (const nb of [id + sz, id - 1, id - sy]) {
          if (!cav[nb] || parent[nb] < 0) continue;
          const r = find(nb);
          root = root < 0 ? r : merge(root, r, k);
        }
        if (root < 0) {
          parent[id] = id;
          slotOf[id] = birthK.length;
          birthK.push(k); birthId.push(id); sumI.push(i); sumJ.push(j); cnt.push(1);
        } else {
          parent[id] = root;
          const s = slotOf[root];
          if (birthK[s] === k) { sumI[s] += i; sumJ[s] += j; cnt[s]++; }
        }
      }
  const survivors = new Set<number>();
  for (let id = 0; id < N; id++) if (cav[id] && parent[id] >= 0) survivors.add(slotOf[find(id)]);
  parent = slotOf = new Int32Array(0); // free ~8 bytes per cell before meshing
  if (survivors.size === 0) throw new Error('Could not find the silicone cavity — is the model closed (watertight) and in millimetres?');
  let mainSlot = -1;
  for (const s of survivors) if (mainSlot < 0 || birthK[s] > birthK[mainSlot] || (birthK[s] === birthK[mainSlot] && cnt[s] > cnt[mainSlot])) mainSlot = s;

  const peakOf = (slot: number) => {
    const k = birthK[slot];
    let i = Math.round(sumI[slot] / cnt[slot]), j = Math.round(sumJ[slot] / cnt[slot]);
    if (!cav[i + j * sy + k * sz]) {
      const id = birthId[slot];
      i = id % nx; j = Math.floor(id / nx) % ny;
    }
    return { i, j, k };
  };

  // Walk up a column from a cavity peak through the shell. Returns the z where it exits, or null if blocked by the master.
  const exitAbove = (i: number, j: number, k: number): { zExit: number } | { blocked: string } => {
    const x = ox + i * h, y = oy + j * h;
    let kk = k + 1;
    while (kk < nz && cav[i + j * sy + kk * sz]) kk++;
    if (kk >= nz) return { blocked: 'open' };
    if (inside[i + j * sy + kk * sz]) return { blocked: 'Pocket sits under an overhang of the model — tilt the model so this area points up.' };
    while (kk < nz && bodySolidAt(i + j * sy + kk * sz, x, y)) kk++;
    return { zExit: oz + kk * h };
  };

  const mp = peakOf(mainSlot);
  const pour = { x: ox + mp.i * h, y: oy + mp.j * h, z: oz + mp.k * h };

  const traps: Trap[] = [];
  const pocketSlots = deaths.filter((d) => d.depth >= P.ventMinPocket);
  for (const s of survivors) if (s !== mainSlot) pocketSlots.push({ slot: s, depth: Infinity });
  for (const { slot, depth } of pocketSlots) {
    const p = peakOf(slot);
    const t: Trap = { x: ox + p.i * h, y: oy + p.j * h, z: oz + p.k * h, depth, vented: false };
    const r = exitAbove(p.i, p.j, p.k);
    if ('zExit' in r) {
      t.vented = P.vents;
      if (!P.vents) t.reason = 'Vents disabled.';
      (t as Trap & { zExit: number }).zExit = r.zExit;
    } else t.reason = r.blocked;
    // Skip pockets right next to the pour hole — the funnel already vents them.
    if (Math.hypot(t.x - pour.x, t.y - pour.y) < P.pourDiameter / 2 + w) continue;
    traps.push(t);
  }
  const vents = traps.filter((t) => t.vented) as (Trap & { zExit: number })[];
  const rv0 = P.ventDiameter / 2;
  const rp = P.pourDiameter / 2, rv = P.ventDiameter / 2, H = P.funnelHeight;

  // ---- pour neck ----------------------------------------------------------------------------------
  // Add a vertical channel as wide as the pour hole above the cavity's top (with a 45° taper below it),
  // and let the shell wrap around cavity + channel. On narrow / pointy tops the shell then widens into a
  // collar the funnel sits on, instead of the hole eating the whole tip.
  const zNeck = pour.z + w + 3; // top of the neck = start of the funnel flare
  {
    const k = 2; // fillet radius of the blend
    const reach = rp + w + fw + k + 2;
    const SQ = Math.SQRT1_2;
    const kLo = Math.max(kz0, Math.floor((pour.z - rp - reach - oz) / h));
    for (let kk = kLo; kk < nz; kk++) {
      const z = oz + kk * h;
      for (let j = 0; j < ny; j++) {
        const dy = oy + j * h - pour.y;
        if (Math.abs(dy) > reach) continue;
        for (let i = 0; i < nx; i++) {
          const dx = ox + i * h - pour.x;
          if (Math.abs(dx) > reach) continue;
          const rho = Math.hypot(dx, dy);
          const ds = Math.max(rho - rp, (rho - rp + (pour.z - z)) * SQ, z - zNeck);
          const id = i + j * sy + kk * sz;
          const a = phi[id];
          const hh = Math.max(k - Math.abs(a - ds), 0) / k;
          phi[id] = Math.min(a, ds) - (hh * hh * k) / 4;
        }
      }
    }
    // The neck adds a little silicone: recount the cavity.
    cavCount = 0;
    for (let q = kz0 * sz; q < N; q++) if (!inside[q] && phi[q] <= 0) cavCount++;
  }

  // ---- base / lip / seam geometry ----------------------------------------------------------------
  // Below z0 the shell walls are a straight extrusion of their outline at z0. They wrap around the raised
  // platform of the base plate and end in an outward lip that stands on the plate at zb.
  const zb = z0 - bossH;
  const lipW = Math.max(0, P.lipWidth), lipT = Math.max(0, P.lipThickness);
  const kb = Math.min(nz - 1, kz0 + 1);
  const phi2 = phi.slice(kb * sz, kb * sz + sz);
  const nT = sAxis === 0 ? ny : nx;
  const oT = sAxis === 0 ? oy : ox;
  const idOf = (sI: number, tI: number, k: number) => (sAxis === 0 ? sI + tI * sy + k * sz : tI + sI * sy + k * sz);
  // phi sampled exactly on the split plane (linear interpolation between the two neighbouring grid slices).
  const sF = (sp - (sAxis === 0 ? ox : oy)) / h;
  const sI0 = Math.floor(sF), sFr = sF - sI0;
  const phiP = new Float32Array(nT * nz);
  for (let k = 0; k < nz; k++) {
    const below = oz + k * h < z0;
    for (let tI = 0; tI < nT; tI++) {
      const a = idOf(sI0, tI, k), b = idOf(sI0 + 1, tI, k);
      const va = below ? phi2[a - k * sz] : phi[a], vb = below ? phi2[b - k * sz] : phi[b];
      phiP[tI + nT * k] = va + (vb - va) * sFr;
    }
  }
  const sc = Math.max(0, P.sealClearance);
  const sw = Math.max(0.6, P.sealWidth), sd = Math.max(0.3, P.sealDepth);
  const grooveW = sw + 2 * sc; // channel / groove width
  const sealFits = w + 0.8 + grooveW + 0.8 <= w + fw;
  const useGasket = P.seam === 'gasket' && sealFits && sd / 2 < ft - 0.6;
  const useTongue = P.seam === 'tongue' && sealFits && sd + sc < ft - 0.6;
  const gd = useTongue ? sd + sc : sd / 2; // groove depth in half B (tongue) or in each half (gasket)
  const gW = grooveW;
  const gc = w + 0.8 + grooveW / 2; // seal centre line, just outside the shell wall
  /** Negative where the gasket channel must stay closed (around the pour hole and vents that cross the seam). */
  const grooveKeepOut = (x: number, y: number, z: number) => {
    // No tongue / groove on the funnel itself.
    let e = Math.max(-Math.max(Math.hypot(x - pour.x, y - pour.y) - (rp + w * 1.5), pour.z - 1 - z), z - (zNeck - 1));
    for (const v of vents) e = Math.max(e, -Math.max(Math.hypot(x - v.x, y - v.y) - (rv + 1), v.z - 1 - z));
    return e;
  };

  // ---- seam summary -------------------------------------------------------------------------------
  let seamNote: string;
  if (P.seam === 'flat') seamNote = 'Side seams: flat faces, no seal (Advanced → Side seam seal).';
  else if (!sealFits)
    seamNote = `Side seam ${P.seam === 'tongue' ? 'tongue & groove' : 'gasket channel'} NOT added: the flange is too narrow. ` +
      `Set Flange width to at least ${(grooveW + 1.6).toFixed(1)} mm or reduce the tongue / gasket width.`;
  else if (!useTongue && !useGasket)
    seamNote = `Side seam ${P.seam === 'tongue' ? 'tongue & groove' : 'gasket channel'} NOT added: the flange is too thin. ` +
      `Set Flange thickness to at least ${((P.seam === 'tongue' ? sd + sc : sd / 2) + 0.7).toFixed(1)} mm or reduce the tongue height.`;
  else {
    // Seal length along the seam = area of the seal strip on the split plane / its width.
    let cells = 0;
    for (let k = 0; k < nz; k++) {
      const z = oz + k * h;
      if (z < zb) continue;
      for (let tI = 0; tI < nT; tI++) {
        if (Math.abs(phiP[tI + nT * k] - gc) > sw / 2) continue;
        const t = oT + tI * h;
        if (grooveKeepOut(sAxis === 0 ? sp : t, sAxis === 0 ? t : sp, z) > 0) continue;
        cells++;
      }
    }
    const len = (cells * h * h) / sw;
    seamNote = useTongue
      ? `Side seams: ${sd.toFixed(1)} mm tall × ${sw.toFixed(1)} mm wide tongue on half A, matching groove in half B, along ${len.toFixed(0)} mm of seam.`
      : `Side seams: gasket channel along ${len.toFixed(0)} mm of seam (gasket ${sw.toFixed(1)} × ${(sd + 0.4).toFixed(1)} mm).`;
  }

  // ---- bolt / pin positions along the flange ------------------------------------------------------
  progress(P.joints === 'pins' ? 'Placing alignment pins' : 'Placing bolts', 0.45);
  const bolts: Point3[] = [];
  const usePins = P.joints === 'pins';
  const rb = P.boltDiameter / 2;
  const pinDepth = Math.max(0.5, Math.min(P.pinDepth, ft - 0.8));
  const rs = P.pinDiameter / 2 + P.pinClearance; // socket radius
  const rj = usePins ? rs : rb; // hole radius used for placement
  const sample = (x: number, y: number, z: number) => {
    const i = Math.round((x - ox) / h), j = Math.round((y - oy) / h), k = Math.round((z - oz) / h);
    if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) return 1e9;
    return phi[i + j * sy + k * sz];
  };
  if (P.joints !== 'none' && fw >= 2 * rj + 2) {
    // Pins / bolts sit outside the gasket channel when there is one.
    const target = useGasket || useTongue ? Math.min(Math.max(w + fw / 2, gc + gW / 2 + 1 + rj), w + fw - rj - 0.8) : w + fw / 2;
    const cands: { t: number; z: number }[] = [];
    const si = Math.round(sF);
    for (let k = kz0; k < nz; k++)
      for (let tI = 0; tI < nT; tI++) {
        const id = sAxis === 0 ? si + tI * sy + k * sz : tI + si * sy + k * sz;
        if (Math.abs(phi[id] - target) > 0.75 * h) continue;
        const t = (sAxis === 0 ? oy : ox) + tI * h, z = oz + k * h;
        if (z < z0 + rj + 2.5) continue;
        cands.push({ t, z });
      }
    cands.sort((a, b) => a.z - b.z);
    const headR = rb * 1.9;
    const spacing = Math.max(P.jointSpacing, rj * 6);
    const pt = sAxis === 0 ? pour.y : pour.x;
    const ps = sAxis === 0 ? pour.x : pour.y;
    for (const c of cands) {
      if (bolts.some((b) => Math.hypot((sAxis === 0 ? b.y : b.x) - c.t, b.z - c.z) < spacing)) continue;
      if (Math.abs(ps - sp) < P.pourDiameter / 2 + w * 2 + rj && Math.abs(c.t - pt) < P.pourDiameter / 2 + w * 2 + rj + 2 && c.z > pour.z - 3) continue;
      // Keep pin sockets clear of vent holes running through the flange.
      if (vents.some((v) => Math.hypot(v.x - (sAxis === 0 ? sp : c.t), v.y - (sAxis === 0 ? c.t : sp)) < rj + rv0 + 1 && c.z > v.z - rj - 1 && c.z < v.zExit + rj + 1)) continue;
      // Bolts need room for a head / nut on both sides (no shell wall in the way).
      let ok = true;
      if (!usePins) for (const side of [-1, 1])
        for (const d of [ft + 0.6, ft + 4])
          for (const [dt, dz] of [[0, 0], [headR, 0], [-headR, 0], [0, headR], [0, -headR]]) {
            const s = sp + side * d, t = c.t + dt, z = c.z + dz;
            const f = sAxis === 0 ? sample(s, t, z) : sample(t, s, z);
            if (f <= w + 0.3 || z < z0) ok = false;
          }
      if (!ok) continue;
      bolts.push(sAxis === 0 ? { x: sp, y: c.t, z: c.z } : { x: c.t, y: sp, z: c.z });
    }
  }

  // ---- base pegs through the bottom lip ------------------------------------------------------------
  // The lip's centre line is traced on each half separately and the same number of pegs is spaced
  // evenly along each, so both halves get matching pegs whatever the grid resolution.
  const pegs: { x: number; y: number }[] = [];
  const pr = P.pegDiameter / 2;
  if (P.basePegs && lipW >= 2 * pr + 3 && lipT > 0.8) {
    const target = w + lipW / 2;
    const keepOff = ft + pr + 2; // stay clear of the side flanges at the split
    // Centre of the footprint along the split plane, used as the origin for ordering points by angle.
    let ct = 0, cn = 0;
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++)
        if (phi2[i + j * sy] <= 0) { ct += sAxis === 0 ? oy + j * h : ox + i * h; cn++; }
    ct = cn ? ct / cn : 0;
    const BINS = 240;
    const halves = [-1, 1].map((side) => {
      const sum = Array.from({ length: BINS }, () => ({ s: 0, t: 0, n: 0 }));
      const cands: { s: number; t: number }[] = [];
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          if (Math.abs(phi2[i + j * sy] - target) > 0.6 * h) continue;
          const s0 = sAxis === 0 ? ox + i * h : oy + j * h, t0 = sAxis === 0 ? oy + j * h : ox + i * h;
          const a = side * (s0 - sp);
          if (a < keepOff) continue;
          const th = Math.atan2(t0 - ct, a); // (-90°, 90°) across this half
          const b = Math.min(BINS - 1, Math.floor(((th + Math.PI / 2) / Math.PI) * BINS));
          sum[b].s += s0; sum[b].t += t0; sum[b].n++;
          cands.push({ s: s0, t: t0 });
        }
      let path = sum.filter((b) => b.n).map((b) => ({ s: b.s / b.n, t: b.t / b.n }));
      // Smooth out voxel jaggies so the measured length (and so the peg count) doesn't depend on resolution.
      for (let pass = 0; pass < 4; pass++)
        path = path.map((p, q) => {
          if (q === 0 || q === path.length - 1) return p;
          return { s: (path[q - 1].s + 2 * p.s + path[q + 1].s) / 4, t: (path[q - 1].t + 2 * p.t + path[q + 1].t) / 4 };
        });
      const cum = [0];
      for (let q = 1; q < path.length; q++) cum.push(cum[q - 1] + Math.hypot(path[q].s - path[q - 1].s, path[q].t - path[q - 1].t));
      return { path, cum, len: cum[cum.length - 1] ?? 0, cands };
    });
    const avgLen = (halves[0].len + halves[1].len) / 2;
    const n = Math.max(2, Math.round(avgLen / Math.max(P.jointSpacing, pr * 6)));
    for (const hv of halves) {
      if (hv.path.length < 2 || !hv.cands.length) continue;
      for (let q = 0; q < n; q++) {
        const at = ((q + 0.5) / n) * hv.len;
        let m = 1;
        while (m < hv.cum.length - 1 && hv.cum[m] < at) m++;
        const f = (at - hv.cum[m - 1]) / Math.max(1e-9, hv.cum[m] - hv.cum[m - 1]);
        const ps = hv.path[m - 1].s + (hv.path[m].s - hv.path[m - 1].s) * f;
        const pt = hv.path[m - 1].t + (hv.path[m].t - hv.path[m - 1].t) * f;
        // Snap onto the actual lip centre line (the averaged path can cut corners on concave outlines).
        let best = hv.cands[0], bd = Infinity;
        for (const c of hv.cands) { const d = (c.s - ps) ** 2 + (c.t - pt) ** 2; if (d < bd) { bd = d; best = c; } }
        if (pegs.some((p) => Math.hypot((sAxis === 0 ? p.x : p.y) - best.s, (sAxis === 0 ? p.y : p.x) - best.t) < 2 * pr + 3)) continue;
        pegs.push(sAxis === 0 ? { x: best.s, y: best.t } : { x: best.t, y: best.s });
      }
    }
  }
  const pegHoleR = pr + 0.2;

  // ---- shell halves ---------------------------------------------------------------------------
  const field = new Float32Array(N);

  const buildHalf = (side: -1 | 1) => {
    for (let k = 0; k < nz; k++) {
      const z = oz + k * h;
      for (let j = 0; j < ny; j++) {
        const y = oy + j * h;
        for (let i = 0; i < nx; i++) {
          const x = ox + i * h;
          const id = i + j * sy + k * sz;
          if (i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1) { field[id] = 1; continue; }
          const f0 = z < z0 ? phi2[i + j * sy] : phi[id];
          const s = sAxis === 0 ? x : y, t = sAxis === 0 ? y : x;
          const ds = s - sp;
          let f = Math.max(-f0, f0 - w);
          f = Math.min(f, Math.max(Math.abs(ds) - ft, -f0, f0 - (w + fw)));
          // bottom lip
          if (lipT > 0 && lipW > 0) f = Math.min(f, Math.max(z - (zb + lipT), -f0, f0 - (w + lipW)));
          f = Math.max(f, zb - z);
          // gasket channel in both faces, or the groove for the tongue in half B
          if ((useGasket || (useTongue && side > 0)) && Math.abs(ds) < gd + 2 * h) {
            const fp = phiP[(sAxis === 0 ? j : i) + nT * k];
            const groove = Math.max(Math.abs(ds) - gd, Math.abs(fp - gc) - gW / 2, grooveKeepOut(x, y, z));
            f = Math.max(f, -groove);
          }
          // holes in the lip for the base pegs
          if (z < zb + lipT + 2 * h)
            for (const q of pegs) {
              const r = Math.hypot(x - q.x, y - q.y);
              if (r < pegHoleR + 2 * h) f = Math.max(f, -(r - pegHoleR - Math.max(0, z - (zb + lipT - 0.4))));
            }
          // funnel
          const rho = Math.hypot(x - pour.x, y - pour.y);
          const rIn = rp + Math.max(0, z - zNeck);
          if (H > 0) {
            const thick = z > zNeck ? w * 1.42 : w;
            f = Math.min(f, Math.max(rIn - rho, rho - rIn - thick, zNeck - w - z, z - (zNeck + H)));
          }
          f = Math.max(f, -Math.max(rho - rIn, pour.z - h * 0.5 - z));
          // vents
          for (const v of vents) {
            const r = Math.hypot(x - v.x, y - v.y);
            if (r > rv + 2 * h) continue;
            f = Math.max(f, -Math.max(r - rv, v.z - h - z, z - (v.zExit + h)));
          }
          // bolt holes straight through both flanges, or blind pin sockets with a small lead-in chamfer
          for (const b of bolts) {
            const r = Math.hypot(t - (sAxis === 0 ? b.y : b.x), z - b.z);
            if (r > rj + 1 + 2 * h) continue;
            const ad = Math.abs(ds);
            f = usePins
              ? Math.max(f, -Math.max(r - rs - Math.max(0, 0.5 - ad), ad - pinDepth))
              : Math.max(f, -Math.max(r - rb, ad - ft - h));
          }
          // keep one side of the split plane
          f = Math.max(f, side < 0 ? ds : -ds);
          // tongue on half A: a rib standing out of the split face with a chamfered tip
          if (useTongue && side < 0 && ds > -2 * h && ds < sd + 2 * h) {
            const fp = phiP[(sAxis === 0 ? j : i) + nT * k];
            const half = sw / 2 - Math.max(0, ds - (sd - 0.4));
            const tongue = Math.max(-ds, ds - sd, Math.abs(fp - gc) - half, zb - z, grooveKeepOut(x, y, z));
            f = Math.min(f, tongue);
          }
          field[id] = f;
        }
      }
    }
    const m = marchingCubes(field, grid);
    const eps = h * 0.02;
    taubinSmooth(m, 3, (x, y, z) => {
      const ad = Math.abs((sAxis === 0 ? x : y) - sp);
      return ad < eps || ((useGasket || useTongue) && (Math.abs(ad - gd) < eps || Math.abs(ad - sd) < eps)) ||
        Math.abs(z - zb) < eps || Math.abs(z - (zb + lipT)) < eps;
    });
    return m;
  };

  progress('Building shell half A', 0.5);
  const halfA = buildHalf(-1);
  progress('Building shell half B', 0.68);
  const halfB = buildHalf(1);

  // ---- base plate ------------------------------------------------------------------------------
  // Flat plate under the lip + raised platform (the master sits on it, the shell walls wrap around it)
  // + pegs that drop into holes in the lip.
  progress('Building base plate', 0.85);
  const bc = Math.max(0, P.bossClearance);
  const zPlate = zb - P.baseThickness;
  const pegH = Math.max(0.8, lipT - 0.3);
  // Shallow pocket matching the master's footprint so it can be located and glued down accurately.
  // When the master is printed fused to the base there is no pocket; instead a thin foot, inset from the
  // footprint edge, rises into the master so the two overlap and the slicer merges them into one solid.
  const withMaster = P.baseWithMaster;
  const pocketDepth = bossH > 0 && !withMaster ? Math.min(1, bossH * 0.4) : 0;
  const footH = withMaster ? Math.max(0.5, 1.5 * h) : 0;
  const fp = new Uint8Array(nx * ny), nfp = new Uint8Array(nx * ny);
  for (let q = 0; q < nx * ny; q++) { fp[q] = inside[q + kb * sz]; nfp[q] = fp[q] ? 0 : 1; }
  const dOut = edt3(fp, nx, ny, 1), dIn = edt3(nfp, nx, ny, 1);
  const foot = new Float32Array(nx * ny);
  for (let q = 0; q < nx * ny; q++)
    foot[q] = fp[q] ? -Math.max(0, Math.sqrt(dIn[q]) - 0.5) * h : Math.max(0, Math.sqrt(dOut[q]) - 0.5) * h;
  // For the fused master: the part of the footprint that stays inside the master all the way up the foot.
  let footIn: Float32Array | null = null;
  // Below the first sampled layer the master may still narrow, so the foot is chamfered at 45° there.
  const zk0 = oz + kz0 * h;
  if (footH > 0) {
    const kTop = Math.min(nz - 1, Math.ceil((z0 + footH - oz) / h) + 1);
    const core = new Uint8Array(nx * ny);
    for (let q = 0; q < nx * ny; q++) {
      let all = 1;
      for (let k = kz0; k <= kTop && all; k++) all = inside[q + k * sz];
      core[q] = all ? 0 : 1; // feature = outside the core
    }
    const dc = edt3(core, nx, ny, 1);
    footIn = new Float32Array(nx * ny);
    for (let q = 0; q < nx * ny; q++) footIn[q] = core[q] ? 1e3 : -(Math.sqrt(dc[q]) - 0.5) * h;
  }
  const plateReach = w + Math.max(lipW, fw) + P.baseMargin;

  // Engraved label on the underside, mirrored in x so it reads correctly when the plate is turned over
  // (flipped about the y axis).
  const vox = h * h * h;
  const grams = ((cavCount * vox) / 1000) * P.siliconeDensity;
  let labelText = '';
  let labelSegs: number[][] = [];
  let lab = { cx: 0, cy: 0, s: 1, r: 0, x0: 0, x1: 0, y0: 0, y1: 0 };
  const engraveD = Math.min(Math.max(0.6, 1.2 * h), P.baseThickness * 0.5);
  if (P.baseLabel) {
    // Fit the text inside the plate's footprint, keeping a margin from its edge.
    let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++)
        if (phi2[i + j * sy] <= plateReach - 4) {
          const x = ox + i * h, y = oy + j * h;
          if (x < bx0) bx0 = x; if (x > bx1) bx1 = x;
          if (y < by0) by0 = y; if (y > by1) by1 = y;
        }
    const gTxt = grams >= 10 ? Math.round(grams).toString() : grams.toFixed(1);
    const lines = ['SILICONE', `${gTxt} g`];
    const wU = Math.max(...lines.map(textWidth));
    const hU = 17.5; // line 1 baseline at 10, line 2 baseline at 0, descender to -1.5
    const s = Math.min(1.6, (0.8 * (bx1 - bx0)) / wU, (0.7 * (by1 - by0)) / hU);
    const r = Math.max(0.4, 0.45 * s, 0.9 * h);
    // Skip it when the letters would be too small for the voxel grid to resolve.
    if (Number.isFinite(s) && 3 * s > 2 * r + 1.2 * h) {
      labelText = lines.join(' / ');
      labelSegs = [...textSegments(lines[0], -textWidth(lines[0]) / 2, 10), ...textSegments(lines[1], -textWidth(lines[1]) / 2, 0)];
      const cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2;
      // world x = cx - u*s (mirrored), world y = cy + (v - 7.25)*s (text centred vertically)
      lab = { cx, cy, s, r, x0: cx - (wU / 2) * s - r, x1: cx + (wU / 2) * s + r, y0: cy - 8.75 * s - r, y1: cy + 8.75 * s + r };
    }
  }
  for (let k = 0; k < nz; k++) {
    const z = oz + k * h;
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const id = i + j * sy + k * sz;
        if (i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1) { field[id] = 1; continue; }
        const x = ox + i * h, y = oy + j * h;
        const f2 = phi2[i + j * sy];
        let f = Math.max(z - zb, zPlate - z, f2 - plateReach);
        if (bossH > 0) f = Math.min(f, Math.max(z - z0, zb - h - z, f2 + bc));
        for (const q of pegs) {
          const r = Math.hypot(x - q.x, y - q.y);
          if (r > pr + 2 * h) continue;
          f = Math.min(f, Math.max(r - pr + Math.max(0, z - (zb + pegH - 0.5)), z - (zb + pegH), zb - h - z));
        }
        if (pocketDepth > 0) f = Math.max(f, -Math.max(foot[i + j * sy] - 0.2, z0 - pocketDepth - z));
        if (footIn && z > z0 - 2 * h) f = Math.min(f, Math.max(footIn[i + j * sy] + 0.3 + Math.max(0, zk0 - z), z - (z0 + footH), z0 - h - z));
        if (labelSegs.length && z < zPlate + engraveD + 2 * h && x > lab.x0 && x < lab.x1 && y > lab.y0 && y < lab.y1) {
          const d = segDistance(labelSegs, (lab.cx - x) / lab.s, (y - lab.cy) / lab.s + 7.25) * lab.s;
          f = Math.max(f, -Math.max(d - lab.r, z - (zPlate + engraveD)));
        }
        field[id] = f;
      }
  }
  const base = marchingCubes(field, grid);
  taubinSmooth(base, 2, (_x, _y, z) =>
    [z0, zb, zPlate, z0 - pocketDepth, zb + pegH, z0 + footH, zPlate + engraveD].some((zz) => Math.abs(z - zz) < h * 0.02));

  // ---- gasket strip -------------------------------------------------------------------------------
  let gasket: Mesh | null = null;
  const gT = 2 * gd + 0.4;
  if (useGasket) {
    progress('Building gasket', 0.95);
    const gWg = sw; // channel is sw + 2 x clearance wide
    const gg: Grid = { h, ox: oT, oy: oz, oz: -2 * h, nx: nT, ny: nz, nz: Math.ceil((gT + 4 * h) / h) + 1 };
    const gf = new Float32Array(gg.nx * gg.ny * gg.nz);
    for (let u = 0; u < gg.nz; u++)
      for (let k = 0; k < nz; k++)
        for (let tI = 0; tI < nT; tI++) {
          const id = tI + nT * (k + nz * u);
          if (u === 0 || k === 0 || tI === 0 || u === gg.nz - 1 || k === nz - 1 || tI === nT - 1) { gf[id] = 1; continue; }
          const uu = gg.oz + u * h, z = oz + k * h, t = oT + tI * h;
          const x = sAxis === 0 ? sp : t, y = sAxis === 0 ? t : sp;
          gf[id] = Math.max(Math.abs(phiP[tI + nT * k] - gc) - gWg / 2, zb + 0.2 - z, -uu, uu - gT, grooveKeepOut(x, y, z));
        }
    gasket = marchingCubes(gf, gg);
    if (gasket.index.length === 0) gasket = null;
    else taubinSmooth(gasket, 4, (_x, y, z) => Math.abs(z) < h * 0.02 || Math.abs(z - gT) < h * 0.02 || Math.abs(y - (zb + 0.2)) < h * 0.02);
  }

  // ---- stats ------------------------------------------------------------------------------------
  const modelVol = modelCount * vox;
  const bw = maxX - minX + 2 * g, bd = maxY - minY + 2 * g, bh = maxZ - minZ + g;
  progress('Done', 1);
  return {
    halfA, halfB, base, pour, traps,
    joints: bolts,
    pegs,
    jointType: P.joints,
    pins: usePins && bolts.length ? makePins(bolts.length, P.pinDiameter, 2 * pinDepth - 0.4) : null,
    gasket,
    gasketThickness: gT,
    seam: useTongue ? 'tongue' : useGasket ? 'gasket' : 'flat',
    seamNote,
    printUpright: P.printUpright || useTongue,
    baseWithMaster: withMaster,
    baseLabel: labelText,
    zBottom: zb,
    splitAxis: P.splitAxis, splitPos: sp, z0,
    stats: {
      voxelSize: h,
      gridCells: N,
      modelVolumeMl: modelVol / 1000,
      siliconeVolumeMl: (cavCount * vox) / 1000,
      siliconeGrams: grams,
      boxSiliconeVolumeMl: Math.max(0, bw * bd * bh - modelVol) / 1000,
      shellVolumeCm3: (signedVolume(halfA) + signedVolume(halfB) + signedVolume(base)) / 1000,
      millis: performance.now() - t0,
    },
  };
}

function blur3(f: Float32Array, nx: number, ny: number, nz: number, passes: number) {
  const n = Math.max(nx, ny, nz);
  const line = new Float32Array(n);
  const run = (count: number, stride: number, starts: Iterable<number>) => {
    for (const s0 of starts) {
      for (let q = 0; q < count; q++) line[q] = f[s0 + q * stride];
      for (let q = 1; q < count - 1; q++) f[s0 + q * stride] = 0.25 * line[q - 1] + 0.5 * line[q] + 0.25 * line[q + 1];
    }
  };
  function* xs() { for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) yield nx * (j + ny * k); }
  function* ys() { for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) yield i + nx * ny * k; }
  function* zs() { for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) yield i + nx * j; }
  for (let p = 0; p < passes; p++) {
    run(nx, 1, xs());
    run(ny, nx, ys());
    run(nz, nx * ny, zs());
  }
}

/** Row of chamfered cylindrical pins standing upright, ready to print. */
function makePins(count: number, diameter: number, length: number): Mesh {
  const r = diameter / 2, ch = Math.min(0.4, r * 0.3, length / 4), seg = 32;
  // Profile (radius, z) from bottom to top including chamfers.
  const prof: [number, number][] = [[r - ch, 0], [r, ch], [r, length - ch], [r - ch, length]];
  const pos: number[] = [], idx: number[] = [];
  const pitch = diameter + 3;
  const cols = Math.ceil(Math.sqrt(count));
  for (let n = 0; n < count; n++) {
    const cx = (n % cols) * pitch, cy = Math.floor(n / cols) * pitch;
    const base = pos.length / 3;
    for (const [pr, pz] of prof)
      for (let a = 0; a < seg; a++) {
        const th = (a / seg) * Math.PI * 2;
        pos.push(cx + pr * Math.cos(th), cy + pr * Math.sin(th), pz);
      }
    const bottomC = pos.length / 3; pos.push(cx, cy, 0);
    const topC = pos.length / 3; pos.push(cx, cy, length);
    for (let ring = 0; ring < prof.length - 1; ring++)
      for (let a = 0; a < seg; a++) {
        const a1 = (a + 1) % seg;
        const p00 = base + ring * seg + a, p01 = base + ring * seg + a1;
        const p10 = base + (ring + 1) * seg + a, p11 = base + (ring + 1) * seg + a1;
        idx.push(p00, p01, p11, p00, p11, p10);
      }
    const last = base + (prof.length - 1) * seg;
    for (let a = 0; a < seg; a++) {
      const a1 = (a + 1) % seg;
      idx.push(bottomC, base + a1, base + a);
      idx.push(topC, last + a, last + a1);
    }
  }
  return { positions: new Float32Array(pos), index: new Uint32Array(idx) };
}
