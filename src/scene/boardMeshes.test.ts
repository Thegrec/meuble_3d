// Tests de l'étape 2 (agent testeur) : réglages UV effectifs d'une planche et clé de géométrie.
// (three est importé mais aucune fonction ne touche au WebGL.)
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { createBoard } from '../core/model';
import { createBoardGeometry, effectiveUvOptions, geometryKey } from './boardMeshes';

const infos: Record<string, { scaleMm: number; grainRotation: 0 | 90 }> = {
  chene: { scaleMm: 2000, grainRotation: 90 },
  chant: { scaleMm: 500, grainRotation: 0 },
};
const resolver = {
  info: (id: string | null | undefined) => (id && infos[id]) || { scaleMm: 1000, grainRotation: 0 as const },
};

describe('effectiveUvOptions', () => {
  it('sans matériau : 1000 mm, image à 0°', () => {
    const b = createBoard({ size: [600, 18, 300] });
    const o = effectiveUvOptions(b, resolver);
    expect(o).toMatchObject({ grain: 0, texScaleMm: 1000, textureGrain: 0, edge: { texScaleMm: 1000, textureGrain: 0 } });
  });

  it('échelle et sens d\'image du matériau principal, chants identiques par défaut', () => {
    const b = createBoard({ materialId: 'chene' });
    const o = effectiveUvOptions(b, resolver);
    expect(o).toMatchObject({ texScaleMm: 2000, textureGrain: 90, edge: { texScaleMm: 2000, textureGrain: 90 } });
  });

  it('matériau de chant différent : son échelle et son sens d\'image pour les chants', () => {
    const b = createBoard({ materialId: 'chene', edgeMaterialId: 'chant' });
    const o = effectiveUvOptions(b, resolver);
    expect(o.texScaleMm).toBe(2000);
    expect(o.edge).toEqual({ texScaleMm: 500, textureGrain: 0 });
  });

  it('échelle forcée sur la planche : s\'applique aux faces et aux chants', () => {
    const b = createBoard({ materialId: 'chene', edgeMaterialId: 'chant', texScaleMm: 300 });
    const o = effectiveUvOptions(b, resolver);
    expect(o.texScaleMm).toBe(300);
    expect(o.edge?.texScaleMm).toBe(300);
    expect(o.edge?.textureGrain).toBe(0);
  });

  it('décalage transmis tel quel (mm)', () => {
    const b = createBoard({ texOffset: [12.5, -40] });
    expect(effectiveUvOptions(b, resolver).texOffset).toEqual([12.5, -40]);
  });

  it('matériau inconnu (supprimé) : valeurs par défaut', () => {
    const b = createBoard({ materialId: 'disparu' });
    expect(effectiveUvOptions(b, resolver)).toMatchObject({ texScaleMm: 1000, textureGrain: 0 });
  });

  // Correction (retour testeur) : matériau de chant introuvable → les chants reprennent le principal.
  it('matériau de chant introuvable : chants avec l\'échelle et le sens du matériau principal', () => {
    const withKeyOf = { ...resolver, keyOf: (id: string | null | undefined) => (id && infos[id] ? id : null) };
    const b = createBoard({ materialId: 'chene', edgeMaterialId: 'disparu' });
    expect(effectiveUvOptions(b, withKeyOf).edge).toEqual({ texScaleMm: 2000, textureGrain: 90 });
  });
});

describe('geometryKey', () => {
  const b = createBoard({ size: [600, 18, 300], materialId: 'chene' });
  const base = geometryKey(b, effectiveUvOptions(b, resolver));

  it('change avec l\'échelle du matériau, le sens d\'image, le décalage, le fil, la taille, le matériau de chant', () => {
    const variants = [
      createBoard({ ...b, materialId: null }),
      createBoard({ ...b, edgeMaterialId: 'chant' }),
      createBoard({ ...b, texOffset: [0, 1] }),
      createBoard({ ...b, grain: 90 }),
      createBoard({ ...b, size: [601, 18, 300] }),
      createBoard({ ...b, texScaleMm: 999 }),
    ];
    for (const v of variants) expect(geometryKey(v, effectiveUvOptions(v, resolver))).not.toBe(base);
  });

  it('inchangée pour position, rotation, nom', () => {
    const v = createBoard({ ...b, position: [1, 2, 3], rotation: [0, 90, 0], name: 'Autre' });
    expect(geometryKey(v, effectiveUvOptions(v, resolver))).toBe(base);
  });

  it('décalage [1, 23] et [12, 3] distincts (pas de collision de concaténation)', () => {
    const a = createBoard({ ...b, texOffset: [1, 23] });
    const c = createBoard({ ...b, texOffset: [12, 3] });
    expect(geometryKey(a, effectiveUvOptions(a, resolver))).not.toBe(geometryKey(c, effectiveUvOptions(c, resolver)));
  });
});

describe('createBoardGeometry', () => {
  it('6 groupes, attribut uv présent, boîte englobante = taille', () => {
    const b = createBoard({ size: [600, 18, 300], texOffset: [10, 20] });
    const g = createBoardGeometry(b, effectiveUvOptions(b, resolver));
    expect(g.groups).toHaveLength(6);
    expect(g.getAttribute('uv').count).toBe(24);
    const s = g.boundingBox!.getSize(new Vector3());
    expect([s.x, s.y, s.z]).toEqual([600, 18, 300]);
    g.dispose();
  });
});
