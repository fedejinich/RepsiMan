import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';

const ink = '#24252c', navy = '#273549', navyFold = '#34465e', coral = '#f65938',
  red = '#bd392b', skin = '#bf805d', lightSkin = '#d29872', white = '#e4e4d1';
type Ring = readonly [y: number, radiusX: number, radiusZ: number, centerZ?: number, centerX?: number];
type Point = [number, number, number];

export function buildCourier(scene: Scene, packPivot?: TransformNode) {
  const fabric = new StandardMaterial('authored flat colors', scene);
  fabric.specularColor = Color3.Black();
  function joint(name: string, parent: TransformNode | null, x = 0, y = 0, z = 0) {
    const node = new TransformNode(name, scene);
    node.parent = parent; node.position.set(x, y, z);
    return node;
  }
  function skinMesh(node: TransformNode) {
    const positions: number[] = [], indices: number[] = [], colors: number[] = [];
    function surface(a: Point, b: Point, c: Point, color: Color3, d?: Point) {
      const offset = positions.length / 3;
      for (const p of d ? [a,b,c,d] : [a,b,c]) {
        positions.push(...p); colors.push(color.r, color.g, color.b, 1);
      }
      indices.push(offset, offset+1, offset+2);
      if (d) indices.push(offset+2, offset+3, offset);
    }
    function loft(hex: string, rings: readonly Ring[], sides = 8) {
      const color = Color3.FromHexString(hex);
      const loops = rings.map(([y, rx, rz, z = 0, x = 0]) => Array.from({ length: sides }, (_, i): Point => {
        const a = (i + 0.5) * 2 * Math.PI / sides;
        return [x + rx*Math.cos(a), y, z + rz*Math.sin(a)];
      }));
      for (let k = 1; k < loops.length; k++) {
        const bot = loops[k-1]!, top = loops[k]!;
        for (let i = 0; i < sides; i++) {
          const j = (i+1)%sides;
          surface(bot[i]!, bot[j]!, top[j]!, color, top[i]!);
        }
      }
      const low = loops[0]!, high = loops[loops.length-1]!;
      for (let i = 1; i < sides - 1; i++) {
        surface(low[0]!, low[i+1]!, low[i]!, color); surface(high[0]!, high[i]!, high[i+1]!, color);
      }
    }
    function finish() {
      const mesh = new Mesh(node.name + ' shell', scene);
      const normals: number[] = [];
      VertexData.ComputeNormals(positions, indices, normals);
      const data = new VertexData();
      data.positions = positions; data.indices = indices; data.normals = normals; data.colors = colors;
      data.applyToMesh(mesh); mesh.parent = node; mesh.material = fabric; mesh.isPickable = false;
    }
    return { loft, finish };
  }
  const player = joint('authored courier', null), hips = joint('hips', player, 0, .9);
  player.scaling.setAll(1.07);
  const waist = skinMesh(hips);
  waist.loft(navy, [[-.09,.165,.11],[0,.18,.125],[.085,.154,.10]]);
  waist.loft(ink, [[.042,.168,.115],[.085,.16,.105]]); waist.finish();
  const spine = joint('jacket and pack', hips, 0, .055);
  const jacket = skinMesh(spine);
  jacket.loft(coral, [[0,.152,.108],[.12,.178,.135],[.33,.224,.16,.017],[.43,.211,.131,.03],[.465,.105,.09,.042]]);
  jacket.loft(red, [[0,.157,.111],[.045,.163,.119]]);
  jacket.loft(white, [[.058,.166,.122],[.073,.168,.123]]);
  for (const s of [-1,1]) {
    jacket.loft(ink, [[.13,.020,.05,.102,s*.11],[.36,.025,.056,.122,s*.13],[.435,.03,.072,.053,s*.14]], 6);
  }
  if (packPivot) packPivot.parent = spine;
  const bag = packPivot ? skinMesh(packPivot) : jacket;
  bag.loft(ink, [[.075,.265,.20,-.201],[.10,.287,.22,-.206],[.392,.287,.22,-.206]], 4);
  bag.loft(red, [[.112,.283,.216,-.21],[.38,.283,.216,-.21]], 4);
  bag.loft(coral, [[.37,.293,.225,-.207],[.411,.293,.226,-.207],[.444,.276,.21,-.204]], 4);
  bag.loft(ink, [[.381,.297,.229,-.207],[.395,.297,.229,-.207]], 4);
  bag.loft(ink, [[.436,.065,.033,-.196],[.464,.064,.032,-.196]], 4);
  jacket.finish();
  if (packPivot) bag.finish();
  const panel = new Mesh('original authored pack panel', scene);
  const panelData = new VertexData();
  panelData.positions = [-.196,.095,-.365, .196,.095,-.365, .196,.382,-.365, -.196,.382,-.365];
  panelData.indices = [0,1,2,0,2,3]; panelData.normals = [0,0,-1,0,0,-1,0,0,-1,0,0,-1];
  panelData.uvs = [0,1,1,1,1,0,0,0]; panelData.applyToMesh(panel); panel.parent = packPivot ?? spine;
  const label = new StandardMaterial('delivery patch', scene);
  label.diffuseTexture = new Texture(new URL('../../mods/kusneman/courier/pack-panel.png', import.meta.url).href, scene, true, false, Texture.NEAREST_SAMPLINGMODE);
  label.specularColor = Color3.Black(); panel.material = label; panel.isPickable = false;
  const head = joint('capped head', spine, 0, .457, .045), face = skinMesh(head);
  face.loft(skin, [[-.022,.065,.064],[.066,.072,.069],[.09,.092,.089,.014]]);
  face.loft(lightSkin, [[.038,.066,.065,.031],[.08,.099,.094,.024],[.158,.111,.098,.009],[.239,.092,.09]]);
  face.loft('#4a362e', [[.085,.093,.061,-.03],[.146,.113,.077,-.027],[.207,.111,.083,-.017]]);
  face.loft(skin, [[.102,.024,.022,.108],[.126,.019,.036,.105],[.153,.013,.022,.1]], 5);
  for (const s of [-1,1]) {
    face.loft(skin, [[.092,.012,.02,0,s*.10],[.112,.020,.025,0,s*.106],[.145,.016,.022,0,s*.104]], 6);
    face.loft(ink, [[.139,.012,.005,.099,s*.047],[.153,.016,.006,.097,s*.047]], 5);
  }
  face.loft(coral, [[.165,.117,.112],[.194,.12,.114],[.23,.109,.099],[.264,.06,.058]]);
  face.loft(red, [[.168,.113,.097,.061],[.185,.116,.113,.067]], 8);
  face.finish();
  function side(s: number) {
    const thigh = joint('thigh', hips, s*.093, -.025), leg = skinMesh(thigh);
    leg.loft(navyFold, [[-.402,.065,.068,.005],[-.27,.081,.088],[ -.09,.094,.108],[.02,.083,.09]]); leg.finish();
    const knee = joint('shin and shoe', thigh, 0,-.39), shin = skinMesh(knee);
    shin.loft(navy, [[-.385,.046,.052],[-.302,.057,.064,-.006],[-.15,.077,.081,-.013],[0,.069,.072]]);
    shin.loft(white, [[-.44,.068,.133,.052],[-.421,.073,.137,.055],[-.399,.073,.135,.053]]);
    shin.loft('#46515f', [[-.405,.072,.13,.054],[-.367,.066,.108,.042],[-.315,.052,.055]], 8);
    shin.loft(white, [[-.391,.04,.055,.114],[-.379,.036,.047,.113]], 6); shin.finish();
    const shoulder = joint('upper arm', spine,s*.208,.392,.026), arm = skinMesh(shoulder);
    arm.loft(skin, [[-.274,.042,.045],[-.184,.058,.06],[-.075,.063,.067],[.014,.056,.062]]);
    arm.loft(coral, [[-.148,.066,.071],[-.072,.082,.084],[.009,.077,.077],[.038,.042,.051]]);
    arm.loft(red, [[-.153,.067,.07],[-.126,.071,.074]]); arm.finish();
    const elbow = joint('forearm and fist',shoulder,0,-.252), hand = skinMesh(elbow);
    hand.loft(lightSkin, [[-.235,.034,.039],[-.171,.039,.043],[-.077,.051,.055],[.006,.047,.052]]);
    hand.loft(ink, [[-.222,.041,.046],[-.18,.043,.049]]);
    hand.loft(skin, [[-.282,.037,.05,.012],[-.245,.044,.055,.012],[-.212,.036,.041]], 7);
    hand.finish();
    return {s, thigh, knee, shoulder, elbow};
  }
  const limbs = [side(-1),side(1)];
  function pose(phase: number, height: number, hit: boolean) {
    const air = height > .02;
    hips.position.y = .894 + (air ? .01 : .028*Math.cos(2*phase));
    hips.rotation.y = air ? .04 : .105*Math.sin(phase);
    spine.rotation.set(hit ? -.55 : air ? .06 : .2, -.55*hips.rotation.y, hit ? -.27 : .03*Math.cos(phase));
    head.rotation.x = -spine.rotation.x*.65;
    for (const {s, thigh, knee, shoulder, elbow} of limbs) {
      const stride = Math.sin(phase) * s;
      thigh.rotation.x = hit ? s*.61 : air ? -.65+s*.37 : -.26-.8*stride;
      knee.rotation.x = hit ? .8 : air ? 1.27 : .12+1.04*Math.max(0,-stride);
      shoulder.rotation.x = air ? -.15 : .07+.73*stride;
      shoulder.rotation.z = s*(hit ? 1.02 : air ? 1.11 : .125);
      elbow.rotation.x = hit ? -.64 : air ? -.34 : -.95-.23*stride;
    }
  }
  pose(0,0,false);
  return {player, pose, rig: { hips, spine, head, limbs }};
}
