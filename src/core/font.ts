// Tiny single-stroke font used to engrave text into the base plate.
// Glyphs live on a 4 × 6 unit cell (baseline y = 0, cap height y = 6) and advance 6 units.

type Poly = [number, number][];

const box: Poly = [[0, 0], [4, 0], [4, 6], [0, 6], [0, 0]];
const five: Poly = [[4, 6], [0, 6], [0, 3], [4, 3], [4, 0], [0, 0]];

const GLYPHS: Record<string, Poly[]> = {
  '0': [box, [[0, 0], [4, 6]]],
  '1': [[[1, 5], [2, 6], [2, 0]], [[1, 0], [3, 0]]],
  '2': [[[0, 6], [4, 6], [4, 3], [0, 3], [0, 0], [4, 0]]],
  '3': [[[0, 6], [4, 6], [4, 0], [0, 0]], [[1, 3], [4, 3]]],
  '4': [[[0, 6], [0, 3], [4, 3]], [[4, 6], [4, 0]]],
  '5': [five],
  '6': [[[4, 6], [0, 6], [0, 0], [4, 0], [4, 3], [0, 3]]],
  '7': [[[0, 6], [4, 6], [1.5, 0]]],
  '8': [box, [[0, 3], [4, 3]]],
  '9': [[[4, 3], [0, 3], [0, 6], [4, 6], [4, 0], [0, 0]]],
  '.': [[[2, 0], [2, 0.01]]],
  S: [five],
  I: [[[2, 0], [2, 6]], [[1, 0], [3, 0]], [[1, 6], [3, 6]]],
  L: [[[0, 6], [0, 0], [4, 0]]],
  C: [[[4, 6], [0, 6], [0, 0], [4, 0]]],
  O: [box],
  N: [[[0, 0], [0, 6], [4, 0], [4, 6]]],
  E: [[[4, 6], [0, 6], [0, 0], [4, 0]], [[0, 3], [3, 3]]],
  g: [[[4, 4], [0, 4], [0, 1], [4, 1]], [[4, 4], [4, -1.5], [0, -1.5]]],
  ' ': [],
};

export const ADVANCE = 6;

/** Line segments [x1, y1, x2, y2] for a text line, starting at x = 0 with its baseline at y = 0. */
export function textSegments(text: string, x0 = 0, y0 = 0): number[][] {
  const segs: number[][] = [];
  [...text].forEach((ch, n) => {
    for (const poly of GLYPHS[ch] ?? []) {
      for (let i = 0; i + 1 < poly.length; i++)
        segs.push([x0 + n * ADVANCE + poly[i][0], y0 + poly[i][1], x0 + n * ADVANCE + poly[i + 1][0], y0 + poly[i + 1][1]]);
    }
  });
  return segs;
}

/** Width of a text line in font units (last glyph has no trailing gap). */
export const textWidth = (text: string) => Math.max(0, text.length * ADVANCE - 2);

/** Distance from (x, y) to the nearest segment. */
export function segDistance(segs: number[][], x: number, y: number): number {
  let best = Infinity;
  for (const [ax, ay, bx, by] of segs) {
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
    const d = Math.hypot(x - ax - t * dx, y - ay - t * dy);
    if (d < best) best = d;
  }
  return best;
}
