import { describe, expect, it } from 'vitest';
import { csgSubtract, featureLines, type CsgPolygon } from './csg';
import { buildProfiledGeometryData, describeProfiles, normalizeProfiles, profileLabel, rabbetAxes, setProfile } from './profile';
import { buildBoxGeometryData, MATERIAL_EDGE, MATERIAL_MAIN, type BoxGeometryData } from './uv';
import type { Vec3 } from './model';

const SIZE: Vec3 = [600, 18, 300];
const BOX = SIZE[0] * SIZE[1] * SIZE[2];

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

/** Boîte en polygones CSG (normales extérieures) à partir de buildBoxGeometryData. */
function boxPolys(size: Vec3, offset: Vec3 = [0, 0, 0]): CsgPolygon[] {
  const d = buildBoxGeometryData(size);
  const polys: CsgPolygon[] = [];
  for (let t = 0; t < d.indices.length; t += 3) {
    polys.push({
      mat: 0,
      verts: [0, 1, 2].map((k) => {
        const i = d.indices[t + k];
        return {
          p: [d.positions[i * 3] + offset[0], d.positions[i * 3 + 1] + offset[1], d.positions[i * 3 + 2] + offset[2]] as Vec3,
          n: [d.normals[i * 3], d.normals[i * 3 + 1], d.normals[i * 3 + 2]] as Vec3,
          uv: [0, 0] as [number, number],
        };
      }),
    });
  }
  return polys;
}

function polysVolume(polys: CsgPolygon[]): number {
  let v = 0;
  for (const p of polys) {
    for (let i = 1; i + 1 < p.verts.length; i++) {
      const [a, b, c] = [p.verts[0].p, p.verts[i].p, p.verts[i + 1].p];
      v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
  }
  return v;
}

describe('csgSubtract', () => {
  it('cube moins un cube décalé : volume exact', () => {
    const r = csgSubtract(boxPolys([10, 10, 10]), boxPolys([10, 10, 10], [5, 5, 5]));
    expect(polysVolume(r)).toBeCloseTo(1000 - 125, 6);
  });

  it('sans intersection : A inchangé ; B englobant : vide', () => {
    expect(polysVolume(csgSubtract(boxPolys([10, 10, 10]), boxPolys([2, 2, 2], [50, 0, 0])))).toBeCloseTo(1000, 6);
    expect(csgSubtract(boxPolys([10, 10, 10]), boxPolys([20, 20, 20]))).toHaveLength(0);
  });
});

describe('featureLines', () => {
  it('pavé triangulé : seules les 12 arêtes vives (vues des deux côtés), pas les diagonales', () => {
    const lines = featureLines(boxPolys([10, 20, 30]));
    expect(lines.length / 6).toBe(24);
  });
});

describe('feuillure (profil « rabbet »)', () => {
  it('axes : profondeur dans le sens le plus mince (l\'épaisseur sur une arête de face)', () => {
    expect(rabbetAxes(SIZE, 9)).toEqual({ depthAxis: 1, widthAxis: 0 }); // arête le long de Z, bout +X
    expect(rabbetAxes(SIZE, 4)).toEqual({ depthAxis: 2, widthAxis: 0 }); // arête le long de Y (coin)
  });

  it('normalisation : largeur obligatoire, bornée aux dimensions', () => {
    expect(normalizeProfiles([{ edge: 9, type: 'rabbet', size: 40, width: 900 }], SIZE))
      .toEqual([{ edge: 9, type: 'rabbet', size: 18, width: 600 }]);
    expect(normalizeProfiles([{ edge: 9, type: 'rabbet', size: 6 }], SIZE)).toEqual([]);
    expect(setProfile(undefined, 9, 'rabbet', 6, 30)).toEqual([{ edge: 9, type: 'rabbet', size: 6, width: 30 }]);
    expect(profileLabel({ type: 'rabbet', size: 6, width: 30 })).toBe('feuillure 6 × 30 mm');
    expect(describeProfiles([{ edge: 9, type: 'rabbet', size: 6, width: 30 }, { edge: 11, type: 'rabbet', size: 6, width: 30 }]))
      .toBe('2 arêtes : feuillure 6 × 30 mm ×2');
  });

  it('une feuillure retire profondeur × largeur × longueur', () => {
    const d = buildProfiledGeometryData(SIZE, [{ edge: 9, type: 'rabbet', size: 6, width: 30 }]);
    expect(closedVolume(d)).toBeCloseTo(BOX - 6 * 30 * 300, 1);
    expect(d.lines?.length).toBeGreaterThan(0);
  });

  it('tenon : feuillures sur les deux arêtes opposées du bout de la planche', () => {
    // Bout +X : arêtes 9 (Y−) et 11 (Y+). Tenon de 30 mm, épaisseur 18 − 2 × 5 = 8 mm.
    const d = buildProfiledGeometryData(SIZE, [
      { edge: 9, type: 'rabbet', size: 5, width: 30 },
      { edge: 11, type: 'rabbet', size: 5, width: 30 },
    ]);
    expect(closedVolume(d)).toBeCloseTo(BOX - 2 * 5 * 30 * 300, 1);
    // La planche reste dans sa boîte ; le bout du tenon est en x = +300, entre y = −4 et +4.
    let maxX = -Infinity;
    for (let i = 0; i < d.positions.length; i += 3) {
      if (Math.abs(d.positions[i] - 300) < 1e-6) expect(Math.abs(d.positions[i + 1])).toBeLessThanOrEqual(4 + 1e-6);
      maxX = Math.max(maxX, d.positions[i]);
    }
    expect(maxX).toBeCloseTo(300, 6);
  });

  it('combinée avec un quart de rond et un trou : maillage fermé', () => {
    const d = buildProfiledGeometryData(SIZE, [
      { edge: 9, type: 'rabbet', size: 6, width: 30 },
      { edge: 3, type: 'round', size: 6 },
    ], {}, undefined, [{ shape: 'round', axis: 1, side: 1, center: [200, 150], size: [35, 35], depth: 10 }]);
    expect(closedVolume(d)).toBeLessThan(BOX - 6 * 30 * 300);
    expect(d.groups.map((g) => g.materialIndex)).toEqual([MATERIAL_MAIN, MATERIAL_EDGE]);
    expect(d.uvs.every(Number.isFinite)).toBe(true);
    expect(d.normals.every(Number.isFinite)).toBe(true);
  });

  it('sans feuillure : pas de traits précalculés (EdgesGeometry habituel)', () => {
    expect(buildProfiledGeometryData(SIZE, [{ edge: 3, type: 'chamfer', size: 6 }]).lines).toBeUndefined();
  });
});
