import { describe, expect, it } from 'vitest';
import { buildBoxGeometryData, faceUvAxes, MATERIAL_EDGE, MATERIAL_MAIN } from './uv';
import { grainAxis, thicknessAxis } from '../core/model';

describe('détection épaisseur / fil', () => {
  it('épaisseur = plus petite dimension', () => {
    expect(thicknessAxis([600, 18, 300])).toBe(1);
    expect(thicknessAxis([18, 720, 560])).toBe(0);
    expect(thicknessAxis([600, 720, 5])).toBe(2);
  });
  it('fil = plus grande dimension non-épaisseur, ou l\'autre à 90°', () => {
    expect(grainAxis([600, 18, 300], 0)).toBe(0);
    expect(grainAxis([600, 18, 300], 90)).toBe(2);
    expect(grainAxis([18, 720, 560], 0)).toBe(1);
  });
});

describe('buildBoxGeometryData', () => {
  const size: [number, number, number] = [600, 18, 300];
  const g = buildBoxGeometryData(size, { texScaleMm: 1000 });

  it('6 groupes de 6 indices, 24 sommets', () => {
    expect(g.groups).toHaveLength(6);
    expect(g.positions.length).toBe(24 * 3);
    expect(g.uvs.length).toBe(24 * 2);
    expect(g.indices.length).toBe(36);
    g.groups.forEach((gr, i) => { expect(gr.start).toBe(i * 6); expect(gr.count).toBe(6); });
  });

  it('faces principales (±Y ici) → matériau principal, chants → matériau de chant', () => {
    expect(g.groups.map((x) => x.materialIndex)).toEqual([
      MATERIAL_EDGE, MATERIAL_EDGE, MATERIAL_MAIN, MATERIAL_MAIN, MATERIAL_EDGE, MATERIAL_EDGE,
    ]);
  });

  it('UV en mm : la face +Y couvre 300/1000 en U et 600/1000 en V (fil sur X → V)', () => {
    const uv = g.uvs.slice(2 * 8, 2 * 12); // face +Y = 3e face, sommets 8..11
    const us = uv.filter((_, i) => i % 2 === 0);
    const vs = uv.filter((_, i) => i % 2 === 1);
    expect(Math.max(...us) - Math.min(...us)).toBeCloseTo(0.3);
    expect(Math.max(...vs) - Math.min(...vs)).toBeCloseTo(0.6);
  });

  it("échelle constante : doubler la taille double l'étendue UV", () => {
    const g2 = buildBoxGeometryData([1200, 18, 300], { texScaleMm: 1000 });
    const vs = g2.uvs.slice(16, 24).filter((_, i) => i % 2 === 1);
    expect(Math.max(...vs) - Math.min(...vs)).toBeCloseTo(1.2);
  });

  it('décalage appliqué (en mm)', () => {
    const g3 = buildBoxGeometryData(size, { texScaleMm: 1000, texOffset: [500, 250] });
    const u0 = Math.min(...g3.uvs.slice(16, 24).filter((_, i) => i % 2 === 0));
    const v0 = Math.min(...g3.uvs.slice(16, 24).filter((_, i) => i % 2 === 1));
    expect(u0).toBeCloseTo(0.5);
    expect(v0).toBeCloseTo(0.25);
  });

  it('bois de bout : sur la face normale au fil, V = épaisseur', () => {
    expect(faceUvAxes(size, 0, 0)).toEqual({ u: 2, v: 1 });
    // fil à 90° : fil sur Z, la face +Y a V = Z
    expect(faceUvAxes(size, 90, 1).v).toBe(2);
  });

  it('normales sortantes et triangles orientés vers l\'extérieur', () => {
    for (let f = 0; f < 6; f++) {
      const [a, b, c] = g.indices.slice(f * 6, f * 6 + 3);
      const p = (i: number) => g.positions.slice(i * 3, i * 3 + 3);
      const [pa, pb, pc] = [p(a), p(b), p(c)];
      const e1 = pb.map((v, i) => v - pa[i]);
      const e2 = pc.map((v, i) => v - pa[i]);
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const normal = g.normals.slice(a * 3, a * 3 + 3);
      expect(n[0] * normal[0] + n[1] * normal[1] + n[2] * normal[2]).toBeGreaterThan(0);
      // la normale pointe vers l'extérieur (même signe que la position)
      expect(pa[0] * normal[0] + pa[1] * normal[1] + pa[2] * normal[2]).toBeGreaterThan(0);
    }
  });
});

// ---------------------------------------------------------------------------
// Cas limites ajoutés par l'agent testeur
// ---------------------------------------------------------------------------
import { FACE_ORDER, isMainFace } from './uv';
import type { Vec3 } from './model';

/** UV (u, v) des 4 sommets de la face d'index `f`. */
function faceUv(g: ReturnType<typeof buildBoxGeometryData>, f: number): { us: number[]; vs: number[] } {
  const uv = g.uvs.slice(f * 8, f * 8 + 8);
  return { us: uv.filter((_, i) => i % 2 === 0), vs: uv.filter((_, i) => i % 2 === 1) };
}
const span = (a: number[]) => Math.max(...a) - Math.min(...a);

describe('uv — cas limites', () => {
  it('ordre des faces +X, -X, +Y, -Y, +Z, -Z', () => {
    expect(FACE_ORDER.map(([a, s]) => `${s > 0 ? '+' : '-'}${'XYZ'[a]}`)).toEqual(['+X', '-X', '+Y', '-Y', '+Z', '-Z']);
  });
  it('normales unitaires conformes à l\'ordre des faces', () => {
    const g = buildBoxGeometryData([600, 18, 300]);
    FACE_ORDER.forEach(([a, s], f) => {
      for (let k = 0; k < 4; k++) {
        const n = g.normals.slice((f * 4 + k) * 3, (f * 4 + k) * 3 + 3);
        const expected = [0, 0, 0]; expected[a] = s;
        expect(n).toEqual(expected);
      }
    });
  });
  it('les sommets couvrent exactement la boîte', () => {
    const g = buildBoxGeometryData([600, 18, 300]);
    for (let a = 0; a < 3; a++) {
      const c = g.positions.filter((_, i) => i % 3 === a);
      expect(Math.min(...c)).toBe(-[600, 18, 300][a] / 2);
      expect(Math.max(...c)).toBe([600, 18, 300][a] / 2);
    }
  });
  it('échelle par défaut 1000 mm si non fournie, nulle ou négative', () => {
    for (const texScaleMm of [undefined, 0, -500]) {
      const g = buildBoxGeometryData([600, 18, 300], { texScaleMm });
      expect(span(faceUv(g, 2).vs)).toBeCloseTo(0.6);
    }
  });
  it('échelle de 500 mm : étendue UV doublée', () => {
    const g = buildBoxGeometryData([600, 18, 300], { texScaleMm: 500 });
    expect(span(faceUv(g, 2).vs)).toBeCloseTo(1.2);
    expect(span(faceUv(g, 2).us)).toBeCloseTo(0.6);
  });
  it('UV commencent à 0 sans décalage (depuis le coin minimum)', () => {
    const g = buildBoxGeometryData([600, 18, 300]);
    for (let f = 0; f < 6; f++) {
      expect(Math.min(...faceUv(g, f).us)).toBeCloseTo(0);
      expect(Math.min(...faceUv(g, f).vs)).toBeCloseTo(0);
    }
  });
  it('décalages négatifs et en V (mm) appliqués à toutes les faces', () => {
    const g = buildBoxGeometryData([600, 18, 300], { texOffset: [-200, 700] });
    for (let f = 0; f < 6; f++) {
      expect(Math.min(...faceUv(g, f).us)).toBeCloseTo(-0.2);
      expect(Math.min(...faceUv(g, f).vs)).toBeCloseTo(0.7);
    }
  });
  it('fil à 90° : la face principale +Y porte Z en V et X en U', () => {
    const g = buildBoxGeometryData([600, 18, 300], { grain: 90 });
    expect(g.faceAxes[2]).toEqual({ u: 0, v: 2 });
    expect(span(faceUv(g, 2).vs)).toBeCloseTo(0.3);
    expect(span(faceUv(g, 2).us)).toBeCloseTo(0.6);
  });
  it('fil à 90° : le chant long +X porte le fil Z en V, le chant +Z devient bois de bout', () => {
    expect(faceUvAxes([600, 18, 300], 90, 0)).toEqual({ u: 1, v: 2 });
    // la face +Z devient bois de bout : V = épaisseur (Y)
    expect(faceUvAxes([600, 18, 300], 90, 2)).toEqual({ u: 0, v: 1 });
  });
  it('U et V toujours distincts et dans le plan de la face', () => {
    const sizes: Vec3[] = [[600, 18, 300], [18, 720, 560], [600, 720, 5], [100, 100, 100], [18, 18, 600], [300, 18, 300]];
    for (const s of sizes) for (const grain of [0, 90] as const) for (let n = 0; n < 3; n++) {
      const { u, v } = faceUvAxes(s, grain, n as 0 | 1 | 2);
      expect(u).not.toBe(v);
      expect(u).not.toBe(n);
      expect(v).not.toBe(n);
    }
  });
  it('panneau vertical (épaisseur X) : faces ±X principales', () => {
    const g = buildBoxGeometryData([18, 720, 560]);
    expect(g.groups.map((x) => x.materialIndex)).toEqual([
      MATERIAL_MAIN, MATERIAL_MAIN, MATERIAL_EDGE, MATERIAL_EDGE, MATERIAL_EDGE, MATERIAL_EDGE,
    ]);
    expect(g.faceAxes[0].v).toBe(1); // fil vertical
  });
  it('fond (épaisseur Z) : faces ±Z principales', () => {
    expect(isMainFace([600, 720, 5], 2)).toBe(true);
    expect(isMainFace([600, 720, 5], 0)).toBe(false);
  });
  it('dimensions égales : exactement 2 faces principales, sans erreur', () => {
    for (const s of [[100, 100, 100], [18, 18, 600], [300, 18, 300]] as Vec3[]) {
      const g = buildBoxGeometryData(s);
      expect(g.groups.filter((x) => x.materialIndex === MATERIAL_MAIN)).toHaveLength(2);
      expect(g.uvs.every(Number.isFinite)).toBe(true);
    }
  });
  it('épaisseur égale entre deux axes : le premier axe est retenu', () => {
    expect(thicknessAxis([18, 18, 600])).toBe(0);
    expect(thicknessAxis([600, 18, 18])).toBe(1);
    expect(thicknessAxis([100, 100, 100])).toBe(0);
  });
  it('largeur et profondeur égales : fil sur le premier axe, 90° sur l\'autre', () => {
    expect(grainAxis([300, 18, 300], 0)).toBe(0);
    expect(grainAxis([300, 18, 300], 90)).toBe(2);
  });
  it('triangles orientés vers l\'extérieur pour plusieurs formes et fils', () => {
    const sizes: Vec3[] = [[18, 720, 560], [600, 720, 5], [100, 100, 100]];
    for (const s of sizes) for (const grain of [0, 90] as const) {
      const g = buildBoxGeometryData(s, { grain });
      for (let t = 0; t < 12; t++) {
        const [a, b, c] = g.indices.slice(t * 3, t * 3 + 3);
        const p = (i: number) => g.positions.slice(i * 3, i * 3 + 3);
        const [pa, pb, pc] = [p(a), p(b), p(c)];
        const e1 = pb.map((v, i) => v - pa[i]);
        const e2 = pc.map((v, i) => v - pa[i]);
        const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        const normal = g.normals.slice(a * 3, a * 3 + 3);
        expect(n[0] * normal[0] + n[1] * normal[1] + n[2] * normal[2]).toBeGreaterThan(0);
      }
    }
  });
  it('indices dans les bornes (24 sommets)', () => {
    const g = buildBoxGeometryData([600, 18, 300]);
    expect(Math.max(...g.indices)).toBe(23);
    expect(Math.min(...g.indices)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Étape 2 : décalage en mm, sens du fil de l'image, réglages des chants
// ---------------------------------------------------------------------------
describe('UV étape 2', () => {
  const size: [number, number, number] = [600, 18, 300];
  const faceUv = (uvs: number[], face: number) => {
    const s = uvs.slice(face * 8, face * 8 + 8);
    const us = s.filter((_, i) => i % 2 === 0);
    const vs = s.filter((_, i) => i % 2 === 1);
    return { uMin: Math.min(...us), uMax: Math.max(...us), vMin: Math.min(...vs), vMax: Math.max(...vs) };
  };

  it('le décalage en mm ne dépend pas de l\'échelle (même motif en mm)', () => {
    for (const scale of [250, 1000, 2400]) {
      const g = buildBoxGeometryData(size, { texScaleMm: scale, texOffset: [40, 120] });
      const f = faceUv(g.uvs, 2);
      expect(f.uMin * scale).toBeCloseTo(40);
      expect(f.vMin * scale).toBeCloseTo(120);
      expect((f.vMax - f.vMin) * scale).toBeCloseTo(600);
    }
  });

  it('décalage négatif accepté', () => {
    const g = buildBoxGeometryData(size, { texScaleMm: 1000, texOffset: [-100, -50] });
    const f = faceUv(g.uvs, 2);
    expect(f.uMin).toBeCloseTo(-0.1);
    expect(f.vMin).toBeCloseTo(-0.05);
  });

  it('textureGrain 90 : U et V permutés (le fil de la planche suit U de l\'image)', () => {
    const g0 = buildBoxGeometryData(size, { texScaleMm: 1000, texOffset: [10, 20] });
    const g90 = buildBoxGeometryData(size, { texScaleMm: 1000, texOffset: [10, 20], textureGrain: 90 });
    for (let i = 0; i < g0.uvs.length; i += 2) {
      expect(g90.uvs[i]).toBeCloseTo(g0.uvs[i + 1]);
      expect(g90.uvs[i + 1]).toBeCloseTo(g0.uvs[i]);
    }
    const f = faceUv(g90.uvs, 2);
    expect(f.uMax - f.uMin).toBeCloseTo(0.6); // fil (X, 600 mm) sur U
  });

  it('textureGrain combiné au fil de la planche à 90°', () => {
    const g = buildBoxGeometryData(size, { texScaleMm: 1000, grain: 90, textureGrain: 90 });
    const f = faceUv(g.uvs, 2);
    expect(f.uMax - f.uMin).toBeCloseTo(0.3); // fil sur Z (300 mm), porté par U de l'image
    expect(f.vMax - f.vMin).toBeCloseTo(0.6);
  });

  it('les chants peuvent avoir leur propre échelle et leur propre sens d\'image', () => {
    const g = buildBoxGeometryData(size, { texScaleMm: 1000, edge: { texScaleMm: 500, textureGrain: 90 } });
    const top = faceUv(g.uvs, 2);
    expect(top.vMax - top.vMin).toBeCloseTo(0.6); // faces : 1000 mm
    const front = faceUv(g.uvs, 4); // +Z : chant 600 × 18, fil X
    expect(front.uMax - front.uMin).toBeCloseTo(1.2); // fil (600 mm / 500) sur U (image à 90°)
    expect(front.vMax - front.vMin).toBeCloseTo(0.036);
  });

  it('sans réglage de chant, les chants reprennent l\'échelle des faces', () => {
    const g = buildBoxGeometryData(size, { texScaleMm: 2000 });
    const front = faceUv(g.uvs, 4);
    expect(front.vMax - front.vMin).toBeCloseTo(0.3);
  });

  it('échelle invalide (0, NaN, négative) → 1000 mm', () => {
    for (const s of [0, NaN, -5]) {
      const g = buildBoxGeometryData(size, { texScaleMm: s });
      const f = faceUv(g.uvs, 2);
      expect(f.vMax - f.vMin).toBeCloseTo(0.6);
    }
  });
});
