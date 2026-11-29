import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Bone } from '@babylonjs/core/Bones/bone';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import type { Scene } from '@babylonjs/core/scene';
import { buildCourier } from './art';

// Angles are local joint rotations. Both couriers face +Z before blocking.
const chest = new Vector3(1.44, .18, -.06);
const head = new Vector3(.12, .12, .05);
const reverseX = (rotation: Vector3) => new Vector3(rotation.x, -rotation.y, -rotation.z);
const chestRotation = Matrix.RotationYawPitchRoll(chest.y, chest.x, chest.z);
const packTilt = Quaternion.FromRotationMatrix(Matrix.RotationYawPitchRoll(-.7, .28, .05)
  .multiply(Matrix.Invert(chestRotation))).toEulerAngles();
const lead = { thigh: -1.91, shin: 2.51, ankle: -.60, arm: -1.05, elbow: -2.12 };
const trail = { thigh: .49, shin: 1.46, ankle: -1.07, arm: -.82, elbow: -.27 };
const authoredPlant = .30, discPlant = 5.65;

function authoredPerformer(scene: Scene) {
  const pack = new TransformNode('insulated pack', scene);
  const { player, pose, rig } = buildCourier(scene, pack);
  pack.setPivotPoint(new Vector3(0, .23, -.19));
  const { hips, spine, head: cap, limbs } = rig;
  pose(authoredPlant, 0, false);
  const joints = [
    { node: hips, target: Vector3.Zero() }, { node: spine, target: chest }, { node: cap, target: head },
    { node: pack, target: packTilt },
    ...limbs.flatMap(({ s, thigh, knee, shoulder, elbow }) => {
      const part = s > 0 ? lead : trail;
      return [
        { node: thigh, target: new Vector3(part.thigh, 0, s * .06) },
        { node: knee, target: new Vector3(part.shin, 0, 0) },
        { node: shoulder, target: new Vector3(part.arm, 0, s * .19) },
        { node: elbow, target: new Vector3(part.elbow, 0, 0) },
      ];
    }),
  ].map(({node, target}) => ({node, target, start: node.rotation.clone()}));
  const standing = hips.position.y;
  return { player, animate(phase: number, plant: number) {
    if (plant === 0) {
      for (const {node} of joints) node.rotation.setAll(0);
      pose(phase, 0, false);
      return;
    }
    hips.position.y = standing + (.43 - standing) * plant;
    for (const {node, start, target} of joints) Vector3.LerpToRef(start, target, plant, node.rotation);
  } };
}

async function discPerformer(scene: Scene) {
  const { loadDiscCourier } = await import('./discCourier');
  const { player, bones, run, mesh } = await loadDiscCourier(scene, '/__private/courier.json');
  // The insulated box and jacket share the chest joint but occupy separate TIM tiles.
  const box = new Bone('insulated pack', bones[1]!.getSkeleton(), bones[1]);
  const joints = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind)!;
  const uv = mesh.getVerticesData(VertexBuffer.UVKind)!;
  for (let i = 0; i < joints.length / 4; i++) {
    if (joints[i * 4] === 1 && uv[i * 2 + 1]! < .55) joints[i * 4] = box.getIndex();
  }
  mesh.setVerticesData(VertexBuffer.MatricesIndicesKind, joints);
  const hinge = new Vector3(0, .22, -.23);
  const tilt = reverseX(packTilt);
  const boxTransform = Matrix.Translation(-hinge.x, -hinge.y, -hinge.z)
    .multiply(Matrix.RotationYawPitchRoll(tilt.y, tilt.x, tilt.z)).multiply(Matrix.Translation(hinge.x, hinge.y, hinge.z));
  const upright = Matrix.Identity();
  const frameFor = (phase: number) => run[Math.floor(phase / (2 * Math.PI) * run.length) % run.length]!;
  const plantFrom = frameFor(discPlant);
  const angles = [
    Vector3.Zero(), reverseX(chest),
    new Vector3(trail.arm, 0, .19), new Vector3(trail.elbow, 0, 0), Vector3.Zero(),
    new Vector3(lead.arm, 0, -.19), new Vector3(lead.elbow, 0, 0), Vector3.Zero(),
    head, Vector3.Zero(),
    new Vector3(trail.thigh, 0, .06), new Vector3(trail.shin, 0, 0), new Vector3(trail.ankle, 0, 0),
    new Vector3(lead.thigh, 0, -.06), new Vector3(lead.shin, 0, 0), new Vector3(lead.ankle, 0, 0),
  ];
  const planted = plantFrom.map((joint, i) => {
    const position = joint.getTranslation();
    if (i === 0) position.set(0, .425, 0);
    return Matrix.Compose(Vector3.One(), Quaternion.FromEulerVector(angles[i]!), position);
  });
  return { player, animate(phase: number, plant: number) {
    Matrix.DecomposeLerpToRef(upright, boxTransform, plant, box.getLocalMatrix());
    box.markAsDirty();
    const stride = frameFor(phase);
    bones.forEach((bone, i) => {
      const local = bone.getLocalMatrix();
      if (plant === 0) local.copyFrom(stride[i]!);
      else if (plant === 1) local.copyFrom(planted[i]!);
      else Matrix.DecomposeLerpToRef(plantFrom[i]!, planted[i]!, plant, local);
      bone.markAsDirty();
    });
  } };
}

export function titlePerformer(scene: Scene, privateMode: boolean) {
  return privateMode ? discPerformer(scene) : authoredPerformer(scene);
}

export function strideAt(seconds: number, turnAt: number, privateMode: boolean) {
  const pace = 11;
  return (privateMode ? discPlant : authoredPlant) + 5 * 2 * Math.PI + (Math.min(turnAt, seconds) - turnAt) * pace;
}
