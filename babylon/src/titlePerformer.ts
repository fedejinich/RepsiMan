import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Bone } from '@babylonjs/core/Bones/bone';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import type { Scene } from '@babylonjs/core/scene';
import { loadDiscCourier } from './discCourier';

export async function titlePerformer(scene: Scene) {
  const { player, bones, run, mesh } = await loadDiscCourier(scene, '/__private/courier.json');
  // The insulated box and jacket share the chest joint but occupy separate TIM tiles.
  const box = new Bone('insulated pack', bones[1]!.getSkeleton(), bones[1]);
  const joints = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind)!;
  const uv = mesh.getVerticesData(VertexBuffer.UVKind)!;
  for (let i = 0; i < joints.length / 4; i++) {
    if (joints[i * 4] === 1 && uv[i * 2 + 1]! < .55) joints[i * 4] = box.getIndex();
  }
  mesh.setVerticesData(VertexBuffer.MatricesIndicesKind, joints);

  const chest = new Vector3(1.44, .18, -.06);
  const reverseX = (v: Vector3) => new Vector3(v.x, -v.y, -v.z);
  const pack = reverseX(Quaternion.FromRotationMatrix(Matrix.RotationYawPitchRoll(-.7, .28, .05)
    .multiply(Matrix.Invert(Matrix.RotationYawPitchRoll(chest.y, chest.x, chest.z)))).toEulerAngles());
  const hinge = new Vector3(0, .22, -.23);
  const boxTilt = Matrix.Translation(-hinge.x, -hinge.y, -hinge.z)
    .multiply(Matrix.RotationYawPitchRoll(pack.y, pack.x, pack.z)).multiply(Matrix.Translation(hinge.x, hinge.y, hinge.z));
  const upright = Matrix.Identity();
  const angles = [
    Vector3.Zero(), reverseX(chest),
    new Vector3(-.82, 0, .19), new Vector3(-.27, 0, 0), Vector3.Zero(),
    new Vector3(-1.05, 0, -.19), new Vector3(-2.12, 0, 0), Vector3.Zero(),
    new Vector3(.12, .12, .05), Vector3.Zero(),
    new Vector3(.49, 0, .06), new Vector3(1.46, 0, 0), new Vector3(-1.07, 0, 0),
    new Vector3(-1.91, 0, -.06), new Vector3(2.51, 0, 0), new Vector3(-.6, 0, 0),
  ];
  const crouch = run[Math.floor(5.65 / (2 * Math.PI) * run.length)]!.map((joint, i) => {
    const position = joint.getTranslation();
    if (i === 0) position.set(0, .425, 0);
    return Matrix.Compose(Vector3.One(), Quaternion.FromEulerVector(angles[i]!), position);
  });
  return {
    player,
    launch() {
      box.getLocalMatrix().copyFrom(boxTilt);
      box.markAsDirty();
      bones.forEach((bone, i) => { bone.getLocalMatrix().copyFrom(crouch[i]!); bone.markAsDirty(); });
    },
    stride(cycles: number) {
      const at = (cycles % 1) * run.length;
      const first = Math.floor(at);
      const a = run[first]!, b = run[(first + 1) % run.length]!;
      box.getLocalMatrix().copyFrom(upright);
      box.markAsDirty();
      bones.forEach((bone, i) => {
        Matrix.DecomposeLerpToRef(a[i]!, b[i]!, at - first, bone.getLocalMatrix());
        bone.markAsDirty();
      });
    },
  };
}
