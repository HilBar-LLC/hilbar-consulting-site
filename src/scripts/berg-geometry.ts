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
  [-0.12, -6.4], [0.16, -7.7], [0.05, -9.8], [0.05, -18],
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

/** Large flat facets. The shader adds the fine surface detail. */
export function bergMesh() {
  const rows = LEVELS.length;
  const vertices = new Float32Array(rows * COLUMNS * 3);
  LEVELS.forEach(([y, left, right], row) => {
    const half = (right - left) / 2;
    const submerged = y < -0.1 && row < rows - 1;
    for (let i = 0; i < COLUMNS; i++) {
      const onSilhouette = i % (COLUMNS / 2) === 0;
      const spread = onSilhouette ? 0 : 1;
      const angle = ((i + spread * (random(i, row, 1) - 0.5) * 0.9) / COLUMNS) * Math.PI * 2;
      const radius = 1 + spread * (random(i, row, 2) * 0.34 - 0.2);
      vertices.set(
        [
          (left + right) / 2 + half * Math.cos(angle) * radius,
          y + (submerged ? spread * (random(i, row, 3) - 0.5) * 0.75 : 0),
          half * 0.78 * Math.sin(angle) * radius,
        ],
        (row * COLUMNS + i) * 3,
      );
    }
  });

  const indices: number[] = [];
  for (let row = 0; row < rows - 1; row++) {
    for (let i = 0; i < COLUMNS; i++) {
      const a = row * COLUMNS + i;
      const b = row * COLUMNS + ((i + 1) % COLUMNS);
      const [c, d] = [a + COLUMNS, b + COLUMNS];
      // Alternate the diagonal so that the facets do not line up.
      if (random(i, row, 4) > 0.5) indices.push(a, b, c, b, d, c);
      else indices.push(a, b, d, a, d, c);
    }
  }
  return { vertices, indices: new Uint16Array(indices) };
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
