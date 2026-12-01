import type { Mesh } from '../src/core/marching';

/** Closed cone (apex up) as a triangle soup. */
export function makeCone(r = 22, hgt = 60, seg = 64): Float32Array {
  const out: number[] = [];
  for (let a = 0; a < seg; a++) {
    const t0 = (a / seg) * Math.PI * 2, t1 = ((a + 1) / seg) * Math.PI * 2;
    const p0 = [r * Math.cos(t0), r * Math.sin(t0), 0], p1 = [r * Math.cos(t1), r * Math.sin(t1), 0];
    out.push(...p0, ...p1, 0, 0, hgt); // side
    out.push(0, 0, 0, ...p1, ...p0); // bottom
  }
  return new Float32Array(out);
}

/** Number of connected pieces in a mesh. */
export function components(m: Mesh): number {
  const n = m.positions.length / 3, parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (a: number): number => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]];
    return a;
  };
  for (let t = 0; t < m.index.length; t += 3) {
    const a = find(m.index[t]);
    parent[find(m.index[t + 1])] = a;
    parent[find(m.index[t + 2])] = a;
  }
  const roots = new Set<number>();
  for (let t = 0; t < m.index.length; t++) roots.add(find(m.index[t]));
  return roots.size;
}
