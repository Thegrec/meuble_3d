import { describe, expect, it } from 'vitest';
import {
  describeGroove, grooveAt, grooveBox, grooveCrossAxis, grooveFits, normalizeGrooves, type BoardGroove,
} from './grooves';
import { buildProfiledGeometryData } from './profile';
import { cloneBoard, createBoard, type Vec3 } from './model';
import { normalizeBoard } from './projectFile';
import type { BoxGeometryData } from './uv';

const SIZE: Vec3 = [600, 18, 300];
const BOX = SIZE[0] * SIZE[1] * SIZE[2];
// Rainure de fond : sur la face +Y, le long de X, centrée à 20 mm du bord arrière (Z min).
const groove = (o: Partial<BoardGroove> = {}): BoardGroove => ({ axis: 1, side: 1, dir: 0, center: 20, width: 8, depth: 10, ...o });

function volume(d: BoxGeometryData, o: Vec3 = [0, 0, 0]): number {
  let v = 0;
  const p = (i: number): Vec3 => [d.positions[i * 3] - o[0], d.positions[i * 3 + 1] - o[1], d.positions[i * 3 + 2] - o[2]];
  for (let t = 0; t < d.indices.length; t += 3) {
    const [a, b, c] = [p(d.indices[t]), p(d.indices[t + 1]), p(d.indices[t + 2])];
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}

function closedVolume(d: BoxGeometryData): number {
  const v = volume(d);
  expect(v).toBeGreaterThan(0);
  expect(volume(d, [123, -45, 67])).toBeCloseTo(v, 1);
  return v;
}

describe('rainures : modèle', () => {
  it('normalisation', () => {
    expect(normalizeGrooves([groove(), { ...groove(), dir: 1 }, { ...groove(), width: 0 }, { ...groove(), axis: 5 }, null]))
      .toEqual([groove()]);
    expect(normalizeGrooves('x')).toEqual([]);
    expect(grooveCrossAxis(groove())).toBe(2);
    expect(describeGroove(groove({ width: 8.5 }))).toBe('rainure 8,5 × 10 mm le long de X');
  });

  it('tient dans la face, peut toucher un bord, ne traverse pas', () => {
    expect(grooveFits(SIZE, groove())).toBe(true);
    expect(grooveFits(SIZE, groove({ center: 4 }))).toBe(true); // contre le chant
    expect(grooveFits(SIZE, groove({ center: 3 }))).toBe(false);
    expect(grooveFits(SIZE, groove({ depth: 18 }))).toBe(false);
  });

  it('boîte retirée : déborde aux bouts et du côté d\'un bord touché', () => {
    expect(grooveBox(SIZE, groove())).toEqual({ min: [-301, -1, -134], max: [301, 10, -126] });
    expect(grooveBox(SIZE, groove({ center: 4 })).min[2]).toBe(-151);
    expect(grooveBox(SIZE, groove({ side: -1 }))).toEqual({ min: [-301, -10, -134], max: [301, 1, -126] });
  });

  it('au clic : parallèle au bord le plus proche, centrée sur le clic', () => {
    // Près du bord arrière (Z = −150) : la rainure court le long de X.
    expect(grooveAt(SIZE, 1, 1, [100, 9, -130], 8, 10)).toEqual(groove({ center: 20 }));
    // Près du bord gauche (X = −300) : elle court le long de Z.
    expect(grooveAt(SIZE, 1, 1, [-280, 9, 0], 8, 10)).toEqual(groove({ dir: 2, center: 20 }));
    // Clic trop près du bord : recentrée pour rester dans la face.
    expect(grooveAt(SIZE, 1, 1, [0, 9, -149], 8, 10).center).toBe(4);
  });
});

describe('rainures : géométrie', () => {
  it('volume retiré = largeur × profondeur × longueur', () => {
    const d = buildProfiledGeometryData(SIZE, [], {}, undefined, [], [groove()]);
    expect(closedVolume(d)).toBeCloseTo(BOX - 8 * 10 * 600, 1);
    expect(d.lines?.length).toBeGreaterThan(0);
  });

  it('deux rainures qui se croisent (face et dessous) avec trou et feuillure', () => {
    const d = buildProfiledGeometryData(SIZE, [{ edge: 9, type: 'rabbet', size: 6, width: 30 }], {}, undefined,
      [{ shape: 'round', axis: 1, side: 1, center: [300, 150], size: [35, 35], depth: null }],
      [groove(), groove({ dir: 2, center: 100, side: -1, depth: 5 })]);
    expect(closedVolume(d)).toBeLessThan(BOX - 8 * 10 * 600);
  });

  it('une rainure qui ne tient pas est ignorée', () => {
    const d = buildProfiledGeometryData(SIZE, [], {}, undefined, [], [groove({ depth: 30 })]);
    expect(closedVolume(d)).toBeCloseTo(BOX, 2);
    expect(d.lines).toBeUndefined();
  });
});

describe('rainures : fichiers', () => {
  it('cloneBoard et normalizeBoard', () => {
    const b = createBoard({ id: 'a' });
    b.grooves = [groove()];
    const c = cloneBoard(b);
    c.grooves![0].center = 99;
    expect(b.grooves[0].center).toBe(20);
    const read = (raw: unknown) => normalizeBoard(raw, new Set(), [])!;
    expect(read({ id: 'a', size: SIZE, grooves: [groove(), { axis: 1 }] }).grooves).toEqual([groove()]);
    expect(read({ id: 'b', shape: 'cylinder', grooves: [groove()] }).grooves).toBeUndefined();
  });
});
