import { describe, expect, it } from 'vitest';
import { createBoard, normalizeTaper, TAPER_MIN, type Vec3 } from './model';
import { buildCylinderGeometryData, MATERIAL_EDGE, MATERIAL_MAIN } from './uv';
import { DEFAULT_PIEDS, pieds, TemplateError, type Footprint } from './templates';
import { normalizeBoard } from './projectFile';
import { buildCutList, cutDimensions, TURNED_LABEL } from './cutlist';
import { boardAabb } from './snap';

const sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe('modèle : forme cylindrique', () => {
  it('un pavé n\'a pas de champ shape/taper', () => {
    const b = createBoard();
    expect('shape' in b).toBe(false);
    expect('taper' in b).toBe(false);
  });
  it('un cylindre a un rapport borné', () => {
    expect(createBoard({ shape: 'cylinder' }).taper).toBe(1);
    expect(createBoard({ shape: 'cylinder', taper: 0.6 }).taper).toBe(0.6);
    expect(createBoard({ shape: 'cylinder', taper: 3 }).taper).toBe(1);
    expect(createBoard({ shape: 'cylinder', taper: 0 }).taper).toBe(TAPER_MIN);
    expect(normalizeTaper(Number.NaN)).toBe(1);
    expect(normalizeTaper('0.5')).toBe(1);
  });
});

describe('buildCylinderGeometryData', () => {
  const size: Vec3 = [50, 150, 50];
  const g = buildCylinderGeometryData(size, 0.6, { texScaleMm: 1000 }, 16);

  it('reste dans la boîte englobante, haut au diamètre plein, bas réduit', () => {
    let maxTop = 0;
    let maxBot = 0;
    for (let i = 0; i < g.positions.length; i += 3) {
      const [x, y, z] = g.positions.slice(i, i + 3);
      expect(Math.abs(x)).toBeLessThanOrEqual(25 + 1e-9);
      expect(Math.abs(z)).toBeLessThanOrEqual(25 + 1e-9);
      expect(Math.abs(y)).toBeCloseTo(75, 9);
      const r = Math.hypot(x, z);
      if (y > 0) maxTop = Math.max(maxTop, r);
      else maxBot = Math.max(maxBot, r);
    }
    expect(maxTop).toBeCloseTo(25, 6);
    expect(maxBot).toBeCloseTo(15, 6);
  });

  it('deux groupes : pourtour (faces) puis bouts (chants), couvrant tous les indices', () => {
    expect(g.groups.map((x) => x.materialIndex)).toEqual([MATERIAL_MAIN, MATERIAL_EDGE]);
    expect(g.groups[0].start).toBe(0);
    expect(g.groups[1].start).toBe(g.groups[0].count);
    expect(g.groups[0].count + g.groups[1].count).toBe(g.indices.length);
  });

  it('triangles orientés vers l\'extérieur (enroulement cohérent avec les normales)', () => {
    for (let i = 0; i < g.indices.length; i += 3) {
      const [a, b, c] = [g.indices[i], g.indices[i + 1], g.indices[i + 2]];
      const pa = g.positions.slice(a * 3, a * 3 + 3);
      const pb = g.positions.slice(b * 3, b * 3 + 3);
      const pc = g.positions.slice(c * 3, c * 3 + 3);
      const n = cross(sub(pb, pa), sub(pc, pa));
      const vn = g.normals.slice(a * 3, a * 3 + 3);
      expect(dot(n, vn)).toBeGreaterThan(0);
    }
  });

  it('normales unitaires, inclinées vers le haut sur un cône qui s\'affine vers le bas', () => {
    for (let i = 0; i < g.normals.length; i += 3) {
      expect(Math.hypot(g.normals[i], g.normals[i + 1], g.normals[i + 2])).toBeCloseTo(1, 9);
    }
    // Premier sommet du pourtour : normale avec une composante Y positive.
    expect(g.normals[1]).toBeGreaterThan(0);
    const straight = buildCylinderGeometryData(size, 1, {}, 16);
    expect(straight.normals[1]).toBeCloseTo(0, 9);
  });

  it('UV du pourtour en mm : V = hauteur, permutés si le fil de l\'image est horizontal', () => {
    const vs = [];
    for (let i = 0; i < g.groups[0].count; i++) vs.push(g.uvs[g.indices[i] * 2 + 1]);
    expect(Math.min(...vs)).toBeCloseTo(0, 9);
    expect(Math.max(...vs)).toBeCloseTo(0.15, 9);
    const swapped = buildCylinderGeometryData(size, 0.6, { texScaleMm: 1000, textureGrain: 90 }, 16);
    expect(swapped.uvs[0]).toBeCloseTo(g.uvs[1], 9);
    expect(swapped.uvs[1]).toBeCloseTo(g.uvs[0], 9);
  });

  it('valeurs non finies tolérées', () => {
    const x = buildCylinderGeometryData(size, Number.NaN, { texScaleMm: Number.NaN, texOffset: [Number.NaN, 1] }, 8);
    expect(x.uvs.every(Number.isFinite)).toBe(true);
    expect(x.positions.every(Number.isFinite)).toBe(true);
  });
});

describe('gabarit pieds', () => {
  const fp: Footprint = { minX: -300, maxX: 300, minZ: -280, maxZ: 280 };

  it('4 pieds aux coins, sous le meuble, retrait respecté', () => {
    const legs = pieds(DEFAULT_PIEDS, fp, 150);
    expect(legs).toHaveLength(4);
    for (const l of legs) {
      expect(l.shape).toBe('cylinder');
      expect(l.taper).toBeCloseTo(30 / 50, 9);
      expect(l.size).toEqual([50, 150, 50]);
      const box = boardAabb(l);
      expect(box.min[1]).toBeCloseTo(0, 9);
      expect(box.max[1]).toBeCloseTo(150, 9);
      expect(box.min[0]).toBeGreaterThanOrEqual(fp.minX + 30 - 1e-9);
      expect(box.max[0]).toBeLessThanOrEqual(fp.maxX - 30 + 1e-9);
      expect(box.min[2]).toBeGreaterThanOrEqual(fp.minZ + 30 - 1e-9);
      expect(box.max[2]).toBeLessThanOrEqual(fp.maxZ - 30 + 1e-9);
    }
    expect(new Set(legs.map((l) => l.name)).size).toBe(4);
    expect(legs.map((l) => l.position[0]).sort((a, b) => a - b)).toEqual([-245, -245, 245, 245]);
  });

  it('haut des pieds à topY (meuble déjà surélevé)', () => {
    const legs = pieds(DEFAULT_PIEDS, fp, 400);
    expect(boardAabb(legs[0]).max[1]).toBeCloseTo(400, 9);
  });

  it('cylindre droit si les diamètres sont égaux', () => {
    expect(pieds({ ...DEFAULT_PIEDS, diametreBas: 50 }, fp)[0].taper).toBe(1);
  });

  it('refuse les valeurs incohérentes', () => {
    expect(() => pieds({ ...DEFAULT_PIEDS, diametreBas: 60 }, fp)).toThrow(TemplateError);
    expect(() => pieds({ ...DEFAULT_PIEDS, diametreBas: 2 }, fp)).toThrow(TemplateError);
    expect(() => pieds({ ...DEFAULT_PIEDS, hauteur: 0 }, fp)).toThrow(TemplateError);
    expect(() => pieds({ ...DEFAULT_PIEDS, retrait: -1 }, fp)).toThrow(TemplateError);
    expect(() => pieds(DEFAULT_PIEDS, { minX: 0, maxX: 100, minZ: 0, maxZ: 500 })).toThrow(TemplateError);
  });
});

describe('fichier projet et liste de découpe', () => {
  it('normalizeBoard conserve la forme et borne le rapport', () => {
    const ids = new Set<string>();
    const b = normalizeBoard({ id: 'p1', name: 'Pied', size: [50, 150, 50], shape: 'cylinder', taper: 0.01 }, ids, []);
    expect(b?.shape).toBe('cylinder');
    expect(b?.taper).toBe(TAPER_MIN);
    const box = normalizeBoard({ id: 'p2', name: 'X', shape: 'sphere', taper: 0.5 }, ids, []);
    expect(box && 'shape' in box).toBe(false);
    expect(box && 'taper' in box).toBe(false);
  });

  it('pied = carrelet le long de la hauteur, regroupé et étiqueté', () => {
    const legs = pieds(DEFAULT_PIEDS, { minX: -300, maxX: 300, minZ: -280, maxZ: 280 });
    expect(cutDimensions({ ...legs[0], grain: 90 })).toEqual({ length: 150, width: 50, thickness: 50 });
    const list = buildCutList([...legs, createBoard({ name: 'Dessus' })]);
    const row = list.rows.find((r) => r.grain === TURNED_LABEL)!;
    expect(row.quantity).toBe(4);
    expect(list.rows).toHaveLength(2);
  });
});
