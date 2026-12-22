// Iceberg geometry. The part above the water traces the HilBar logo exactly;
// the part below is invented. Units: 1 = half the height of the visible tip.
const K = 2 / 249;
const fromLogo = (px: number, py: number): [number, number] => [(px - 540) * K, (452 - py) * K];

const OUTLINE = [
  [389, 452], [433, 292], [487, 265], [521, 203], [604, 237], [631, 292], [670, 336], [691, 452],
].map(([x, y]) => fromLogo(x, y));

const CRACK = [
  [691, 452], [510, 452], [592, 369], [570, 328], [487, 369], [532, 241],
].map(([x, y]) => fromLogo(x, y));

// The crack continues under the water, down the ice, and out of the keel.
const THREAD: [number, number][] = [
  [-0.24, 0], [0.5, -1.1], [-0.5, -2], [0.12, -3.2], [-0.35, -4.1], [0.4, -5.3],
  [-0.12, -6.4], [0.16, -7.7], [0.05, -9.8], [0.05, -14.15],
];

// Each level: height, left edge, right edge.
const above = ([py, l, r]: number[]) => [fromLogo(0, py)[1], fromLogo(l, 0)[0], fromLogo(r, 0)[0]];
const LEVELS = [
  ...[[203, 521, 521], [237, 502, 604], [265, 487, 618], [292, 433, 631], [336, 421, 670], [452, 389, 691]].map(above),
  [-0.35, -1.5, 1.6], [-0.9, -2, 2.25], [-1.7, -2.45, 2.3], [-2.7, -2.3, 2.65], [-3.8, -2.5, 2.2],
  [-5, -2, 2.05], [-6.3, -1.6, 1.35], [-7.6, -0.95, 1.05], [-8.6, -0.45, 0.45], [-9.8, 0.05, 0.05],
];

const COLUMNS = 18;

/** The x position of the right edge of the ice at a given height. */
export function rightEdge(y: number): number {
  for (let i = 0; i < LEVELS.length - 1; i++) {
    const [y0, , r0] = LEVELS[i];
    const [y1, , r1] = LEVELS[i + 1];
    if (y <= y0 && y >= y1) return r0 + ((r1 - r0) * (y0 - y)) / (y0 - y1);
  }
  return 0;
}

function random(a: number, b: number, c: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

type Point = [number, number, number];

/** Moves the middle of an edge, so that large facets break into smaller ones. */
function midpoint(a: Point, b: Point): Point {
  const p = a.map((v, k) => (v + b[k]) / 2) as Point;
  const key = p.map((v) => Math.round(v * 1000) / 100) as Point;
  const onSilhouette = Math.abs(a[2]) < 0.01 && Math.abs(b[2]) < 0.01;
  const amount = p[1] > -0.1 ? 0.07 : 0.2;
  const push = onSilhouette ? 0 : (random(...key) - 0.62) * amount;
  const length = Math.hypot(p[0], p[2]) || 1;
  return [p[0] + (p[0] / length) * push, p[1], p[2] + (p[2] / length) * push];
}

/**
 * Returns separate triangles. Each vertex holds a position, a smooth normal, and
 * the distance to each edge. The shader uses the last two to round the edges.
 */
export function bergMesh() {
  const last = LEVELS.length - 1;
  const rings = LEVELS.map(([y, left, right], row) => {
    const half = (right - left) / 2;
    const submerged = y < -0.1 && row < last;
    return Array.from({ length: COLUMNS }, (_, i): Point => {
      const spread = i % (COLUMNS / 2) === 0 ? 0 : 1;
      const angle = ((i + spread * (random(i, row, 1) - 0.5) * 0.9) / COLUMNS) * Math.PI * 2;
      // Above the water, no point can go outside the logo outline.
      const radius = 1 + spread * (submerged ? random(i, row, 2) * 0.34 - 0.2 : random(i, row, 2) * -0.16);
      return [
        (left + right) / 2 + half * Math.cos(angle) * radius,
        y + (submerged ? spread * (random(i, row, 3) - 0.5) * 0.75 : 0),
        half * 0.78 * Math.sin(angle) * radius,
      ];
    });
  });

  const triangles: Point[][] = [];
  const split = (a: Point, b: Point, c: Point) => {
    const [ab, bc, ca] = [midpoint(a, b), midpoint(b, c), midpoint(c, a)];
    triangles.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
  };
  for (let row = 0; row < last; row++) {
    for (let i = 0; i < COLUMNS; i++) {
      const next = (i + 1) % COLUMNS;
      const [a, b, c, d] = [rings[row][i], rings[row][next], rings[row + 1][i], rings[row + 1][next]];
      // Alternate the diagonal so that the facets do not line up.
      if (random(i, row, 4) > 0.5) { split(a, b, c); split(b, d, c); }
      else { split(a, b, d); split(a, d, c); }
    }
  }

  const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a: Point, b: Point): Point => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const key = (p: Point) => p.map((v) => v.toFixed(3)).join();
  const normals = new Map<string, Point>();
  const faces = triangles.map(([a, b, c]) => cross(minus(c, a), minus(b, a)));
  triangles.forEach((points, i) => {
    for (const p of points) {
      const sum = normals.get(key(p)) ?? [0, 0, 0];
      normals.set(key(p), sum.map((v, k) => v + faces[i][k]) as Point);
    }
  });

  const out: number[] = [];
  triangles.forEach((points, i) => {
    const area = Math.hypot(...faces[i]);
    points.forEach((p, corner) => {
      const opposite = Math.hypot(...minus(points[(corner + 1) % 3], points[(corner + 2) % 3])) || 1;
      const edge = [0, 0, 0];
      edge[corner] = area / opposite;
      out.push(...p, ...normals.get(key(p))!, ...edge);
    });
  });
  return new Float32Array(out);
}

/** Triangles for a polyline. Each vertex holds x, y, and progress along the line. */
function ribbon(points: [number, number][], width: number, progress: (d: number, y: number) => number) {
  const out: number[] = [];
  const total = points.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0);
  let walked = 0;
  const r = width / 2;
  const push = (x: number, y: number, d: number) => out.push(x, y, progress(d / total, y));
  points.forEach(([x, y], i) => {
    for (let s = 0; s < 12; s++) {
      const [a, b] = [(s / 12) * Math.PI * 2, ((s + 1) / 12) * Math.PI * 2];
      push(x, y, walked);
      push(x + Math.cos(a) * r, y + Math.sin(a) * r, walked);
      push(x + Math.cos(b) * r, y + Math.sin(b) * r, walked);
    }
    const next = points[i + 1];
    if (!next) return;
    const length = Math.hypot(next[0] - x, next[1] - y);
    const [nx, ny] = [(-(next[1] - y) / length) * r, ((next[0] - x) / length) * r];
    const end = walked + length;
    push(x + nx, y + ny, walked); push(x - nx, y - ny, walked); push(next[0] + nx, next[1] + ny, end);
    push(next[0] + nx, next[1] + ny, end); push(x - nx, y - ny, walked); push(next[0] - nx, next[1] - ny, end);
    walked = end;
  });
  return out;
}

export function lineMesh() {
  const logo = [...ribbon(OUTLINE, 0.06, (d) => d), ...ribbon(CRACK, 0.06, (d) => d)];
  // The thread is revealed by depth, not by length.
  const thread = ribbon(THREAD, 0.04, (_, y) => -y);
  return { data: new Float32Array([...logo, ...thread]), logoCount: logo.length / 3, threadCount: thread.length / 3 };
}
