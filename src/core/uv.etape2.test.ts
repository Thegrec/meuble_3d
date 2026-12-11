// Tests complémentaires de l'étape 2 (agent testeur) : UV en mm avec décalage, sens de l'image,
// échelles différentes faces/chants.
import { describe, expect, it } from 'vitest';
import { buildBoxGeometryData, faceUvAxes, isMainFace, type UvOptions } from './uv';
import { grainAxis, type Vec3 } from './model';

const size: Vec3 = [600, 18, 300]; // tablette : épaisseur Y, fil X
const faceUv = (uvs: number[], face: number) => {
  const s = uvs.slice(face * 8, face * 8 + 8);
  const us = s.filter((_, i) => i % 2 === 0);
  const vs = s.filter((_, i) => i % 2 === 1);
  return { uMin: Math.min(...us), uMax: Math.max(...us), vMin: Math.min(...vs), vMax: Math.max(...vs) };
};

/** Coordonnée de texture (en mm d'image) le long du fil de la planche, au sommet `i` de la face. */
function imageAlongGrainMm(opts: UvOptions, face: number, vertex: number, scale: number, rot: 0 | 90): number {
  const g = buildBoxGeometryData(size, opts);
  const u = g.uvs[(face * 4 + vertex) * 2];
  const v = g.uvs[(face * 4 + vertex) * 2 + 1];
  // Image à 0° : fil de l'image le long de V ; à 90° : le long de U.
  return (rot === 90 ? u : v) * scale;
}

describe('UV — décalage en mm (texOffset)', () => {
  it('le décalage V (le long du fil) déplace le motif le long du fil de la planche, quelle que soit la rotation de l\'image', () => {
    for (const rot of [0, 90] as const) {
      for (const scale of [400, 1000]) {
        const a = imageAlongGrainMm({ texScaleMm: scale, textureGrain: rot, texOffset: [0, 0] }, 2, 0, scale, rot);
        const b = imageAlongGrainMm({ texScaleMm: scale, textureGrain: rot, texOffset: [0, 100] }, 2, 0, scale, rot);
        expect(b - a).toBeCloseTo(100);
      }
    }
  });

  it('le décalage U (travers du fil) ne change pas la coordonnée le long du fil', () => {
    for (const rot of [0, 90] as const) {
      const a = imageAlongGrainMm({ textureGrain: rot, texOffset: [0, 0] }, 2, 0, 1000, rot);
      const b = imageAlongGrainMm({ textureGrain: rot, texOffset: [250, 0] }, 2, 0, 1000, rot);
      expect(b).toBeCloseTo(a);
    }
  });

  it('fil de planche à 90° : le décalage V suit toujours le fil (axe Z)', () => {
    const g0 = buildBoxGeometryData(size, { grain: 90, texOffset: [0, 0] });
    const g1 = buildBoxGeometryData(size, { grain: 90, texOffset: [0, 50] });
    expect(g0.faceAxes[2].v).toBe(grainAxis(size, 90));
    expect(faceUv(g1.uvs, 2).vMin - faceUv(g0.uvs, 2).vMin).toBeCloseTo(0.05);
  });

  it('les chants reçoivent le même décalage en mm, divisé par l\'échelle des chants', () => {
    const g = buildBoxGeometryData(size, { texScaleMm: 1000, texOffset: [30, 70], edge: { texScaleMm: 250 } });
    const front = faceUv(g.uvs, 4); // +Z, chant, U = Y (épaisseur), V = X (fil)
    expect(front.uMin * 250).toBeCloseTo(30);
    expect(front.vMin * 250).toBeCloseTo(70);
    const top = faceUv(g.uvs, 2);
    expect(top.uMin * 1000).toBeCloseTo(30);
    expect(top.vMin * 1000).toBeCloseTo(70);
  });

  it('gros décalages (plusieurs mètres) : UV finis et étendue inchangée', () => {
    const g = buildBoxGeometryData(size, { texOffset: [123456.5, -98765.25] });
    expect(g.uvs.every(Number.isFinite)).toBe(true);
    const f = faceUv(g.uvs, 2);
    expect(f.vMax - f.vMin).toBeCloseTo(0.6, 6);
  });

  it('décalage absent ≡ [0, 0]', () => {
    expect(buildBoxGeometryData(size, {}).uvs).toEqual(buildBoxGeometryData(size, { texOffset: [0, 0] }).uvs);
  });

  // Corrigé à l'étape 3 (ex-BUG) : le décalage n'est pas assaini comme l'échelle : texOffset [NaN, Infinity] produit des UV NaN/Infinity
  // (src/core/uv.ts:75 et 103-104). Non atteignable par l'interface (MaterialSection refuse), mais un
  // projet chargé (étape 3) ou un patch programmatique peut l'injecter. Gravité très faible.
  it('décalage non fini → traité comme 0', () => {
    const g = buildBoxGeometryData(size, { texOffset: [Number.NaN, Number.POSITIVE_INFINITY] });
    expect(g.uvs.every(Number.isFinite)).toBe(true);
  });
});

describe('UV — grainRotation (sens du fil dans l\'image)', () => {
  it('chants : sens d\'image hérité des faces si non précisé', () => {
    const g = buildBoxGeometryData(size, { textureGrain: 90 });
    const gEdge0 = buildBoxGeometryData(size, { textureGrain: 90, edge: { textureGrain: 0 } });
    const front = faceUv(g.uvs, 4);
    expect(front.uMax - front.uMin).toBeCloseTo(0.6); // fil (X) sur U
    const front0 = faceUv(gEdge0.uvs, 4);
    expect(front0.vMax - front0.vMin).toBeCloseTo(0.6); // chant à 0° : fil sur V
  });

  it('faces à 0°, chants à 90° : seules les UV des chants sont permutées', () => {
    const a = buildBoxGeometryData(size, {});
    const b = buildBoxGeometryData(size, { edge: { textureGrain: 90 } });
    for (let face = 0; face < 6; face++) {
      const main = isMainFace(size, [0, 0, 1, 1, 2, 2][face] as 0 | 1 | 2);
      for (let k = 0; k < 4; k++) {
        const i = (face * 4 + k) * 2;
        if (main) expect([b.uvs[i], b.uvs[i + 1]]).toEqual([a.uvs[i], a.uvs[i + 1]]);
        else expect([b.uvs[i], b.uvs[i + 1]]).toEqual([a.uvs[i + 1], a.uvs[i]]);
      }
    }
  });

  it('permutation : positions et indices inchangés (seules les UV changent)', () => {
    const a = buildBoxGeometryData(size, {});
    const b = buildBoxGeometryData(size, { textureGrain: 90, edge: { textureGrain: 90 } });
    expect(b.positions).toEqual(a.positions);
    expect(b.indices).toEqual(a.indices);
    expect(b.faceAxes).toEqual(a.faceAxes);
  });
});

describe('UV — échelles différentes faces / chants', () => {
  it('échelle des chants seule (faces par défaut 1000)', () => {
    const g = buildBoxGeometryData(size, { edge: { texScaleMm: 100 } });
    expect(faceUv(g.uvs, 2).vMax - faceUv(g.uvs, 2).vMin).toBeCloseTo(0.6);
    expect(faceUv(g.uvs, 0).vMax - faceUv(g.uvs, 0).vMin).toBeCloseTo(0.18); // +X : chant 18 × 300, V = épaisseur (bois de bout)
  });

  it('échelle de chant invalide → échelle des faces', () => {
    for (const s of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const g = buildBoxGeometryData(size, { texScaleMm: 500, edge: { texScaleMm: s } });
      const front = faceUv(g.uvs, 4);
      expect(front.vMax - front.vMin).toBeCloseTo(1.2);
    }
  });

  it('panneau vertical (épaisseur X) : les chants sont ±Y et ±Z avec leur propre échelle', () => {
    const side: Vec3 = [18, 720, 560];
    const g = buildBoxGeometryData(side, { texScaleMm: 1000, edge: { texScaleMm: 360 } });
    expect(isMainFace(side, 0)).toBe(true);
    const plusX = faceUv(g.uvs, 0);
    expect(plusX.vMax - plusX.vMin).toBeCloseTo(0.72); // fil Y (720) / 1000
    const plusZ = faceUv(g.uvs, 4); // chant avant : 18 × 720
    expect(plusZ.vMax - plusZ.vMin).toBeCloseTo(2); // 720 / 360
    expect(plusZ.uMax - plusZ.uMin).toBeCloseTo(0.05); // 18 / 360
  });

  it('faceUvAxes cohérent avec faceAxes de la géométrie', () => {
    const g = buildBoxGeometryData(size, { grain: 90 });
    for (const [i, n] of ([0, 0, 1, 1, 2, 2] as const).entries()) expect(g.faceAxes[i]).toEqual(faceUvAxes(size, 90, n));
  });
});
