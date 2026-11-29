// Render the private GLB and compare against matching local emulator captures. No server.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const [pack, poses, reference] = process.argv.slice(2);
if (!pack || !poses || !reference) throw Error('Usage: node render.mjs stage-original.glb first-car-neutral.csv directory-of-PPMs');
const root = path.join(os.homedir(), 'Library/Application Support/Kusneman/stage-packs');
const realPack = await fs.realpath(pack);
if (await fs.realpath(root) !== root || !realPack.startsWith(root + path.sep)) throw Error('Use the pack printed by extract.py');
const output = await fs.mkdtemp(path.join(path.dirname(realPack), 'comparison-'));
const babylon = process.env.BABYLON_ROOT || fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(path.resolve(babylon, 'package.json'));
const { build } = require('esbuild');
const { chromium } = require('playwright');
const bundled = await build({stdin: {resolveDir: babylon, contents: `
import {Engine, Scene, FreeCamera, Vector3, Color4, SceneLoader} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
window.draw = async (glb, poses) => {
  const canvas = document.createElement('canvas');
  const engine = new Engine(canvas, false, {preserveDrawingBuffer:true, stencil:true});
  engine.setSize(320,240);
  const scene = new Scene(engine);
  scene.clearColor = new Color4(.32,.55,.83,1);
  const camera = new FreeCamera('camera', Vector3.Zero(), scene);
  camera.fov = 2*Math.atan(120/250); camera.minZ=.01;
  const file = new File([Uint8Array.from(atob(glb), c=>c.charCodeAt(0))], 'stage-original.glb');
  const result = await SceneLoader.ImportMeshAsync('', '', file, scene, undefined, '.glb');
  const anim = result.animationGroups.find(a => a.name === 'OpeningTraffic');
  anim.start(false); anim.pause();
  await scene.whenReadyAsync();
  const sheet = document.createElement('canvas'); sheet.width=640; sheet.height=240*poses.length;
  const ctx=sheet.getContext('2d');
  for (const [i,row] of poses.entries()) {
    camera.position.set(row.x+.05,row.y+2.48,row.z-4);
    camera.setTarget(camera.position.add(new Vector3(0,-Math.tan(14.18*Math.PI/180),1)));
    anim.goToFrame(row.t*anim.targetedAnimations[0].animation.framePerSecond); scene.render();
    ctx.drawImage(canvas,320,240*i);
    const rgb = Uint8Array.from(atob(row.rgb), c => c.charCodeAt(0));
    const img=ctx.createImageData(320,240);
    for (let j=0;j<320*240;j++) { img.data.set(rgb.subarray(3*j,3*j+3),4*j); img.data[4*j+3]=255; }
    ctx.putImageData(img,0,240*i);
  }
  return sheet.toDataURL('image/png').split(',')[1];
};`}, bundle:true, write:false});

const csv = (await fs.readFile(poses, 'utf8')).trim().split(/\r?\n/);
const keys = csv.shift().split(',');
const samples = new Map(csv.map(line => {
  const vals = line.split(',').map(Number);
  const row = Object.fromEntries(keys.map((key,i)=>[key,vals[i]]));
  return [row.frame,row];
}));
const first = samples.get(1819);
const shots = [];
for (const frame of [1861,2061,2149]) {
  const ppm = await fs.readFile(path.join(reference, `frame-${String(frame).padStart(6,'0')}.ppm`));
  const header = /^P6\s+320\s+240\s+255\s/.exec(ppm.subarray(0,64).toString('ascii'));
  if (!header || ppm.length-header[0].length !== 320*240*3) throw Error('Expected a native 320x240 P6 frame');
  const probe = frame-4; // Native video callback trails the simulated pose for these replay frames.
  const row = samples.get(probe);
  shots.push({x:(row.runner_x-first.runner_x)/100, y:(-9080-row.runner_y)/100,
    z:(row.runner_z-first.runner_z)/100, t:(probe-first.frame)/60, rgb:ppm.subarray(header[0].length).toString('base64')});
}
const browser = await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
try {
  const page = await browser.newPage({serviceWorkers:'block'});
  await page.route(/^https?:/, route=>route.abort());
  await page.addScriptTag({content:bundled.outputFiles[0].text});
  const png = await page.evaluate(([glb, shots])=>window.draw(glb, shots), [(await fs.readFile(realPack)).toString('base64'), shots]);
  const target=path.join(output,'comparison.png');
  await fs.writeFile(target, Buffer.from(png,'base64'), {flag:'wx', mode:0o600});
  console.log(target);
} finally { await browser.close(); }
