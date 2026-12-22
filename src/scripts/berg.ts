import { bergMesh, lineMesh, rightEdge } from './berg-geometry';
import * as shaders from './berg-shaders';

/**
 * A camera stop. Sections declare stops in `data-cam`.
 * at: scroll offset from the section top, in viewport heights ("mid" centers the section)
 * y: world height at the center of the screen (0 is the waterline)
 * h: world height that fits in the viewport
 * x: horizontal position of the ice, from 0 (left) to 1 (right)
 * eye: camera height
 * dim: fog added to the ice, for text contrast
 * line: how far the coral line reaches below the screen center, as a part of h
 * waterline: put the waterline at the section's --wl and ignore y
 * track: move with the page, pixel for pixel, from the previous stop
 */
interface Stop {
  at: number | 'mid';
  y?: number;
  h: number;
  x: number;
  eye?: number;
  dim?: number;
  line?: number;
  waterline?: boolean;
  track?: boolean;
  mobile?: Partial<Stop>;
}
interface View {
  y: number;
  h: number;
  x: number;
  eye: number;
  dim: number;
  line: number;
}
interface Key extends View {
  scroll: number;
  linear: boolean;
}

const TAN = 0.25;
const GLASS = 2.6;
const MOBILE = window.matchMedia('(max-width: 60rem)');
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)');
const PAUSE_KEY = 'hilbar-motion-paused';

const distance = (h: number) => h / (2 * TAN);
const glassHeight = (h: number) => (h * (distance(h) - GLASS)) / distance(h);

function start(canvas: HTMLCanvasElement): boolean {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'low-power' });
  if (!gl) return false;

  function program(vertex: string, fragment: string) {
    const p = gl!.createProgram();
    for (const [type, source] of [[gl!.VERTEX_SHADER, vertex], [gl!.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl!.createShader(type)!;
      gl!.shaderSource(shader, source);
      gl!.compileShader(shader);
      gl!.attachShader(p, shader);
    }
    gl!.bindAttribLocation(p, 0, 'aPos');
    gl!.linkProgram(p);
    if (!gl!.getProgramParameter(p, gl!.LINK_STATUS)) {
      const logs = gl!.getAttachedShaders(p)!.map((s) => gl!.getShaderInfoLog(s)).join('\n');
      throw new Error(`Shader link failed: ${gl!.getProgramInfoLog(p)}\n${logs}`);
    }
    const locations = new Map<string, WebGLUniformLocation | null>();
    return {
      use(values: Record<string, number | [number, number]>) {
        gl!.useProgram(p);
        for (const [name, value] of Object.entries(values)) {
          if (!locations.has(name)) locations.set(name, gl!.getUniformLocation(p, name));
          const location = locations.get(name)!;
          if (typeof value === 'number') gl!.uniform1f(location, value);
          else gl!.uniform2f(location, ...value);
        }
      },
    };
  }

  function mesh(data: Float32Array, indices?: Uint16Array) {
    const vao = gl!.createVertexArray();
    gl!.bindVertexArray(vao);
    gl!.bindBuffer(gl!.ARRAY_BUFFER, gl!.createBuffer());
    gl!.bufferData(gl!.ARRAY_BUFFER, data, gl!.STATIC_DRAW);
    gl!.enableVertexAttribArray(0);
    gl!.vertexAttribPointer(0, 3, gl!.FLOAT, false, 0, 0);
    if (indices) {
      gl!.bindBuffer(gl!.ELEMENT_ARRAY_BUFFER, gl!.createBuffer());
      gl!.bufferData(gl!.ELEMENT_ARRAY_BUFFER, indices, gl!.STATIC_DRAW);
    }
    return vao;
  }

  const background = program(shaders.backgroundVertex, shaders.backgroundFragment);
  const ice = program(shaders.bergVertex, shaders.bergFragment);
  const line = program(shaders.lineVertex, shaders.lineFragment);
  const snow = program(shaders.snowVertex, shaders.snowFragment);

  const empty = gl.createVertexArray();
  const bergData = bergMesh();
  const berg = mesh(bergData.vertices, bergData.indices);
  const lineData = lineMesh();
  const lines = mesh(lineData.data);
  const SNOW = 280;
  const flakes = mesh(Float32Array.from({ length: SNOW * 3 }, () => Math.random()));

  const header = document.querySelector<HTMLElement>('[data-header]');
  const toggle = document.querySelector<HTMLButtonElement>('[data-motion]');
  const sections = [...document.querySelectorAll<HTMLElement>('[data-cam]')];
  const stage = document.querySelector<HTMLElement>('[data-stage]');
  const anchors = [...document.querySelectorAll<HTMLElement>('[data-anchor]')];

  let keys: Key[] = [];
  let width = 0;
  let height = 0;
  let quality = 1;
  let view: View | null = null;
  let time = 4;
  let last = 0;
  let turn = -0.12;
  let pointer = 0;
  let slow = 0;
  let frame = 0;
  let paused = REDUCED.matches || localStorage.getItem(PAUSE_KEY) === '1';
  let intro = paused ? 1 : 0;

  function measure() {
    width = window.innerWidth;
    // The canvas is taller than the visible area when mobile browser bars show.
    height = canvas.clientHeight;
    const scale = Math.min(window.devicePixelRatio || 1, 1.75) * quality;
    canvas.width = Math.round(canvas.clientWidth * scale);
    canvas.height = Math.round(height * scale);

    keys = [];
    for (const section of sections) {
      const box = section.getBoundingClientRect();
      const top = box.top + window.scrollY;
      for (const raw of JSON.parse(section.dataset.cam!) as Stop[]) {
        const stop = MOBILE.matches ? { ...raw, ...raw.mobile } : raw;
        const offset = stop.at === 'mid' ? (box.height - height) / 2 : stop.at * height;
        const scroll = Math.max(0, top + offset);
        const previous = keys.at(-1);
        let y = stop.y ?? 0;
        if (stop.waterline) {
          const waterline = Number(getComputedStyle(section).getPropertyValue('--wl')) / 100;
          y = (waterline - 0.5) * glassHeight(stop.h);
        } else if (stop.track && previous) {
          y = previous.y - ((scroll - previous.scroll) / height) * glassHeight(stop.h);
        }
        keys.push({
          scroll, y, h: stop.h, x: stop.x, dim: stop.dim ?? 0, line: stop.line ?? 0.12,
          eye: stop.eye ?? y + 0.3,
          linear: Boolean(stop.track),
        });
      }
    }
  }

  function target(scroll: number): View {
    const next = keys.findIndex((k) => k.scroll > scroll);
    if (next === 0) return keys[0];
    if (next === -1) return keys[keys.length - 1];
    const [a, b] = [keys[next - 1], keys[next]];
    let t = (scroll - a.scroll) / (b.scroll - a.scroll);
    if (!b.linear) t = t * t * (3 - 2 * t);
    const mix = (k: keyof View) => a[k] + (b[k] - a[k]) * t;
    return { y: mix('y'), h: mix('h'), x: mix('x'), eye: mix('eye'), dim: mix('dim'), line: mix('line') };
  }

  function draw() {
    const v = view!;
    const aspect = canvas.width / canvas.height;
    const dist = distance(v.h);
    const shift = (v.eye - v.y) / (TAN * (dist - GLASS));
    const x = (v.x - 0.5) * v.h * aspect;
    const camera = {
      uRes: [canvas.width, canvas.height] as [number, number],
      uTime: time, uAspect: aspect, uDist: dist, uEye: v.eye, uShift: shift, uTan: TAN, uGlass: GLASS,
    };
    const toScreen = (wx: number, wy: number, wz: number) => {
      const w = dist - wz;
      const ndcX = wx / (TAN * aspect * w);
      const ndcY = (wy - v.eye) / (TAN * w) + shift;
      return [((ndcX + 1) / 2) * canvas.clientWidth, ((1 - ndcY) / 2) * height];
    };

    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.disable(gl!.DEPTH_TEST);
    gl!.disable(gl!.BLEND);
    gl!.bindVertexArray(empty);
    background.use(camera);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);

    gl!.enable(gl!.BLEND);
    gl!.blendFunc(gl!.SRC_ALPHA, gl!.ONE_MINUS_SRC_ALPHA);
    gl!.bindVertexArray(berg);
    const waterlineY = toScreen(0, 0, GLASS)[1];
    gl!.enable(gl!.DEPTH_TEST);
    if (waterlineY > 0 && v.eye > 0) {
      gl!.clear(gl!.DEPTH_BUFFER_BIT);
      ice.use({ ...camera, uTurn: turn, uX: x, uMirror: -1, uDim: 0 });
      gl!.drawElements(gl!.TRIANGLES, bergData.indices.length, gl!.UNSIGNED_SHORT, 0);
    }
    gl!.clear(gl!.DEPTH_BUFFER_BIT);
    ice.use({ ...camera, uTurn: turn, uX: x, uMirror: 1, uDim: v.dim });
    gl!.drawElements(gl!.TRIANGLES, bergData.indices.length, gl!.UNSIGNED_SHORT, 0);
    gl!.disable(gl!.DEPTH_TEST);

    gl!.bindVertexArray(lines);
    line.use({ ...camera, uTurn: turn, uX: x, uReach: intro * 1.02, uSoft: 0.01 });
    gl!.drawArrays(gl!.TRIANGLES, 0, lineData.logoCount);
    const reach = Math.max(0, intro * 2 - 1) * Math.max(0, -v.y + v.h * v.line);
    line.use({ ...camera, uTurn: turn, uX: x, uReach: reach, uSoft: 0.12 });
    gl!.drawArrays(gl!.TRIANGLES, lineData.logoCount, lineData.threadCount);

    gl!.bindVertexArray(flakes);
    snow.use({ ...camera, uCenter: v.y, uSpan: v.h, uScale: canvas.width / canvas.clientWidth });
    gl!.drawArrays(gl!.POINTS, 0, SNOW);

    header?.classList.toggle('on-water', waterlineY < 40);
    for (const anchor of anchors) {
      const wy = Number(anchor.dataset.anchor);
      const [px, py] = toScreen(rightEdge(wy) * 0.8 + x, wy, 0);
      anchor.style.setProperty('--ax', `${px.toFixed(1)}px`);
      anchor.style.setProperty('--ay', `${py.toFixed(1)}px`);
    }
    if (stage) {
      const box = stage.getBoundingClientRect();
      stage.classList.toggle('is-open', -box.top > height * 0.5);
    }
  }

  function tick(now: number) {
    frame = 0;
    const dt = Math.min((now - last) / 1000 || 0, 0.1);
    last = now;
    const goal = target(window.scrollY);
    if (paused || !view) {
      view = { ...goal };
    } else {
      time += dt;
      intro = Math.min(1, intro + dt / 2.4);
      turn += (-0.12 + pointer * 0.16 + Math.sin(time * 0.16) * 0.05 - turn) * Math.min(1, dt * 2.5);
      // While the waterline cuts the headline, the camera must match the page exactly.
      const locked = keys[1]?.linear && window.scrollY < keys[1].scroll;
      const follow = locked ? 1 : 1 - Math.exp(-dt * 9);
      for (const k of ['y', 'h', 'x', 'eye', 'dim', 'line'] as const) view[k] += (goal[k] - view[k]) * follow;

      slow = dt > 0.028 ? slow + 1 : Math.max(0, slow - 1);
      if (slow > 45 && quality > 0.45) {
        quality *= 0.75;
        slow = 0;
        measure();
      }
    }
    draw();
    if (!paused) request();
  }

  function request() {
    if (!frame && !document.hidden) frame = requestAnimationFrame(tick);
  }

  function showPaused() {
    document.documentElement.classList.toggle('motion-paused', paused);
    if (!toggle) return;
    toggle.hidden = false;
    toggle.setAttribute('aria-pressed', String(paused));
  }

  toggle?.addEventListener('click', () => {
    paused = !paused;
    localStorage.setItem(PAUSE_KEY, paused ? '1' : '0');
    intro = paused ? 1 : intro;
    showPaused();
    request();
  });
  window.addEventListener('scroll', request, { passive: true });
  window.addEventListener('pointermove', (e) => { pointer = (e.clientX / width) * 2 - 1; }, { passive: true });
  document.addEventListener('visibilitychange', () => { last = performance.now(); request(); });
  canvas.addEventListener('webglcontextlost', () => document.documentElement.classList.replace('gl', 'no-gl'));
  new ResizeObserver(() => { measure(); request(); }).observe(document.body);

  showPaused();
  measure();
  request();
  return true;
}

const canvas = document.querySelector<HTMLCanvasElement>('[data-berg]');
if (canvas) {
  // Show the canvas first. A hidden canvas has no size to measure.
  const root = document.documentElement.classList;
  root.replace('no-gl', 'gl');
  try {
    if (!start(canvas)) root.replace('gl', 'no-gl');
  } catch (error) {
    console.error(error);
    root.replace('gl', 'no-gl');
  }
}
