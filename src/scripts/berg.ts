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
  /** For screens where the diagram is a list. Applies after `mobile`. */
  list?: Partial<Stop>;
  /** For landscape phones. Applies last. */
  short?: Partial<Stop>;
}
interface View {
  y: number;
  h: number;
  x: number;
  eye: number;
  dim: number;
  line: number;
  /** Opacity of the coral line under the water. */
  ink: number;
}
interface Key extends View {
  section: HTMLElement;
  scroll: number;
  linear: boolean;
}

const TAN = 0.25;
const GLASS = 2.6;
const MOBILE = window.matchMedia('(max-width: 60rem)');
const SHORT = window.matchMedia('(max-height: 34rem)');
// The diagram is a list on these screens. global.css has the same query.
const LIST = window.matchMedia('(max-height: 34rem), (max-width: 34rem)');
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)');
const KEEL = -9.8;
const BERG_STRIDE = 9;
const IDLE_AFTER = 4000;
const MIN_QUALITY = 0.6;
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
    ['aPos', 'aNormal', 'aEdge'].forEach((name, i) => gl!.bindAttribLocation(p, i, name));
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

  /** Each attribute has 3 floats. */
  function mesh(data: Float32Array, stride = 3) {
    const vao = gl!.createVertexArray();
    gl!.bindVertexArray(vao);
    gl!.bindBuffer(gl!.ARRAY_BUFFER, gl!.createBuffer());
    gl!.bufferData(gl!.ARRAY_BUFFER, data, gl!.STATIC_DRAW);
    for (let i = 0; i < stride / 3; i++) {
      gl!.enableVertexAttribArray(i);
      gl!.vertexAttribPointer(i, 3, gl!.FLOAT, false, stride * 4, i * 12);
    }
    return vao;
  }

  const background = program(shaders.backgroundVertex, shaders.backgroundFragment);
  const ice = program(shaders.bergVertex, shaders.bergFragment);
  const line = program(shaders.lineVertex, shaders.lineFragment);
  const snow = program(shaders.snowVertex, shaders.snowFragment);

  const empty = gl.createVertexArray();
  const bergData = bergMesh();
  const berg = mesh(bergData, BERG_STRIDE);
  const lineData = lineMesh();
  const lines = mesh(lineData.data);
  const SNOW = 280;
  const flakes = mesh(Float32Array.from({ length: SNOW * 3 }, () => Math.random()));

  const header = document.querySelector<HTMLElement>('[data-header]');
  const toggles = [...document.querySelectorAll<HTMLButtonElement>('[data-motion]')];
  const sections = [...document.querySelectorAll<HTMLElement>('[data-cam]')];
  const stage = document.querySelector<HTMLElement>('[data-stage]');
  const anchors = [...document.querySelectorAll<HTMLElement>('[data-anchor]')];

  // Page layout uses svh. The canvas uses lvh. On phones the two are different.
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;height:100svh';
  document.body.append(probe);

  let keys: Key[] = [];
  let width = 0;
  let height = 0;
  let small = 0;
  let quality = 1;
  let view: View | null = null;
  let time = 4;
  let last = 0;
  let turn = 0;
  let pointer = 0;
  let lastInput = 0;
  let skip = false;
  let frame = 0;
  const shouldPause = () => REDUCED.matches || localStorage.getItem(PAUSE_KEY) === '1';
  let paused = shouldPause();
  let intro = paused ? 1 : 0;

  function measure() {
    width = window.innerWidth;
    // The canvas is taller than the visible area when mobile browser bars show.
    height = canvas.clientHeight;
    small = probe.clientHeight;
    const scale = Math.min(window.devicePixelRatio || 1, 1.75) * quality;
    canvas.width = Math.round(canvas.clientWidth * scale);
    canvas.height = Math.round(height * scale);

    keys = [];
    for (const section of sections) {
      const box = section.getBoundingClientRect();
      const top = box.top + window.scrollY;
      for (const raw of JSON.parse(section.dataset.cam!) as Stop[]) {
        const stop = { ...raw, ...(MOBILE.matches && raw.mobile), ...(LIST.matches && raw.list), ...(SHORT.matches && raw.short) };
        const offset = stop.at === 'mid' ? (box.height - height) / 2 : stop.at * height;
        const scroll = Math.max(0, top + offset);
        const previous = keys.at(-1);
        let y = stop.y ?? 0;
        if (stop.waterline) {
          const waterline = Number(getComputedStyle(section).getPropertyValue('--wl')) / 100;
          y = ((waterline * small) / height - 0.5) * glassHeight(stop.h);
        } else if (stop.track && previous) {
          y = previous.y - ((scroll - previous.scroll) / height) * glassHeight(stop.h);
        }
        keys.push({
          section, scroll, y, h: stop.h, x: stop.x, dim: stop.dim ?? 0, line: stop.line ?? 0.12, ink: 1,
          eye: stop.eye ?? y + 0.3,
          linear: Boolean(stop.track),
        });
      }
    }
    // Without motion, each section holds one view: the view of its last stop.
    if (paused) {
      for (let i = keys.length - 2; i >= 0; i--) {
        const [a, b] = [keys[i], keys[i + 1]];
        if (a.section === b.section && !b.linear) keys[i] = { ...b, scroll: a.scroll, linear: a.linear };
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
    // While the ice changes sides, it crosses the text. Hide the line and dim the ice.
    const crossing = Math.abs(b.x - a.x) > 0.1 ? 1 - Math.abs(2 * t - 1) : 0;
    const ink = Math.max(0, 1 - crossing * 5);
    // Without motion, change the view in one step. The line and the ice still fade near the text.
    if (paused && !b.linear) t = Math.round(t);
    const mix = (k: keyof View) => a[k] + (b[k] - a[k]) * t;
    return { y: mix('y'), h: mix('h'), x: mix('x'), eye: mix('eye'), dim: Math.min(0.8, mix('dim') + crossing * 0.45), line: mix('line'), ink };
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
    const drawIce = (mirror: number, dim: number) => {
      gl!.clear(gl!.DEPTH_BUFFER_BIT);
      ice.use({ ...camera, uTurn: turn, uX: x, uMirror: mirror, uDim: dim });
      gl!.drawArrays(gl!.TRIANGLES, 0, bergData.length / BERG_STRIDE);
    };
    if (waterlineY > 0 && v.eye > 0) drawIce(-1, 0);
    if (toScreen(0, KEEL, 0)[1] > 0) drawIce(1, v.dim);
    gl!.disable(gl!.DEPTH_TEST);

    gl!.bindVertexArray(lines);
    line.use({ ...camera, uTurn: turn, uX: x, uReach: intro * 1.02, uSoft: 0.01, uAlpha: 1 });
    gl!.drawArrays(gl!.TRIANGLES, 0, lineData.logoCount);
    const reach = Math.max(0, intro * 2 - 1) * Math.max(0, -v.y + v.h * v.line);
    line.use({ ...camera, uTurn: turn, uX: x, uReach: reach, uSoft: 0.12, uAlpha: v.ink });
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
      // Close the labels when the pinned view starts to leave, before they reach the sky.
      const open = box.top < -0.15 * small && box.bottom > 0.92 * small;
      stage.classList.toggle('is-open', LIST.matches || open);
    }
  }

  // Lower the resolution only while that makes frames faster. Some devices limit
  // the frame rate, and a lower resolution does not help them.
  let samples: number[] = [];
  let before = 0;
  let settled = false;
  function adapt(dt: number) {
    if (settled) return;
    samples.push(dt);
    if (samples.length < 45) return;
    const typical = samples.sort((a, b) => a - b)[22];
    samples = [];
    if (before && typical > before * 0.9) {
      quality = Math.min(1, quality / 0.8);
      settled = true;
    } else if (typical > 0.024 && quality * 0.8 >= MIN_QUALITY) {
      before = typical;
      quality *= 0.8;
    } else {
      settled = quality < 1;
      return;
    }
    measure();
  }

  function tick(now: number) {
    frame = 0;
    // Without input, draw every second frame.
    const idle = now - lastInput > IDLE_AFTER;
    skip = idle && !skip;
    if (skip && !paused && view) {
      request();
      return;
    }
    const dt = Math.min((now - last) / 1000 || 0, 0.1);
    last = now;
    const goal = target(window.scrollY);
    if (paused || !view) {
      view = { ...goal };
    } else {
      time += dt;
      intro = Math.min(1, intro + dt / 2.4);
      turn += (pointer * 0.07 + Math.sin(time * 0.16) * 0.03 - turn) * Math.min(1, dt * 2.5);
      // While the waterline cuts the headline, the camera must match the page exactly.
      const locked = keys[1]?.linear && window.scrollY < keys[1].scroll;
      const follow = locked ? 1 : 1 - Math.exp(-dt * 9);
      for (const k of ['y', 'h', 'x', 'eye', 'dim', 'line', 'ink'] as const) view[k] += (goal[k] - view[k]) * follow;

      if (!idle) adapt(dt);
    }
    draw();
    if (!paused) request();
  }

  function request() {
    if (!frame && !document.hidden) frame = requestAnimationFrame(tick);
  }

  function showPaused() {
    document.documentElement.classList.toggle('motion-paused', paused);
    for (const toggle of toggles) {
      toggle.hidden = false;
      toggle.setAttribute('aria-pressed', String(paused));
    }
  }

  function setPaused(value: boolean) {
    paused = value;
    if (paused) intro = 1;
    showPaused();
    measure();
    request();
  }

  for (const toggle of toggles) {
    toggle.addEventListener('click', () => {
      localStorage.setItem(PAUSE_KEY, paused ? '0' : '1');
      setPaused(!paused);
    });
  }
  REDUCED.addEventListener('change', () => setPaused(shouldPause()));
  const onInput = () => { lastInput = performance.now(); request(); };
  window.addEventListener('scroll', onInput, { passive: true });
  window.addEventListener('pointermove', (e) => {
    pointer = (e.clientX / width) * 2 - 1;
    lastInput = performance.now();
  }, { passive: true });
  document.addEventListener('visibilitychange', () => { last = performance.now(); request(); });
  canvas.addEventListener('webglcontextlost', () => document.documentElement.classList.replace('gl', 'no-gl'));
  const resized = new ResizeObserver(() => { settled = false; before = 0; samples = []; measure(); request(); });
  resized.observe(document.body);
  resized.observe(canvas);

  showPaused();
  measure();
  request();
  return true;
}

const canvas = document.querySelector<HTMLCanvasElement>('[data-berg]');
if (canvas) {
  const root = document.documentElement.classList;
  try {
    if (!start(canvas)) root.replace('gl', 'no-gl');
  } catch (error) {
    console.error(error);
    root.replace('gl', 'no-gl');
  }
}
