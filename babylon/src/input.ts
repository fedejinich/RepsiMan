import type { Input } from './run';

export function controls(
  buttons: { left: HTMLElement; right: HTMLElement; jump: HTMLElement },
  active: () => boolean,
) {
  const keys = new Set<string>();
  const pointers = new Map<number, number>();
  const jumpKeys = ['Space', 'ArrowUp', 'KeyW'];
  const leftKeys = ['ArrowLeft', 'KeyA'];
  const rightKeys = ['ArrowRight', 'KeyD'];
  let pending = false;
  window.addEventListener('keydown', (e) => {
    if (
      !active() ||
      e.altKey ||
      e.metaKey ||
      e.ctrlKey ||
      ![...jumpKeys, ...leftKeys, ...rightKeys].includes(e.code)
    )
      return;
    e.preventDefault();
    if (!e.repeat && jumpKeys.includes(e.code)) pending = true;
    keys.add(e.code);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  for (const [el, direction] of [
    [buttons.left, -1],
    [buttons.right, 1],
    [buttons.jump, 0],
  ] as const) {
    el.addEventListener('pointerdown', (e) => {
      if (!active()) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, direction);
      if (!direction) pending = true;
    });
    el.addEventListener('lostpointercapture', (e) => pointers.delete(e.pointerId));
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  const reset = () => {
    keys.clear();
    pointers.clear();
    pending = false;
  };
  window.addEventListener('blur', reset);
  return {
    reset,
    sample(): Input {
      const held = [...pointers.values()];
      const left = leftKeys.some((k) => keys.has(k)) || held.includes(-1);
      const right = rightKeys.some((k) => keys.has(k)) || held.includes(1);
      const jump = pending;
      pending = false;
      return {
        steer: Number(right) - Number(left),
        jump,
        held: jumpKeys.some((k) => keys.has(k)) || held.includes(0),
      };
    },
  };
}
