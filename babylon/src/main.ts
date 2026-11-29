import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { contactShadow } from './contactShadow';
import { buildCourier } from './art';
import { buildStage } from './stage';
import { advance, newRun, prompt, STEP } from './run';
import { controls } from './input';
import { Sounds } from './sound';
import { titleTheme } from './titleTheme';
import './style.css';

function element(id: string) {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element: ${id}`);
  return el;
}
const screens = {
  intro: element('intro'),
  race: element('race'),
  result: element('result'),
  loading: element('loading'),
};
let view: keyof typeof screens = 'loading';
function show(next: typeof view) {
  view = next;
  document.body.dataset.view = next;
  for (const [name, el] of Object.entries(screens)) el.hidden = name !== next;
}
const clock = (ticks: number) => {
  const sec = Math.max(0, ticks - 4) * STEP;
  return `${Math.floor(sec / 60)}:${(sec % 60).toFixed(2).padStart(5, '0')}`;
};
const sound = new Sounds();
const soundButton = element('sound');
const themeButton = element('theme');
const stopTheme = titleTheme(themeButton);
soundButton.onclick = () => {
  sound.enabled = !sound.enabled;
  soundButton.textContent = sound.enabled ? 'Sonido: sí' : 'Sonido: no';
  soundButton.setAttribute('aria-pressed', String(sound.enabled));
  if (!sound.enabled) stopTheme();
  if (themeButton instanceof HTMLButtonElement) themeButton.disabled = !sound.enabled;
  sound.unlock();
};

async function boot() {
  const canvas = element('world');
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error('Canvas unavailable.');
  const privateMode = new URLSearchParams(location.search).get('art') === 'original';
  if (privateMode && !['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname))
    throw new Error('The private art pack needs a loopback preview.');
  const engine = new Engine(
    canvas,
    false,
    { stencil: true, alpha: true, audioEngine: false, preserveDrawingBuffer: false },
    false,
  );
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0, 0, 0, 0);
  scene.fogMode = Scene.FOGMODE_LINEAR;
  scene.fogColor = new Color3(0.67, 0.78, 0.84);
  scene.fogStart = 58;
  scene.fogEnd = 130;
  scene.skipPointerMovePicking = true;
  const sky = new HemisphericLight('daylight', new Vector3(0.2, 1, -0.1), scene);
  sky.intensity = 0.91;
  sky.groundColor = new Color3(0.45, 0.43, 0.42);
  const sun = new DirectionalLight('late morning', new Vector3(-0.7, -0.94, 0.52), scene);
  sun.intensity = 0.55;
  sun.diffuse = new Color3(1, 0.92, 0.78);
  const camera = new FreeCamera('dispatch camera', Vector3.Zero(), scene);
  camera.minZ = 0.08;
  camera.maxZ = 155;
  const [courier, stage] = await Promise.all([
    privateMode
      ? import('./discCourier').then((m) => m.loadDiscCourier(scene, '/__private/courier.json'))
      : buildCourier(scene),
    privateMode ? import('./discStreet').then((m) => m.loadDiscStreet(scene)) : buildStage(scene),
  ]);
  themeButton.hidden = !privateMode;
  element('edition').textContent = privateMode ? 'ARTE DEL DISCO · LOCAL' : 'ARTE PROPIO';
  stage.update(0);
  const { player, pose } = courier;
  const shadow = contactShadow(scene);
  shadow(0, 0, 0);
  const input = controls(
    { left: element('left'), right: element('right'), jump: element('jump') },
    () => view === 'race',
  );
  const hudClock = element('time');
  const cue = element('cue');
  let run = newRun();
  let lag = 0;
  let fx = 0;
  const aim = Vector3.Zero();
  const resize = () => {
    engine.setHardwareScalingLevel(
      Math.max(1, Math.min(innerWidth / 256, innerHeight / (privateMode ? 240 : 420))),
    );
    engine.resize();
  };
  resize();
  new ResizeObserver(resize).observe(canvas);
  const cameraAt = (title: boolean) => {
    const portrait = canvas.clientWidth / canvas.clientHeight < 0.8;
    if (title) {
      camera.fov = portrait ? 0.92 : 0.76;
      camera.position.set(portrait ? 2.35 : 2.65, portrait ? 1.67 : 1.8, portrait ? -3.4 : -3.6);
      aim.set(portrait ? 0.02 : -1.35, portrait ? 1.14 : 1.16, 0.6);
    } else {
      camera.fov = portrait ? 1.12 : (51.1 * Math.PI) / 180;
      const d = 4.0;
      const follow = run.x * 0.97 + 0.05;
      camera.position.set(follow, 2.48 + run.y * 0.14, run.z - d);
      aim.set(
        follow,
        camera.position.y + run.y * 0.63 - 10 * Math.tan((14.18 * Math.PI) / 180),
        camera.position.z + 10,
      );
    }
    camera.setTarget(aim);
  };
  const updateHud = () => {
    hudClock.textContent = clock(run.ticks);
    const next = prompt(run);
    cue.textContent = next;
    cue.dataset.jump = String(next === '¡Saltá ahora!');
  };
  const start = () => {
    if (view !== 'intro' && view !== 'result') return;
    stopTheme();
    themeButton.hidden = true;
    run = newRun();
    lag = 0;
    fx = 0;
    input.reset();
    sound.unlock();
    player.position.set(0, 0, 0);
    player.rotation.y = 0;
    stage.update(0);
    updateHud();
    cameraAt(false);
    show('race');
  };
  element('start').onclick = start;
  element('retry').onclick = start;
  window.addEventListener('keydown', (e) => {
    if (
      e.repeat ||
      e.code !== 'Enter' ||
      document.activeElement instanceof HTMLButtonElement ||
      (view !== 'intro' && view !== 'result')
    )
      return;
    e.preventDefault();
    start();
  });
  const finish = () => {
    const clear = run.state === 'delivered';
    element('stamp').textContent = clear ? 'ENTREGADO' : run.state === 'crash' ? 'DEVUELTO' : 'SIN CHOQUE';
    element('outcome').textContent = clear
      ? '¡Entrega hecha!'
      : run.state === 'crash'
        ? '¡Chocaste!'
        : 'Lo esquivaste.';
    element('detail').textContent = clear
      ? 'Pasaste por arriba del auto y caíste de pie. Primer reparto completo.'
      : run.state === 'crash'
        ? 'Saltá antes de llegar al paragolpes. Mantené el salto para ganar altura.'
        : 'Pasaste sin chocar. Para completar el reparto, quedate en el medio y saltá el auto.';
    element('total').textContent = clock(run.ticks);
    show('result');
    element('outcome').focus({ preventScroll: true });
  };
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let introTime = 0;
  cameraAt(true);
  pose(0, 0, false);
  await scene.whenReadyAsync();
  show('intro');
  let last = performance.now();
  document.addEventListener('visibilitychange', () => {
    input.reset();
    lag = 0;
    last = performance.now();
  });
  engine.runRenderLoop(() => {
    const now = performance.now();
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (document.hidden) return;
    if (view === 'intro') {
      introTime += dt;
      cameraAt(true);
      if (!reducedMotion) pose(Math.sin(introTime * 1.1) * 0.13, 0, false);
    } else if (view === 'race') {
      lag += dt;
      while (lag >= STEP && run.state === 'running') {
        for (const effect of advance(run, input.sample())) sound.play(effect);
        lag -= STEP;
      }
      player.position.set(run.x, run.y, run.z);
      shadow(run.x, run.z, run.y);
      stage.update(run.ticks);
      pose(run.phase, run.y, run.state === 'crash', run.progress);
      cameraAt(false);
      updateHud();
      if (run.state !== 'running') {
        fx += dt;
        if (fx >= (run.state === 'crash' ? 0.88 : 0.38)) finish();
      }
    }
    scene.render();
  });
}
boot().catch((error) => {
  console.error(error);
  screens.loading.textContent =
    new URLSearchParams(location.search).get('art') === 'original'
      ? 'No se pudo cargar el arte del disco. Abrí la vista local con el paquete extraído o quitá ?art=original para jugar con arte propio.'
      : 'No pudimos abrir la calle. Usá un navegador con WebGL y volvé a cargar.';
});
