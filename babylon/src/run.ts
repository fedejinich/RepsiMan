export const STEP = 1 / 60;
export const course = {
  speed: 12.15,
  sideSpeed: 4.5,
  roadEdge: 2.9,
  carHalfWidth: 1.03,
  carHalfLength: 2.125,
  contactTick: 334,
  stepSeconds: 14 / 60,
};
export type Result = 'running' | 'crash' | 'dodged' | 'delivered';
export type Run = {
  state: Result;
  ticks: number;
  x: number;
  y: number;
  z: number;
  air: number;
  heldTicks: number;
  progress: number;
  phase: number;
  crossed: boolean;
};
export type Input = { steer: number; jump: boolean; held: boolean };
export type Cue = 'step' | 'jump' | 'land' | 'crash' | 'delivered';
export function newRun(): Run {
  return {
    state: 'running',
    ticks: 0,
    x: 0,
    y: 0,
    z: 0,
    air: 0,
    heldTicks: 0,
    progress: 0,
    phase: 0,
    crossed: false,
  };
}

// Sparse spawn-relative samples. The private renderer uses the full captured vehicle track.
const path = [
  [0, 10.2, 75.82],
  [236, 10.2, 75.82],
  [270, 5.1, 75.82],
  [300, 0.94, 74.17],
  [320, -0.66, 71.58],
  [330, -0.92, 70.09],
] as const;
export function traffic(ticks: number) {
  for (let i = 1; i < path.length; i++) {
    const [b, bx, bz] = path[i]!;
    if (ticks > b) continue;
    const [a, ax, az] = path[i - 1]!;
    const t = (ticks - a) / (b - a);
    return { x: ax + (bx - ax) * t, z: az + (bz - az) * t };
  }
  return { x: -0.92, z: 70.09 - (ticks - 330) * 0.15 };
}

// Centimetres above the floor on successive 30 Hz updates for the two measured input fixtures.
const tap = [20, 40, 55, 68, 81, 94, 102, 105, 103, 96, 84, 67, 45, 18, 0];
const hold = [20, 40, 55, 68, 81, 94, 109, 124, 139, 149, 154, 154, 149, 139, 124, 104, 79, 49, 14, 0];
function sampleHeight(samples: number[], index: number) {
  const i = Math.floor(index),
    mix = index - i;
  return ((samples[i] ?? 0) * (1 - mix) + (samples[i + 1] ?? 0) * mix) / 100;
}

export function advance(run: Run, input: Input): Cue[] {
  if (run.state !== 'running') return [];
  const c = course;
  const cues: Cue[] = [];
  const oldGap = traffic(run.ticks).z - run.z;
  const oldPhase = run.phase;
  run.ticks++;
  run.z = run.ticks * STEP * c.speed;
  run.x = Math.max(-c.roadEdge, Math.min(c.roadEdge, run.x + input.steer * c.sideSpeed * STEP));
  if (input.jump && run.air === 0) {
    run.air = 1;
    run.heldTicks = 0;
    cues.push('jump');
  }
  if (run.air > 0) {
    if (input.held && run.heldTicks === run.air - 1) run.heldTicks++;
    const sustain = Math.min(1, Math.max(0, (run.heldTicks - 8) / 12));
    const index = (run.air - 1) / 2;
    const shortY = sampleHeight(tap, index);
    run.y = shortY + (sampleHeight(hold, index) - shortY) * sustain;
    run.progress = Math.min(1, index / (tap.length - 1 + (hold.length - tap.length) * sustain));
    run.air++;
    if (run.y === 0) {
      run.air = 0;
      run.progress = 0;
      run.y = 0;
      cues.push('land');
    }
  }
  run.phase += (STEP * Math.PI) / c.stepSeconds;
  if (
    run.air === 0 &&
    !cues.includes('land') &&
    Math.floor(run.phase / Math.PI) > Math.floor(oldPhase / Math.PI)
  )
    cues.push('step');

  const car = traffic(run.ticks);
  const gap = car.z - run.z;
  const dx = Math.abs(run.x - car.x);
  // Approximate contact volume fitted to the neutral, short-jump and held-jump replay outcomes.
  const contactDepth = 1.9;
  const height = 0.2 + Math.max(0, 1 - Math.abs(gap) / contactDepth) * (dx < 0.67 ? 1.19 : 0.55);
  if (Math.abs(gap) <= contactDepth && dx <= c.carHalfWidth + 0.18 && run.y < height) {
    run.state = 'crash';
    cues.push('crash');
  } else if (oldGap > 0 && gap <= 0 && dx <= c.carHalfWidth && run.y >= height) {
    run.crossed = true;
  } else if (gap < -c.carHalfLength - 0.14 && run.air === 0) {
    run.state = run.crossed ? 'delivered' : 'dodged';
    if (run.crossed) cues.push('delivered');
  }
  return cues;
}

export function prompt(run: Run) {
  if (run.state !== 'running') return run.state === 'crash' ? '¡Choque!' : '¡Pasaste!';
  if (run.air) return 'Prepará la caída';
  if (run.ticks > course.contactTick) return 'Auto de frente';
  if (run.ticks >= 315) return '¡Saltá ahora!';
  if (run.ticks >= 254) return 'Se viene el celeste';
  return 'Quedate en el medio';
}
