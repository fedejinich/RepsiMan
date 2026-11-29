import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import type { Scene } from '@babylonjs/core/scene';

export function contactShadow(scene: Scene) {
  const tex = new DynamicTexture('soft shoe shadow', 32, scene, false);
  const ctx = tex.getContext();
  const shade = ctx.createRadialGradient(16, 16, 0, 16, 16, 15);
  shade.addColorStop(0, '#18252bb5');
  shade.addColorStop(0.54, '#18252b82');
  shade.addColorStop(1, '#18252b00');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, 32, 32);
  tex.update();
  tex.hasAlpha = true;
  const mat = new StandardMaterial('contact shade', scene);
  mat.diffuseTexture = tex;
  mat.useAlphaFromDiffuseTexture = true;
  mat.disableLighting = true;
  mat.emissiveTexture = tex;
  mat.disableDepthWrite = true;
  mat.zOffset = -2;
  const ground = CreateGround('courier shadow', { width: 1.04, height: 0.84 }, scene);
  ground.material = mat;
  ground.isPickable = false;
  return (x: number, z: number, height: number) => {
    ground.position.set(x, 0.015, z);
    ground.scaling.setAll(1 - 0.1 * height);
    mat.alpha = 0.82 - 0.15 * height;
  };
}
