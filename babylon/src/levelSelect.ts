import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import './levelSelect.css';

const levels = [{ id: 'barrio', label: 'El barrio' }] as const;
type LevelId = (typeof levels)[number]['id'];
type Page = 'new' | 'levels';
type MenuOptions = {
  host: HTMLElement;
  onPlay: (level: LevelId) => void;
  onBack: () => void;
};

type Face = { vertices: Vector3[]; color: readonly [number, number, number] };
function capMesh(): Face[] {
  const faces: Face[] = [];
  const coral = [197, 79, 58] as const;
  const crown = (angle: number, latitude: number) =>
    new Vector3(
      43 * Math.sin(angle) * Math.cos(latitude),
      46 * Math.sin(latitude),
      41 * Math.cos(angle) * Math.cos(latitude),
    );
  for (let column = 0; column < 16; column++) {
    const a = (column * Math.PI) / 8,
      b = ((column + 1) * Math.PI) / 8;
    const upperA = crown(a, 0),
      upperB = crown(b, 0);
    const cuff = new Vector3(0, -4, 0);
    faces.push({ vertices: [upperA.add(cuff), upperB.add(cuff), upperB, upperA], color: [162, 57, 41] });
    for (let row = 0; row < 4; row++) {
      const low = (row * Math.PI) / 8,
        high = ((row + 1) * Math.PI) / 8;
      faces.push({ vertices: [crown(a, low), crown(b, low), crown(b, high), crown(a, high)], color: coral });
    }
  }
  const brim = (angle: number, outer: boolean) =>
    new Vector3(
      (outer ? 45 : 43) * Math.sin(angle),
      outer ? -6 + 4 * Math.cos(angle) : -2,
      (outer ? 72 : 41) * Math.cos(angle) + (outer ? 7 : 0),
    );
  for (let i = -5; i < 5; i++) {
    const a = i * 0.3,
      b = (i + 1) * 0.3;
    faces.push({
      vertices: [brim(a, false), brim(a, true), brim(b, true), brim(b, false)],
      color: [164, 56, 42],
    });
  }
  faces.push({
    vertices: Array.from({ length: 16 }, (_, n) => crown((-n * Math.PI) / 8, 0).add(new Vector3(0, -4, 0))),
    color: [60, 26, 24],
  });
  const stitch = (x: number, y: number) =>
    new Vector3(x, y, 42 * Math.sqrt(1 - (x / 43) ** 2 - (y / 46) ** 2));
  for (const side of [-1, 1]) {
    const outline = [
      [0, 18],
      [2, 21],
      [5, 22],
      [10, 19],
      [13, 19],
      [15, 21],
      [14, 17],
      [10, 15],
      [6, 15],
      [2, 17],
      [0, 16],
    ];
    const points = outline.map(([x = 0, y = 0]) => stitch(x * side, y));
    faces.push({ vertices: side === 1 ? points.reverse() : points, color: [244, 222, 198] });
  }
  return faces;
}

const cap = capMesh();
function drawCap(ctx: CanvasRenderingContext2D, time: number) {
  const rotation = Matrix.RotationYawPitchRoll(
    -0.1 - time * 0.52,
    0.13 + 0.09 * Math.sin(time),
    -0.17 * Math.cos(time * 0.9),
  );
  const light = new Vector3(-0.4, 0.7, 0.6);
  const polygons = cap
    .map(({ vertices, color }) => {
      const points = vertices.map((v) => Vector3.TransformCoordinates(v, rotation));
      const [a, b, c] = points;
      const normal = a && b && c ? Vector3.Cross(b.subtract(a), c.subtract(a)).normalize() : Vector3.Zero();
      const shade = 0.46 + 0.48 * Math.max(0, Vector3.Dot(normal, light));
      return { points, shade, color, depth: points.reduce((sum, p) => sum + p.z, 0) / points.length };
    })
    .sort((a, b) => a.depth - b.depth);
  const y = 14 + 2 * Math.sin(time * 1.1);
  for (const { points, shade, color } of polygons) {
    ctx.beginPath();
    points.forEach((p, index) => {
      const scale = 270 / (270 - p.z);
      const x = Math.round(p.x * scale),
        py = Math.round(y - p.y * scale);
      if (index) ctx.lineTo(x, py);
      else ctx.moveTo(x, py);
    });
    ctx.closePath();
    ctx.fillStyle = `rgb(${color.map((c) => Math.round(c * shade)).join(',')})`;
    ctx.fill();
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineWidth = 0.65;
    ctx.stroke();
  }
}

type Row = { label: string; x: number; y: number; width: number; left?: boolean; button?: HTMLButtonElement };
function drawRow(ctx: CanvasRenderingContext2D, row: Row, offset: number, selected: boolean) {
  const { x, y, width, left, label } = row;
  ctx.save();
  ctx.translate(Math.round(x + offset), y);
  if (selected) {
    ctx.strokeStyle = '#ffda00';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(left ? -11 : -width / 2, -11.5, width, 23, 11.5);
    ctx.stroke();
  }
  ctx.transform(1.11, 0, -0.28, 1, 0, 0);
  ctx.textAlign = left ? 'left' : 'center';
  ctx.font = 'bold 15px Arial, sans-serif';
  ctx.textBaseline = 'alphabetic';
  ctx.lineWidth = 0.55;
  ctx.fillStyle = selected ? '#ffed00' : '#fffdfc';
  ctx.strokeStyle = ctx.fillStyle;
  const text = label.toLocaleUpperCase('es-AR');
  const max = (width - (left ? 17 : 9)) / 1.11;
  ctx.strokeText(text, 0, 5, max);
  ctx.fillText(text, 0, 5, max);
  ctx.restore();
}

export function mountLevelSelect({ host, onPlay, onBack }: MenuOptions) {
  const screen = document.createElement('section');
  screen.className = 'ps-menu';
  screen.hidden = true;
  const frame = document.createElement('div');
  frame.className = 'ps-menu-frame';
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 240;
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('The level menu needs a 2D canvas.');
  frame.append(canvas);
  screen.append(frame);
  host.append(screen);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let portrait: HTMLImageElement | undefined;
  let page: Page = 'new';
  let rows: Row[] = [];
  let entered = 0,
    opened = 0,
    lastPaint = -Infinity,
    raf = 0;
  let leaving: { at: number; next: () => void } | undefined;

  function close() {
    screen.hidden = true;
    cancelAnimationFrame(raf);
    leaving = undefined;
  }
  function leave(next: () => void) {
    if (!leaving) leaving = { at: performance.now(), next };
  }
  function back() {
    if (page === 'levels') leave(() => show('new'));
    else
      leave(() => {
        close();
        onBack();
      });
  }
  function show(next: Page) {
    page = next;
    entered = performance.now();
    for (const row of rows) row.button?.remove();
    rows = [];
    const button = (row: Row, id: string, action: () => void) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.id = `menu-${id}`;
      el.textContent = row.label;
      const x = row.left ? row.x - 11 : row.x - row.width / 2;
      el.style.cssText = `left:${(x / 320) * 100}%;top:${((row.y - 12) / 240) * 100}%;width:${(row.width / 320) * 100}%;height:10%`;
      el.addEventListener('click', action);
      el.addEventListener('pointerenter', (event) => {
        if (event.pointerType === 'mouse') el.focus({ preventScroll: true });
      });
      frame.append(el);
      rows.push({ ...row, button: el });
      return el;
    };
    if (next === 'new') {
      screen.setAttribute('aria-label', 'Menú principal');
      button({ label: 'Nueva partida', x: 160, y: 67, width: 153 }, 'new', () => leave(() => show('levels')));
      button({ label: 'Volver', x: 160, y: 91, width: 153 }, 'back', back);
    } else {
      screen.setAttribute('aria-label', 'Selección de nivel');
      const heading = { label: '', x: 160, y: 71, width: 120 };
      rows.push({ label: 'Nueva partida', x: 160, y: 38, width: 180 }, heading, {
        label: 'Niveles',
        x: 32,
        y: 103,
        width: 121,
        left: true,
      });
      levels.forEach((level, i) => {
        const number = `Nivel ${i + 1}`;
        const el = button(
          { label: `${number} · ${level.label}`, x: 32, y: 135 + 32 * i, width: 163, left: true },
          `level-${level.id}`,
          () =>
            leave(() => {
              close();
              onPlay(level.id);
            }),
        );
        el.addEventListener('focus', () => {
          heading.label = number;
        });
      });
      button({ label: 'Volver', x: 32, y: 135 + 32 * levels.length, width: 121, left: true }, 'back', back);
    }
    rows.find((row) => row.button)?.button?.focus({ preventScroll: true });
  }
  screen.addEventListener('pointerdown', (e) => {
    if (!(e.target instanceof HTMLButtonElement)) e.preventDefault();
  });
  screen.addEventListener('keydown', (e) => {
    const buttons = rows.flatMap((row) => (row.button ? [row.button] : []));
    const index = buttons.findIndex((el) => el === document.activeElement);
    if (e.key === 'Escape' || e.key === 'Backspace') {
      if (!e.repeat) back();
    } else if (e.key.startsWith('Arrow') || e.key === 'Tab') {
      const step = (e.key === 'Tab' ? e.shiftKey : e.key === 'ArrowUp' || e.key === 'ArrowLeft') ? -1 : 1;
      buttons[(index + step + buttons.length) % buttons.length]?.focus({ preventScroll: true });
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (!e.repeat) buttons[index]?.click();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  });
  const paint = (now: number) => {
    if (leaving && (motion.matches || now - leaving.at >= 280)) {
      const { next } = leaving;
      leaving = undefined;
      next();
    }
    if (screen.hidden) return;
    raf = requestAnimationFrame(paint);
    if (now - lastPaint < 1000 / 30) return;
    lastPaint = now;
    ctx.fillStyle = 'black';
    ctx.fillRect(0, 0, 320, 240);
    const time = motion.matches ? 0 : (now - opened) / 1000;
    ctx.save();
    if (page === 'new') ctx.translate(160, 169);
    else {
      ctx.translate(255, 145);
      ctx.scale(0.76, 0.76);
    }
    if (portrait?.naturalWidth) {
      const scale = Math.min(98 / portrait.naturalHeight, 112 / portrait.naturalWidth);
      const w = portrait.naturalWidth * scale,
        h = portrait.naturalHeight * scale;
      ctx.save();
      ctx.translate(0, 2 * Math.sin(time));
      ctx.rotate(Math.sin(time * 0.8) * 0.15);
      ctx.scale(0.92 + Math.cos(time * 0.7) * 0.08, 1);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(portrait, -w / 2, -h / 2, w, h);
      ctx.restore();
    } else drawCap(ctx, time);
    ctx.restore();
    rows.forEach((row, index) => {
      ctx.save();
      if (page === 'levels' && row.left) {
        ctx.beginPath();
        ctx.rect(0, 0, 200, 240);
        ctx.clip();
      }
      const age = now - (leaving?.at ?? entered) - index * 17;
      const t = Math.min(1, Math.max(0, age / 185));
      const offset = motion.matches ? 0 : leaving ? 360 * t * t : -360 * (1 - t) ** 2;
      if (offset !== 0) {
        for (let n = 3; n > 0; n--) {
          ctx.globalAlpha = 0.25 / n;
          drawRow(ctx, row, offset - (4 + Math.min(Math.abs(offset), 20)) * n, false);
        }
        ctx.globalAlpha = 1;
      }
      drawRow(ctx, row, offset, !leaving && offset === 0 && row.button === document.activeElement);
      ctx.restore();
    });
  };
  return {
    open() {
      if (!screen.hidden) return;
      if (!portrait) {
        portrait = new Image();
        portrait.src = '/__private/kusne-head.webp';
      }
      screen.hidden = false;
      opened = performance.now();
      show('new');
      paint(opened);
    },
    close,
    dispose() {
      close();
      screen.remove();
    },
  };
}
