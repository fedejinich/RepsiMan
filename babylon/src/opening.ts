import { drawTitleRoad } from './titlePlate';
import { approachDuration, mountTitlePerformer } from './titleStage';

function node<T extends HTMLElement>(id: string, type: { new (): T }) {
  const el = document.getElementById(id);
  if (!(el instanceof type)) throw new Error(`Missing opening element: ${id}`);
  return el;
}

type Phase = 'ready' | 'film' | 'approach' | 'menu' | 'error';

export async function opening({ onGesture, onMenu }: { onGesture: () => void; onMenu: () => void }) {
  const frame = node('title-frame', HTMLElement);
  const video = node('movie', HTMLVideoElement);
  const start = node('start', HTMLButtonElement);
  const skip = node('skip', HTMLButtonElement);
  const error = node('film-error', HTMLElement);
  drawTitleRoad(node('road', HTMLCanvasElement));
  const performer = await mountTitlePerformer(node('performer', HTMLCanvasElement));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const fadeSeconds = 0.22;
  let phase: Phase = 'ready';
  let seconds = 0;
  video.volume = 0.72;

  function setPhase(next: Phase) {
    phase = next;
    frame.dataset.phase = next;
    video.hidden = next !== 'film';
    start.hidden = next !== 'ready' && next !== 'error';
    start.textContent = next === 'error' ? 'Reintentar' : 'Iniciar juego';
    skip.hidden = next !== 'film' && next !== 'approach';
    error.hidden = next !== 'error';
  }
  function stop() {
    performer.silence();
    video.onended = video.onerror = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
  function launch() {
    stop();
    frame.style.removeProperty('--shot-opacity');
    setPhase('ready');
    performer.frame('launch');
    start.focus({ preventScroll: true });
  }
  function menu() {
    performer.silence();
    setPhase('menu');
    video.loop = true;
    video.src = '/__private/title.wav';
    void video.play().catch(() => {});
    onMenu();
  }
  function approach() {
    stop();
    if (reduced.matches) return menu();
    seconds = 0;
    setPhase('approach');
    performer.frame(0);
  }
  function failed() {
    if (phase !== 'film') return;
    stop();
    setPhase('error');
    start.focus({ preventScroll: true });
  }
  start.onclick = () => {
    onGesture();
    performer.unlockSound();
    setPhase('film');
    video.loop = false;
    video.src = '/__private/opening-full.mp4';
    video.onerror = failed;
    video.onended = approach;
    void video.play().catch((reason: unknown) => {
      if (!(reason instanceof DOMException && reason.name === 'AbortError')) failed();
    });
    skip.focus({ preventScroll: true });
  };
  skip.onclick = () => {
    if (phase === 'film') approach();
    else if (phase === 'approach') menu();
  };
  window.addEventListener('keydown', (e) => {
    if (frame.closest('[hidden]') || e.altKey || e.metaKey || e.ctrlKey) return;
    if (e.repeat && ['Space', 'Enter', 'Escape'].includes(e.code)) e.preventDefault();
    else if (e.code === 'Escape' && !skip.hidden) {
      e.preventDefault();
      skip.click();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      performer.silence();
      video.pause();
    } else if (video.hasAttribute('src')) void video.play().catch(() => {});
  });
  return {
    launch,
    stop,
    mute(muted: boolean) {
      video.muted = muted;
      performer.mute(muted);
      if (!muted && phase !== 'ready') performer.unlockSound();
    },
    tick(dt: number) {
      if (phase !== 'approach') return;
      seconds += dt;
      performer.frame(Math.min(seconds, approachDuration));
      if (seconds >= approachDuration + fadeSeconds) menu();
      else if (seconds > approachDuration)
        frame.style.setProperty('--shot-opacity', String(1 - (seconds - approachDuration) / fadeSeconds));
    },
  };
}
