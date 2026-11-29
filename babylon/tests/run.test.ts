import { test } from 'node:test';
import assert from 'node:assert/strict';
import { advance, newRun, traffic } from '../src/run.ts';
import type { Cue, Input } from '../src/run.ts';

const neutral = { steer: 0, jump: false, held: false };
function replay(input: (tick: number) => Input = () => neutral) {
  const run = newRun();
  const events: { tick: number; cue: Cue }[] = [];
  const samples = [];
  while (run.state === 'running' && run.ticks < 600) {
    for (const cue of advance(run, input(run.ticks))) events.push({ tick: run.ticks, cue });
    samples.push({ ...run });
  }
  return { run, events, samples };
}
const jump = (tick: number, duration: number) => (t: number) => ({
  steer: 0,
  jump: t === tick,
  held: t >= tick && t < tick + duration,
});

test('neutral run passes early traffic and hits the oncoming car on native frame 2153', () => {
  const { run, events } = replay();
  assert.equal(run.state, 'crash');
  assert.equal(1819 + run.ticks, 2153);
  assert.equal(events.at(-1)?.cue, 'crash');
  assert.ok(traffic(300).z > traffic(336).z);
});
test('right dodge passes safely without being awarded a jump delivery', () => {
  const { run } = replay((t) => ({ ...neutral, steer: t >= 300 && t < 336 ? 1 : 0 }));
  assert.equal(run.state, 'dodged');
});
test('holding jump extends the flight and neither arc plays airborne footsteps', () => {
  const duration = (held: number) => {
    const { events } = replay(jump(60, held));
    const start = events.find((e) => e.cue === 'jump')!;
    const end = events.find((e) => e.cue === 'land')!;
    assert.equal(
      events.filter((e) => e.cue === 'step' && e.tick >= start.tick && e.tick <= end.tick).length,
      0,
    );
    return end.tick - start.tick;
  };
  assert.equal(duration(8), 28);
  assert.equal(duration(48), 38);
});
test('a clean jump ends only after passing the car AND landing', () => {
  const { run, events, samples } = replay(jump(324, 48));
  assert.ok(samples.some((s) => s.crossed && s.y > 0 && s.state === 'running'));
  assert.equal(run.state, 'delivered');
  assert.equal(run.y, 0);
  assert.equal(events.at(-2)?.cue, 'land');
  assert.equal(events.at(-1)?.cue, 'delivered');
  assert.ok(run.z > traffic(run.ticks).z);
});
test('sampled original jump windows distinguish short, held, and late inputs', () => {
  const atFrame = (frame: number, held: number) => replay(jump(frame - 1820, held)).run.state;
  for (const frame of [2141, 2147, 2151]) assert.equal(atFrame(frame, 8), 'delivered');
  assert.equal(atFrame(2135, 8), 'crash');
  assert.equal(atFrame(2135, 48), 'delivered');
  for (const frame of [2155, 2157]) assert.equal(atFrame(frame, 48), 'crash');
});
test('steering stops on release and stays inside the street', () => {
  const { samples } = replay((t) => ({ ...neutral, steer: t < 24 ? 1 : t >= 140 ? -1 : 0 }));
  assert.equal(samples[24]?.x, samples[130]?.x);
  assert.ok(Math.abs((samples[24]?.x ?? 0) - 1.8) < 1e-9);
  assert.ok((samples[220]?.x ?? -10) >= -3);
});
