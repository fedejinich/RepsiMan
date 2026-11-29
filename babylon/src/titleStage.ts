import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Engine } from '@babylonjs/core/Engines/engine';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Scene } from '@babylonjs/core/scene';
import { contactShadow } from './contactShadow';
import { strideAt, titlePerformer } from './titlePerformer';

const turnAt = 2.32, heldAt = 3.2;
const smooth = (t: number) => t * t * (3 - 2 * t);
const unit = (t: number) => Math.max(0, Math.min(t, 1));

/** Transparent 4:3 title layer. The caller owns the road, clock and render loop. */
export async function mountTitlePerformer(canvas: HTMLCanvasElement, privateMode: boolean) {
  const engine = new Engine(canvas, false, { alpha: true, stencil: false, audioEngine: false }, false);
  try {
    const scene = new Scene(engine);
    scene.clearColor = new Color4(0, 0, 0, 0);
    scene.skipPointerMovePicking = true;
    const camera = new FreeCamera('title road camera', new Vector3(0, 1.36, -7.25), scene);
    camera.fov = .7;
    camera.setTarget(new Vector3(0, 1.65, 2.75));
    const fill = new HemisphericLight('night bounce', new Vector3(0, 1, -.25), scene);
    fill.intensity = .87;
    fill.groundColor = new Color3(.36, .39, .49);
    const key = new DirectionalLight('start line lamp', new Vector3(-.5, -.72, .58), scene);
    key.diffuse = new Color3(1, .94, .87);
    key.intensity = .76;
    const performer = await titlePerformer(scene, privateMode);
    const shadow = contactShadow(scene);
    const mark = privateMode ? { x: .015, hipLift: .23 } : { x: -.07, hipLift: .48 };
    await scene.whenReadyAsync();
    let lastTime = -1, lastWidth = 0, lastHeight = 0;
    function frame(seconds: number) {
      const time = Math.min(heldAt, Math.max(0, seconds));
      const scale = Math.min(1, 420 / Math.max(1, canvas.clientHeight));
      const w = Math.max(1, Math.round(canvas.clientWidth * scale));
      const h = Math.max(1, Math.round(canvas.clientHeight * scale));
      if (time === lastTime && lastWidth === w && lastHeight === h) return;
      if (w !== lastWidth || h !== lastHeight) engine.setSize(w, h);
      lastTime = time; lastWidth = w; lastHeight = h;
      const approach = unit(time / turnAt);
      const pivot = unit((time - turnAt) / (heldAt - turnAt));
      const plant = smooth(unit((pivot - .14) / .86));
      const z = 20 * (1 - approach) + .65 * (1 - smooth(pivot));
      // Transfer weight over the planted shoe while the hips turn and descend.
      performer.player.position.set(mark.x * smooth(pivot), mark.hipLift * plant * (1 - plant) ** 2, z);
      performer.player.rotation.y = Math.PI + (1.09 - Math.PI) * smooth(unit(pivot / .88));
      performer.animate(strideAt(time, turnAt, privateMode), plant);
      shadow(performer.player.position.x, z, 0);
      scene.render();
    }
    frame(0);
    const resize = new ResizeObserver(() => frame(lastTime));
    resize.observe(canvas);
    return { frame, dispose() { resize.disconnect(); engine.dispose(); } };
  } catch (error) {
    engine.dispose();
    throw error;
  }
}
