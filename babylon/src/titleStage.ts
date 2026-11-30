import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Engine } from '@babylonjs/core/Engines/engine';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Scene } from '@babylonjs/core/scene';
import { approachFootsteps } from './approachFootsteps';
import { contactShadow } from './contactShadow';
import { titlePerformer } from './titlePerformer';

export const approachDuration = 8.4;
const cyclesPerSecond = 1.58;
// Sole contacts in the disc courier's 14-sample run loop: left at 5, right at 13.
const contactCount = (cycles: number) => Math.floor(cycles) * 2 +
  Number(cycles % 1 >= 5 / 14) + Number(cycles % 1 >= 13 / 14);

type Shot = 'launch' | number;

export async function mountTitlePerformer(canvas: HTMLCanvasElement) {
  const engine = new Engine(canvas, false, { alpha: true, stencil: false, audioEngine: false }, false);
  try {
    const scene = new Scene(engine);
    scene.clearColor = new Color4(0, 0, 0, 0);
    scene.skipPointerMovePicking = true;
    const camera = new FreeCamera('title road camera', new Vector3(0, 1.36, -7.25), scene);
    camera.minZ = .06;
    camera.fov = .7;
    camera.setTarget(new Vector3(0, 1.65, 2.75));
    const fill = new HemisphericLight('night bounce', new Vector3(0, 1, -.25), scene);
    fill.intensity = .87;
    fill.groundColor = new Color3(.36, .39, .49);
    const key = new DirectionalLight('start line lamp', new Vector3(-.5, -.72, .58), scene);
    key.diffuse = new Color3(1, .94, .87);
    key.intensity = .76;
    const performer = await titlePerformer(scene);
    const shadow = contactShadow(scene);
    const footsteps = approachFootsteps();
    await scene.whenReadyAsync();
    let lastShot: Shot = 'launch', width = 0, height = 0;
    function frame(shot: Shot) {
      const scale = Math.min(1, 420 / Math.max(1, canvas.clientHeight));
      const w = Math.max(1, Math.round(canvas.clientWidth * scale));
      const h = Math.max(1, Math.round(canvas.clientHeight * scale));
      if (shot === lastShot && width === w && height === h) return;
      if (w !== width || h !== height) engine.setSize(w, h);
      width = w; height = h;
      const { player } = performer;
      if (shot === 'launch') {
        camera.position.y = 1.36;
        player.position.set(.015, 0, 0);
        player.rotation.y = 1.09;
        performer.launch();
      } else {
        const t = Math.max(0, Math.min(shot, approachDuration));
        const remaining = 1 - t / approachDuration;
        const distance = 1.13 + 13.8 * remaining + 54 * remaining ** 3;
        const cycles = t * cyclesPerSecond;
        const close = Math.max(0, 1 - distance / 5);
        camera.position.y = 1.36 + .35 * close ** 2;
        player.position.set(.16 * remaining, 0, camera.position.z + distance);
        player.rotation.y = Math.PI + .09 * Math.sin(t * .84);
        performer.stride(cycles);
        const contact = contactCount(cycles);
        if (typeof lastShot === 'number' && shot > lastShot &&
          contact - contactCount(lastShot * cyclesPerSecond) === 1) footsteps.strike(contact % 2 === 1, distance);
      }
      lastShot = shot;
      shadow(player.position.x, player.position.z, 0);
      scene.render();
    }
    frame('launch');
    const resize = new ResizeObserver(() => frame(lastShot));
    resize.observe(canvas);
    return { frame, unlockSound: footsteps.unlockSound, mute: footsteps.mute, silence: footsteps.silence,
      dispose() { resize.disconnect(); footsteps.dispose(); engine.dispose(); } };
  } catch (error) {
    engine.dispose();
    throw error;
  }
}
