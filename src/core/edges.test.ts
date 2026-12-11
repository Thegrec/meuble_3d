import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  axisAngleMatrix, boardEdges, edgeJoinDelta, eulerFromMatrix, normalizeAngle, pointSegmentDistance2D, rotateAboutLine, type Edge,
} from './edges';
import { boardAabb, rotationMatrix } from './snap';
import type { Vec3 } from './model';

const translate = (e: Edge, d: Vec3): Edge => ({
  a: [e.a[0] + d[0], e.a[1] + d[1], e.a[2] + d[2]],
  b: [e.b[0] + d[0], e.b[1] + d[1], e.b[2] + d[2]],
});

describe('boardEdges', () => {
  it('12 arêtes aux coins de la boîte, 4 par axe, longueurs = dimensions', () => {
    const b = { size: [600, 18, 300] as Vec3, position: [10, 9, -5] as Vec3, rotation: [0, 0, 0] as Vec3 };
    const edges = boardEdges(b);
    expect(edges).toHaveLength(12);
    const box = boardAabb(b);
    const lengths = edges.map((e) => Math.round(Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1], e.b[2] - e.a[2])));
    expect(lengths).toEqual([600, 600, 600, 600, 18, 18, 18, 18, 300, 300, 300, 300]);
    for (const e of edges) {
      for (const p of [e.a, e.b]) {
        for (let i = 0; i < 3; i++) {
          expect([box.min[i], box.max[i]].some((v) => Math.abs(v - p[i]) < 1e-9)).toBe(true);
        }
      }
    }
  });

  it('suit la rotation de la planche', () => {
    const edges = boardEdges({ size: [600, 18, 300], position: [0, 0, 0], rotation: [0, 0, 90] });
    // Arêtes « X local » : verticales après une rotation de 90° autour de Z.
    const e = edges[0];
    expect(Math.abs(e.b[1] - e.a[1])).toBeCloseTo(600, 6);
    expect(Math.abs(e.b[0] - e.a[0])).toBeCloseTo(0, 6);
  });
});

describe('edgeJoinDelta', () => {
  it('arêtes parallèles qui se recouvrent : déplacement perpendiculaire seulement', () => {
    const fixed: Edge = { a: [0, 100, 0], b: [0, 100, 300] };
    const moving: Edge = { a: [50, 40, 20], b: [50, 40, 250] };
    const d = edgeJoinDelta(fixed, moving);
    expect(d).toEqual([-50, 60, 0]);
    const m = translate(moving, d);
    expect(m.a[0]).toBe(0);
    expect(m.a[1]).toBe(100);
  });

  it('arêtes parallèles éloignées le long de l\'axe : extrémités les plus proches collées', () => {
    const fixed: Edge = { a: [0, 0, 0], b: [100, 0, 0] };
    const moving: Edge = { a: [300, 5, 5], b: [400, 5, 5] };
    expect(edgeJoinDelta(fixed, moving)).toEqual([-200, -5, -5]);
    const before: Edge = { a: [-400, 5, 5], b: [-250, 5, 5] };
    expect(edgeJoinDelta(fixed, before)).toEqual([250, -5, -5]);
  });

  it('sens opposé des segments sans importance', () => {
    const fixed: Edge = { a: [0, 0, 0], b: [0, 0, 300] };
    expect(edgeJoinDelta(fixed, { a: [10, 0, 290], b: [10, 0, 10] })).toEqual([-10, 0, 0]);
  });

  it('arêtes non parallèles : extrémités les plus proches mises en coïncidence', () => {
    const fixed: Edge = { a: [0, 0, 0], b: [100, 0, 0] };
    const moving: Edge = { a: [120, 10, 0], b: [120, 200, 0] };
    expect(edgeJoinDelta(fixed, moving)).toEqual([-20, -10, 0]);
  });

  it('cas réel : montant collé sous le bord d\'un plateau', () => {
    const plateau = { size: [600, 18, 300] as Vec3, position: [0, 709, 0] as Vec3, rotation: [0, 0, 0] as Vec3 };
    const montant = { size: [18, 700, 300] as Vec3, position: [500, 350, 40] as Vec3, rotation: [0, 0, 0] as Vec3 };
    // Arête du plateau : bas, gauche, parallèle à Z (x = -300, y = 700).
    const fixed = boardEdges(plateau).find((e) => e.a[0] === -300 && e.a[1] === 700 && e.b[0] === -300 && e.b[1] === 700)!;
    // Arête du montant : haut, gauche, parallèle à Z (x = 491, y = 700).
    const moving = boardEdges(montant).find((e) => e.a[0] === 491 && e.b[0] === 491 && e.a[1] === 700 && e.b[1] === 700)!;
    expect(fixed).toBeDefined();
    expect(moving).toBeDefined();
    const d = edgeJoinDelta(fixed, moving);
    expect(d).toEqual([-791, 0, 0]);
  });
});

describe('pointSegmentDistance2D', () => {
  it('distance au segment, extrémités comprises', () => {
    expect(pointSegmentDistance2D([5, 3], [0, 0], [10, 0])).toBe(3);
    expect(pointSegmentDistance2D([13, 4], [0, 0], [10, 0])).toBe(5);
    expect(pointSegmentDistance2D([1, 1], [0, 0], [0, 0])).toBeCloseTo(Math.SQRT2, 9);
  });
});

describe('charnière : rotateAboutLine', () => {
  // A : x 0..500, y 0..18 ; B (500×18×300) collée bout à bout : x 500..1000. Charnière = arête haute x=500, y=18, le long de Z.
  const B = { size: [500, 18, 300] as Vec3, position: [750, 9, 0] as Vec3, rotation: [0, 0, 0] as Vec3 };
  const point: Vec3 = [500, 18, -150];
  const dir: Vec3 = [0, 0, 300];
  const onHinge = (b: typeof B) => boardEdges(b).some((e) =>
    [e.a, e.b].every((p) => Math.abs(p[0] - 500) < 0.01 && Math.abs(p[1] - 18) < 0.01));

  it('+90° : la planche se redresse, son arête reste sur la charnière', () => {
    const pose = rotateAboutLine(B, point, dir, 90);
    expect(pose.position).toEqual([509, 268, 0]);
    expect(pose.rotation).toEqual([0, 0, 90]);
    const box = boardAabb({ ...B, ...pose });
    expect(box.min.map((v) => Math.round(v))).toEqual([500, 18, -150]);
    expect(box.max.map((v) => Math.round(v))).toEqual([518, 518, 150]);
    expect(onHinge({ ...B, ...pose })).toBe(true);
  });

  it('−90° et 180° gardent aussi l\'arête sur la charnière', () => {
    for (const deg of [-90, 180, 45]) expect(onHinge({ ...B, ...rotateAboutLine(B, point, dir, deg) })).toBe(true);
    expect(rotateAboutLine(B, point, dir, 180)).toEqual({ position: [250, 27, 0], rotation: [0, 0, 180] });
  });

  it('compose avec une rotation existante (orientation équivalente)', () => {
    const tilted = { ...B, rotation: [30, -20, 10] as Vec3 };
    const pose = rotateAboutLine(tilted, [0, 0, 0], [1, 2, 3], 37);
    const expected = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(1, 2, 3).normalize(), (37 * Math.PI) / 180)
      .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...tilted.rotation.map((d) => (d * Math.PI) / 180) as Vec3, 'XYZ')));
    const got = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...pose.rotation.map((d) => (d * Math.PI) / 180) as Vec3, 'XYZ'));
    got.elements.forEach((v, i) => expect(v).toBeCloseTo(expected.elements[i], 5));
  });
});

describe('eulerFromMatrix / normalizeAngle', () => {
  it('aller-retour avec rotationMatrix', () => {
    for (const r of [[0, 0, 0], [10, 20, 30], [-45, 60, 170], [90, 0, 0], [0, 0, 180]] as Vec3[]) {
      const back = rotationMatrix(eulerFromMatrix(rotationMatrix(r)));
      rotationMatrix(r).forEach((v, i) => expect(back[i]).toBeCloseTo(v, 6));
    }
    expect(eulerFromMatrix(axisAngleMatrix([0, 1, 0], 90))[1]).toBeCloseTo(90, 4);
  });

  it('angles ramenés dans ]−180 ; 180]', () => {
    expect([0, 90, 180, 270, -90, -180, 360, 450, -270].map(normalizeAngle)).toEqual([0, 90, 180, -90, -90, 180, 0, 90, 90]);
  });
});