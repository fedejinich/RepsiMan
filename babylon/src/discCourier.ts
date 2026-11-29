import { Bone } from '@babylonjs/core/Bones/bone';
import { Skeleton } from '@babylonjs/core/Bones/skeleton';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Matrix } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';

const meters = 0.01025;
const tau = 2 * Math.PI;
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';
const integers = (v: unknown): v is number[] => Array.isArray(v) && v.every(Number.isSafeInteger);

function clip(value: unknown, joints: number) {
  if (!Array.isArray(value) || !value.length || value.length > 256) throw new Error('Invalid courier clip');
  return value.map((frame: unknown) => {
    if (!integers(frame) || frame.length !== 12 * joints) throw new Error('Invalid joint sample');
    const bones: Matrix[] = [];
    for (let i = 0; i < frame.length; i += 12) {
      const r = (axis: number) => frame[i + axis]! / 4096;
      bones.push(Matrix.FromValues(
        r(0), -r(3), -r(6), 0, -r(1), r(4), r(7), 0, -r(2), r(5), r(8), 0,
        frame[i+9]! * meters, -frame[i+10]! * meters, -frame[i+11]! * meters, 1,
      ));
    }
    return bones;
  });
}

export async function loadDiscCourier(scene: Scene, assetUrl: string) {
  const url = new URL(assetUrl, location.origin);
  if (url.origin !== location.origin || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.pathname !== '/__private/courier.json') {
    throw new Error('Disc courier requires the local preview');
  }
  const response = await fetch(url, { cache: 'no-store', mode: 'same-origin', redirect: 'error' });
  if (!response.ok) throw new Error('The local courier pack was not found');
  const pack: unknown = await response.json();
  if (!object(pack) || pack.format !== 'courier-tmd-v1' || !integers(pack.parents) || pack.parents.length !== 16 ||
      !pack.parents.every((p, i) => i === 0 ? p === -1 : p >= 0 && p < i) || !integers(pack.vertices) || !pack.vertices.length ||
      pack.vertices.length % 9 !== 0 || !integers(pack.indices) || !pack.indices.length || pack.indices.length % 3 !== 0 ||
      !object(pack.clips) || typeof pack.atlas !== 'string' || !pack.atlas.startsWith('data:image/png;base64,')) {
    throw new Error('Unrecognized courier pack');
  }
  const { parents, vertices, indices, clips, atlas } = pack;
  const run = clip(clips.run, parents.length), jump = clip(clips.jump, parents.length), hit = clip(clips.hit, parents.length);
  if (!indices.every(n => n >= 0 && n < vertices.length / 9)) throw new Error('Triangle outside player mesh');
  const data = new VertexData();
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], joints: number[] = [], weights: number[] = [];
  for (let i = 0; i < vertices.length; i += 9) {
    const joint = vertices[i+8]!;
    if (joint < 0 || joint >= parents.length) throw new Error('Missing player joint');
    positions.push(vertices[i]! * meters, -vertices[i+1]! * meters, -vertices[i+2]! * meters);
    normals.push(vertices[i+3]! / 4096, -vertices[i+4]! / 4096, -vertices[i+5]! / 4096);
    uvs.push((vertices[i+6]! + 0.5) / 256, (vertices[i+7]! + 0.5) / 256);
    joints.push(joint, 0, 0, 0); weights.push(1, 0, 0, 0);
  }
  const texture = await new Promise<Texture>((resolve, reject) => {
    const t = new Texture(atlas, scene, true, false, Texture.NEAREST_SAMPLINGMODE, () => resolve(t), () => reject(new Error('Invalid local atlas')));
  });
  texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
  const material = new StandardMaterial('disc courier TIM', scene);
  material.diffuseTexture = texture;
  // The limbs use the TIM's swatch strip. Keep their highlights off the printed pack.
  const gloss = new Uint8Array(32 * 32).fill(16);
  for (let row = 13; row < 17; row++) gloss.fill(255, 32 * row + 26, 32 * (row + 1));
  material.specularTexture = RawTexture.CreateLuminanceTexture(gloss, 32, 32, scene, false, false, Texture.NEAREST_SAMPLINGMODE);
  material.specularColor = new Color3(0.15, 0.16, 0.2);
  material.specularPower = 16;
  const player = new TransformNode('disc courier', scene);
  const mesh = new Mesh('disc player TMD', scene);
  mesh.parent = player; mesh.material = material; mesh.isPickable = false;
  // The PSX actor faces -Z in model space and the native camera's screen X follows world X.
  mesh.scaling.x = -1;
  data.positions = positions; data.normals = normals; data.uvs = uvs; data.indices = indices;
  data.matricesIndices = joints; data.matricesWeights = weights; data.applyToMesh(mesh);
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.numBoneInfluencers = 1;
  const skeleton = new Skeleton('captured player joints', 'player-TMD', scene);
  const bones: Bone[] = [];
  for (const parent of parents) bones.push(new Bone(`joint ${bones.length}`, skeleton, bones[parent] ?? null));
  mesh.skeleton = skeleton;
  let previous: Matrix[] | undefined;
  let hitTime = 0, jumpStarted: number | undefined;
  function pose(phase: number, height: number, collided: boolean, jumpProgress?: number) {
    const cycle = ((phase / tau) % 1 + 1) % 1;
    let frame = run[Math.floor(cycle * run.length)]!;
    if (collided) {
      frame = hit[Math.min(hit.length - 1, Math.floor(hitTime * 30))]!;
      hitTime += Math.min(scene.getEngine().getDeltaTime() / 1000, 0.1);
    } else {
      hitTime = 0;
      if (height > 0) {
        jumpStarted ??= phase;
        const p = jumpProgress ?? (phase - jumpStarted) / (tau * 2);
        frame = jump[Math.min(jump.length - 1, Math.max(0, Math.floor(p * jump.length)))]!;
      } else jumpStarted = undefined;
    }
    if (previous === frame) return;
    previous = frame;
    bones.forEach((bone, i) => { bone.getLocalMatrix().copyFrom(frame[i]!); bone.markAsDirty(); });
  }
  pose(0, 0, false);
  return { player, pose, bones, run, mesh };
}
