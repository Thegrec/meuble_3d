import { describe, expect, it } from 'vitest';
import {
  buildProfiledGeometryData, describeProfiles, edgeAxisInfo, maxProfileSize, normalizeProfiles, PROFILE_SEGMENTS, setProfile,
} from './profile';
import { boardEdges } from './edges';
import { cloneBoard, createBoard, type Vec3 } from './model';
import { buildBoxGeometryData, MATERIAL_EDGE, MATERIAL_MAIN, type BoxGeometryData } from './uv';
import { normalizeBoard } from './projectFile';

const SIZE: Vec3 = [600, 18, 300];

/** Volume signé d'un maillage triangulé, calculé depuis un point d'origine donné. */
function volume(d: BoxGeometryData, o: Vec3 = [0, 0, 0]): number {
  let v = 0;
  const p = (i: number): Vec3 => [d.positions[i * 3] - o[0], d.positions[i * 3 + 1] - o[1], d.positions[i * 3 + 2] - o[2]];
  for (let t = 0; t < d.indices.length; t += 3) {
    const [a, b, c] = [p(d.indices[t]), p(d.indices[t + 1]), p(d.indices[t + 2])];
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}

/** Fermé et bien orienté : volume positif et indépendant de l'origine. */
function expectClosed(d: BoxGeometryData): number {
  const v = volume(d);
  expect(v).toBeGreaterThan(0);
  expect(volume(d, [123, -45, 67])).toBeCloseTo(v, 3);
  return v;
}

describe('edgeAxisInfo', () => {
  it('correspond à l\'ordre de boardEdges', () => {
    const edges = boardEdges({ size: SIZE, position: [0, 0, 0], rotation: [0, 0, 0] });
    edges.forEach((e, i) => {
      const { axis, o1, o2, s1, s2 } = edgeAxisInfo(i);
      expect(e.a[o1]).toBeCloseTo(s1 * SIZE[o1] / 2);
      expect(e.a[o2]).toBeCloseTo(s2 * SIZE[o2] / 2);
      expect(Math.abs(e.b[axis] - e.a[axis])).toBeCloseTo(SIZE[axis]);
    });
  });

  it('taille maximale = plus petite des deux faces', () => {
    expect(maxProfileSize(SIZE, 0)).toBe(18); // arête le long de X : faces Y (18) et Z (300)
    expect(maxProfileSize(SIZE, 4)).toBe(300); // arête le long de Y : faces X (600) et Z (300)
  });
});

describe('normalizeProfiles / setProfile / describeProfiles', () => {
  it('ignore les entrées invalides, une par arête, borne la taille', () => {
    const list = normalizeProfiles([
      { edge: 0, type: 'round', size: 5 },
      { edge: 0, type: 'chamfer', size: 40 },
      { edge: 12, type: 'round', size: 5 },
      { edge: 1.5, type: 'round', size: 5 },
      { edge: 2, type: 'bevel', size: 5 },
      { edge: 3, type: 'round', size: -1 },
      { edge: 3, type: 'round', size: Number.NaN },
      null, 'x',
    ], SIZE);
    expect(list).toEqual([{ edge: 0, type: 'chamfer', size: 18 }]);
    expect(normalizeProfiles('nope')).toEqual([]);
  });

  it('pose, remplace et retire', () => {
    let l = setProfile(undefined, 3, 'round', 6);
    l = setProfile(l, 1, 'chamfer', 3);
    expect(l.map((p) => p.edge)).toEqual([1, 3]);
    l = setProfile(l, 3, 'chamfer', 3);
    expect(l).toEqual([{ edge: 1, type: 'chamfer', size: 3 }, { edge: 3, type: 'chamfer', size: 3 }]);
    expect(describeProfiles(l)).toBe('2 arêtes : chanfrein 45° 3 mm ×2');
    l = setProfile(l, 1, null, 0);
    expect(l).toEqual([{ edge: 3, type: 'chamfer', size: 3 }]);
    expect(describeProfiles([])).toBe('aucune arête profilée');
  });
});

describe('buildProfiledGeometryData', () => {
  const box = SIZE[0] * SIZE[1] * SIZE[2];

  it('sans profil : le pavé (même volume que buildBoxGeometryData)', () => {
    const d = buildProfiledGeometryData(SIZE, []);
    expect(expectClosed(d)).toBeCloseTo(volume(buildBoxGeometryData(SIZE)), 3);
    expect(d.indices.length).toBe(36);
  });

  it('chanfrein 45° : retire un prisme triangulaire r²/2 × longueur', () => {
    const d = buildProfiledGeometryData(SIZE, [{ edge: 3, type: 'chamfer', size: 6 }]);
    expect(expectClosed(d)).toBeCloseTo(box - (6 * 6 / 2) * 600, 2);
  });

  it('coupe d\'onglet : chanfrein sur toute l\'épaisseur', () => {
    const d = buildProfiledGeometryData(SIZE, [{ edge: 3, type: 'chamfer', size: 18 }]);
    expect(expectClosed(d)).toBeCloseTo(box - (18 * 18 / 2) * 600, 2);
  });

  it('quart de rond : retire le coin moins le secteur (facettes)', () => {
    const r = 10;
    const n = PROFILE_SEGMENTS;
    const kept = (n / 2) * r * r * Math.sin(Math.PI / 2 / n);
    const d = buildProfiledGeometryData(SIZE, [{ edge: 0, type: 'round', size: r }]);
    expect(expectClosed(d)).toBeCloseTo(box - (r * r - kept) * 600, 1);
    // Normales lissées : unitaires et jamais tournées vers l'intérieur.
    for (let i = 0; i < d.normals.length; i += 3) {
      expect(Math.hypot(d.normals[i], d.normals[i + 1], d.normals[i + 2])).toBeCloseTo(1, 6);
    }
  });

  it('plusieurs arêtes d\'axes différents se rejoignant à un coin : maillage fermé, dans la boîte', () => {
    const d = buildProfiledGeometryData(SIZE, [
      { edge: 3, type: 'round', size: 9 },
      { edge: 7, type: 'round', size: 20 },
      { edge: 11, type: 'chamfer', size: 5 },
      { edge: 0, type: 'chamfer', size: 18 },
    ]);
    expect(expectClosed(d)).toBeLessThan(box);
    for (let i = 0; i < d.positions.length; i++) {
      expect(Math.abs(d.positions[i])).toBeLessThanOrEqual(SIZE[i % 3] / 2 + 1e-6);
    }
  });

  it('groupes : faces principales puis chants et coupes', () => {
    const d = buildProfiledGeometryData(SIZE, [{ edge: 3, type: 'chamfer', size: 6 }]);
    expect(d.groups.map((g) => g.materialIndex)).toEqual([MATERIAL_MAIN, MATERIAL_EDGE]);
    expect(d.groups[0].start).toBe(0);
    expect(d.groups[1].start).toBe(d.groups[0].count);
    expect(d.groups[0].count + d.groups[1].count).toBe(d.indices.length);
    expect(d.uvs.length / 2).toBe(d.positions.length / 3);
    expect(d.uvs.every(Number.isFinite)).toBe(true);
  });
});

describe('profils dans le modèle et les fichiers', () => {
  it('cloneBoard copie les profils (pas de partage)', () => {
    const b = createBoard({ id: 'a' });
    b.profiles = [{ edge: 1, type: 'round', size: 4 }];
    const c = cloneBoard(b);
    c.profiles![0].size = 9;
    expect(b.profiles[0].size).toBe(4);
  });

  it('normalizeBoard lit les profils, les ignore sur un cylindre', () => {
    const read = (raw: unknown) => normalizeBoard(raw, new Set(), [])!;
    const b = read({ id: 'a', size: [600, 18, 300], profiles: [{ edge: 3, type: 'chamfer', size: 50 }, { edge: 99 }] });
    expect(b.profiles).toEqual([{ edge: 3, type: 'chamfer', size: 18 }]);
    const c = read({ id: 'b', shape: 'cylinder', size: [50, 150, 50], profiles: [{ edge: 3, type: 'round', size: 5 }] });
    expect(c.profiles).toBeUndefined();
    expect(read({ id: 'c' }).profiles).toBeUndefined();
  });
});
