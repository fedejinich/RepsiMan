import { ImportMeshAsync } from '@babylonjs/core/Loading/sceneLoader';
import type { Scene } from '@babylonjs/core/scene';
import '@babylonjs/loaders/glTF/2.0/glTFLoader';
import '@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_unlit';
import { STEP } from './run';

export async function loadDiscStreet(scene: Scene) {
  const result = await ImportMeshAsync('/__private/stage-original.glb', scene);
  const track = result.animationGroups.find((group) => group.name === 'OpeningTraffic');
  const fps = track?.targetedAnimations[0]?.animation.framePerSecond;
  if (
    !track ||
    !fps ||
    !['Street', 'ParkedCar', 'CrossingVan', 'FirstCar'].every((name) => scene.getNodeByName(name))
  ) {
    throw new Error('Incomplete opening stage pack');
  }
  track.start(false);
  track.pause();
  return {
    update(tick: number) {
      track.goToFrame(tick * STEP * fps);
    },
  };
}
