import { drawTitleLettering, drawTitleRoad } from './titlePlate';
import { mountTitlePerformer } from './titleStage';
import authoredFilm from './media/intro.mp4?url';
import authoredTheme from './media/intro-theme.wav?url';

// Track 7 time at the final frame of the local cut (tools/title/README.md).
const nativeThemeOffset = 6.49;

function node<T extends HTMLElement>(id: string, type: { new (): T }) {
  const el = document.getElementById(id);
  if (!(el instanceof type)) throw new Error(`Missing opening element: ${id}`);
  return el;
}

type Phase = 'ready' | 'film' | 'approach' | 'title';

export async function opening({
  privateMode,
  active,
  onGesture,
  onStart,
}: {
  privateMode: boolean;
  active: () => boolean;
  onGesture: () => void;
  onStart: () => void;
}) {
  const frame = node('title-frame', HTMLElement);
  const video = node('movie', HTMLVideoElement);
  const start = node('start', HTMLButtonElement);
  const replay = node('replay', HTMLButtonElement);
  const skip = node('skip', HTMLButtonElement);
  const hint = node('unlock-hint', HTMLElement);
  drawTitleRoad(node('road', HTMLCanvasElement));
  drawTitleLettering(node('lettering', HTMLCanvasElement));
  const performer = await mountTitlePerformer(node('performer', HTMLCanvasElement), privateMode);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let phase: Phase = 'ready';
  let seconds = 0;
  let generation = 0;
  let lastMediaTime = 0;
  let stalledSeconds = 0;
  let nativeFilm = false;
  video.volume = 0.72;

  function setPhase(next: Phase) {
    phase = next;
    frame.dataset.phase = next;
    video.hidden = next !== 'film';
    start.hidden = next !== 'ready' && next !== 'title';
    start.setAttribute('aria-label', next === 'ready' ? 'Ver introducción' : 'Pulsá Start');
    replay.hidden = next !== 'title';
    skip.hidden = next !== 'film' && next !== 'approach';
    hint.hidden = next !== 'ready';
  }
  function holdTitle() {
    setPhase('title');
    performer.frame(3.2);
    start.focus({ preventScroll: true });
  }
  const stop = () => {
    generation++;
    video.onended = video.onerror = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
  };
  const playTheme = (url: string, offset: number) => {
    const id = ++generation;
    video.onended = null;
    video.onerror = () => {
      if (id === generation && url !== authoredTheme) playTheme(authoredTheme, 0);
    };
    video.src = url;
    video.loop = true;
    video.currentTime = offset;
    void video.play().catch(() => {});
  };
  const leaveFilm = (animate: boolean, offset: number) => {
    stop();
    if (animate && !reduced.matches) {
      seconds = 0;
      performer.frame(0);
      setPhase('approach');
    } else holdTitle();
    playTheme(privateMode ? '/__private/title.wav' : authoredTheme, offset);
  };
  const playFilm = (native: boolean) => {
    stop();
    nativeFilm = native;
    const id = generation;
    setPhase('film');
    lastMediaTime = stalledSeconds = 0;
    video.loop = false;
    video.src = native ? '/__private/intro.mp4' : authoredFilm;
    const failed = () => {
      if (id !== generation || phase !== 'film') return;
      if (native) playFilm(false);
      else leaveFilm(true, 0);
    };
    video.onerror = failed;
    video.onended = () => {
      if (id === generation)
        leaveFilm(!native, native ? nativeThemeOffset : privateMode ? 0 : video.duration);
    };
    void video.play().catch(failed);
    skip.focus({ preventScroll: true });
  };
  const skipIntro = () => {
    if (phase === 'film') leaveFilm(false, nativeFilm || privateMode ? 0 : video.currentTime);
    else if (phase === 'approach') holdTitle();
  };
  const activate = () => {
    if (phase === 'ready') {
      onGesture();
      playFilm(privateMode);
    } else if (phase === 'title') onStart();
    else skipIntro();
  };
  start.onclick = activate;
  node('intro', HTMLElement).addEventListener('click', (e) => {
    if (phase === 'ready' && !(e.target instanceof Element && e.target.closest('button'))) activate();
  });
  replay.onclick = () => playFilm(privateMode);
  skip.onclick = skipIntro;
  window.addEventListener('keydown', (e) => {
    if (!active() || e.altKey || e.metaKey || e.ctrlKey) return;
    if (!['Space', 'Enter', 'Escape'].includes(e.code)) return;
    if (e.repeat) {
      e.preventDefault();
      return;
    }
    if (e.code === 'Escape') {
      e.preventDefault();
      skipIntro();
    } else if (!(document.activeElement instanceof HTMLButtonElement)) {
      e.preventDefault();
      activate();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!video.hasAttribute('src')) return;
    if (document.hidden) video.pause();
    else void video.play().catch(() => {});
  });
  setPhase('ready');
  performer.frame(3.2);
  return {
    holdTitle,
    stop,
    mute(muted: boolean) {
      video.muted = muted;
      hint.textContent = muted ? 'Ver intro sin sonido' : 'Ver intro con sonido';
    },
    tick(dt: number) {
      if (phase === 'title' || phase === 'ready') performer.frame(3.2);
      else if (phase === 'approach') {
        seconds = reduced.matches ? 3.2 : seconds + dt;
        if (seconds >= 3.2) holdTitle();
        else performer.frame(seconds);
      } else if (phase === 'film') {
        stalledSeconds = video.currentTime === lastMediaTime ? stalledSeconds + dt : 0;
        lastMediaTime = video.currentTime;
        if (stalledSeconds > 10) {
          if (nativeFilm) playFilm(false);
          else leaveFilm(true, 0);
        }
      }
    },
  };
}
