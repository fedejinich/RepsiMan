import { Color3 } from '@babylonjs/core/Maths/math.color';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { Scene } from '@babylonjs/core/scene';
import { traffic } from './run';

type P = [number, number, number];
function batch(scene: Scene, name: string, material: StandardMaterial) {
  const positions: number[] = [],
    indices: number[] = [],
    colors: number[] = [];
  const face = (hex: string, ...points: P[]) => {
    const c = Color3.FromHexString(hex),
      n = positions.length / 3;
    for (const p of points) {
      positions.push(...p);
      colors.push(c.r, c.g, c.b, 1);
    }
    for (let i = 1; i < points.length - 1; i++) indices.push(n, n + i, n + i + 1);
  };
  const box = (color: string, x: number, y: number, z: number, w: number, h: number, d: number) => {
    const l = x - w / 2,
      r = x + w / 2,
      b = z - d / 2,
      f = z + d / 2,
      t = y + h;
    face(color, [l, y, b], [r, y, b], [r, t, b], [l, t, b]);
    face(color, [r, y, f], [l, y, f], [l, t, f], [r, t, f]);
    face(color, [l, y, f], [l, y, b], [l, t, b], [l, t, f]);
    face(color, [r, y, b], [r, y, f], [r, t, f], [r, t, b]);
    face(color, [l, t, b], [r, t, b], [r, t, f], [l, t, f]);
  };
  const finish = () => {
    const mesh = new Mesh(name, scene),
      data = new VertexData(),
      normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);
    data.positions = positions;
    data.indices = indices;
    data.colors = colors;
    data.normals = normals;
    data.applyToMesh(mesh);
    mesh.material = material;
    mesh.isPickable = false;
    return mesh;
  };
  return { face, box, finish };
}

export function buildStage(scene: Scene) {
  const paint = new StandardMaterial('neighborhood paint', scene);
  paint.backFaceCulling = false;
  paint.specularColor = Color3.Black();
  const town = batch(scene, 'delivery district', paint);
  const { box, face } = town;
  const asphalt = '#626e75',
    pavement = '#c6cbbb',
    grass = '#76a060',
    stripe = '#e5dcc3';
  box(grass, 0, -0.3, 55, 120, 0.26, 200);
  box(asphalt, -0.24, -0.12, 55, 5, 0.12, 160);
  for (const z of [41.84, 75.82]) {
    box(asphalt, 0, -0.045, z, 100, 0.05, 7);
    for (const dir of [-1, 1])
      for (let i = 0; i < 7; i++) box(stripe, -2.38 + i * 0.71, 0.008, z + dir * 3.9, 0.34, 0.005, 1.05);
  }
  const junction = (z: number, margin: number) => [41.84, 75.82].some((c) => Math.abs(c - z) < margin);
  for (let z = -12; z < 129; z += 3.5) if (!junction(z, 4.7)) box(stripe, -0.24, 0.004, z, 0.1, 0.004, 1.56);
  for (const side of [-1, 1]) {
    const edge = -0.24 + side * 2.5;
    for (let z = -13; z < 130; z += 1.5)
      if (!junction(z, 3.9)) {
        box(pavement, edge + side * 0.69, -0.03, z, 1.38, 0.13, 1.48);
        box('#e0ded1', edge + side * 0.055, 0.075, z, 0.11, 0.04, 1.44);
      }
    for (let i = 0; i < 15; i++) {
      const z = -5 + i * 8.5 + (side === 1 ? 1.0 : 0);
      if (junction(z, 6.5)) continue;
      const x = edge + side * 5.2,
        w = 4.35,
        d = 5.5,
        h = 2.25 + (i % 3) * 0.19;
      const walls = ['#edcea1', '#bdcfbf', '#cf987b', '#c2d7da'][i % 4]!;
      const roof = ['#9e6754', '#68777b', '#725e59'][i % 3]!;
      box(walls, x, 0.04, z, w, h, d);
      const near = x - w / 2 - 0.17,
        far = x + w / 2 + 0.17,
        base = h + 0.08,
        peak = base + 1.19;
      for (const k of [-1, 1]) {
        const end = z + k * (d / 2 + 0.22);
        face(walls, [near, base, end], [far, base, end], [x, peak, end]);
        const offset = k < 0 ? near : far;
        face(
          roof,
          [offset, base, z - d / 2 - 0.22],
          [x, peak, z - d / 2 - 0.22],
          [x, peak, z + d / 2 + 0.22],
          [offset, base, z + d / 2 + 0.22],
        );
      }
      const front = x - side * (w / 2 + 0.025);
      for (const k of [-1, 1]) {
        box('#f4dfbc', front, 0.86, z + k * 1.65, 0.09, 1.03, 1.13);
        box('#42636e', front - side * 0.056, 0.95, z + k * 1.65, 0.05, 0.83, 0.91);
        box('#d7d7bf', front - side * 0.093, 1.31, z + k * 1.65, 0.015, 0.05, 0.91);
      }
      box('#4d625c', front, 0.1, z, 0.07, 1.56, 0.73);
      box('#a99379', front - side * 0.25, 0.07, z, 0.59, 0.13, 0.98);
      box('#af7b67', x + side * 0.97, h + 0.1, z + 0.85, 0.44, 1.65, 0.69);
      for (let j = -5; j <= 5; j++)
        if (j !== 0) {
          const wz = z + j * 0.59;
          box('#e6e0c8', edge + side * 1.63, 0.08, wz, 0.08, 0.62, 0.13);
          if (j !== -1 && j !== 5) box('#d5d3b9', edge + side * 1.68, 0.38, wz + 0.29, 0.08, 0.1, 0.63);
        }
      const tx = edge + side * 2.2,
        tz = z - 3.05;
      box('#82694e', tx, 0.06, tz, 0.22, 1.85, 0.22);
      for (let ring = 0; ring < 2; ring++)
        for (let j = 0; j < 7; j++) {
          const a = (j * 2 * Math.PI) / 7,
            b = ((j + 1) * 2 * Math.PI) / 7;
          const p = (angle: number): P => [
            tx + Math.cos(angle) * (ring ? 0.98 : 1.29),
            2.16 + ring * 0.74,
            tz + Math.sin(angle) * (ring ? 0.98 : 1.29),
          ];
          const leaf = ['#578653', '#77a660', '#487b58', '#699254'][(i + j + ring) % 4]!;
          face(leaf, p(a), p(b), [tx + 0.13, 3.68 + ring * 0.65, tz - 0.1]);
          face(leaf, p(b), p(a), [tx, 1.54 + ring * 0.68, tz]);
        }
      box('#576e71', edge + side * 0.87, 0.08, z + 0.98, 0.065, 0.74, 0.065);
      box(i % 2 ? '#de775a' : '#789ab1', edge + side * 0.87, 0.8, z + 0.98, 0.28, 0.21, 0.35);
    }
  }
  for (const z of [39, 73, 106]) {
    box('#78888a', -3.46, 0.07, z, 0.11, 4.14, 0.11);
    box('#78888a', -1.8, 4.14, z, 3.42, 0.09, 0.12);
    box('#34494c', -0.24, 3.5, z, 0.24, 0.69, 0.21);
    for (const [i, c] of ['#f28b54', '#e5bc67', '#52947c'].entries())
      box(c, -0.24, 3.54 + i * 0.2, z - 0.111, 0.13, 0.12, 0.02);
  }
  town.finish().freezeWorldMatrix();
  function vehicle(name: string, body: string, van = false) {
    const car = batch(scene, name, paint),
      b = car.box,
      f = car.face;
    const wheel = '#293137',
      hub = '#b3b9ac',
      glass = '#48687b';
    b('#3c4b4d', 0, 0.22, 0, 1.82, 0.27, 4.12);
    b(body, 0, 0.48, 0, 1.9, 0.39, 4.1);
    b('#d1ccc0', 0, 0.34, -2.1, 1.82, 0.13, 0.12);
    b('#d1ccc0', 0, 0.34, 2.1, 1.82, 0.12, 0.12);
    b('#455257', 0, 0.53, -2.058, 0.78, 0.18, 0.035);
    for (const side of [-1, 1]) {
      b('#fff1bb', side * 0.66, 0.59, -2.068, 0.43, 0.15, 0.04);
      b('#df6646', side * 0.67, 0.56, 2.063, 0.39, 0.15, 0.04);
      for (const z of [-1.24, 1.22]) {
        const x = side * 0.974;
        for (let j = 0; j < 10; j++) {
          const a = (j * Math.PI) / 5,
            n = ((j + 1) * Math.PI) / 5;
          f(
            wheel,
            [x, 0.34, z],
            [x, 0.34 + 0.32 * Math.sin(a), z + 0.32 * Math.cos(a)],
            [x, 0.34 + 0.32 * Math.sin(n), z + 0.32 * Math.cos(n)],
          );
          const xx = x + side * 0.003;
          f(
            hub,
            [xx, 0.34, z],
            [xx, 0.34 + 0.15 * Math.sin(a), z + 0.15 * Math.cos(a)],
            [xx, 0.34 + 0.15 * Math.sin(n), z + 0.15 * Math.cos(n)],
          );
        }
      }
    }
    const top = van ? 1.92 : 1.38,
      back = van ? 1.78 : 1.05,
      front = van ? -0.94 : -0.41;
    f(glass, [-0.89, 0.87, -1.08], [0.89, 0.87, -1.08], [0.72, top, front], [-0.72, top, front]);
    f(body, [-0.72, top, front], [0.72, top, front], [0.72, top, back], [-0.72, top, back]);
    f(glass, [-0.72, top, back], [0.72, top, back], [0.89, 0.87, 1.64], [-0.89, 0.87, 1.64]);
    for (const s of [-1, 1]) {
      f(
        glass,
        [s * 0.89, 0.87, -1.08],
        [s * 0.72, top, front],
        [s * 0.72, top, back],
        [s * 0.89, 0.87, 1.64],
      );
      f(
        body,
        [s * 0.894, 0.87, 0.23],
        [s * 0.726, top, 0.2],
        [s * 0.726, top, 0.29],
        [s * 0.894, 0.87, 0.34],
      );
      b(body, s * 0.99, 0.84, -0.54, 0.15, 0.1, 0.18);
    }
    return car.finish();
  }
  const cyan = vehicle('oncoming blue sedan', '#3fc1cd'),
    parked = vehicle('parked brick sedan', '#ae654c'),
    van = vehicle('delivery van', '#a9b2a6', true);
  parked.position.set(2.12, 0, 52.79);
  parked.rotation.y = Math.PI + 0.051;
  van.rotation.y = -Math.PI / 2;
  return {
    update(tick: number) {
      const pos = traffic(tick),
        next = traffic(tick + 1);
      cyan.position.set(pos.x, 0, pos.z);
      cyan.rotation.y = tick < 236 ? Math.PI / 2 : Math.atan2(pos.x - next.x, pos.z - next.z);
      van.position.set(Math.min(22.03, -12.47 + tick * 0.15), 0, 41.84);
    },
  };
}
