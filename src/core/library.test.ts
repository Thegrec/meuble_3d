import { describe, expect, it } from 'vitest';
import { clampScale, normalizeMaterial, parseLibrary, planImport, serializeLibrary } from './library';

describe('library.json', () => {
  it('aller-retour', () => {
    const m = {
      id: 'm_1', name: 'Wood049', maps: { color: 'Wood049_2K-JPG_Color.jpg', normal: 'n.jpg' }, normalDX: false,
      scaleMm: 1200, grainRotation: 90 as const, source: 'ambientcg' as const, assetId: 'Wood049', thumb: 'thumb.png', tint: '#a0804f',
    };
    expect(parseLibrary(serializeLibrary([m]))).toEqual([m]);
  });
  it('fichier absent, vide, corrompu', () => {
    expect(parseLibrary(null)).toEqual([]);
    expect(parseLibrary('')).toEqual([]);
    expect(parseLibrary('{oups')).toEqual([]);
    expect(parseLibrary('{"materials": 3}')).toEqual([]);
  });
  it('entrées invalides ignorées, doublons retirés, valeurs par défaut', () => {
    const list = parseLibrary(JSON.stringify({ materials: [
      null, { name: 'sans id' }, { id: '../evil' }, { id: 'a', scaleMm: -3, grainRotation: 45, source: 'pirate', maps: { color: '../x.jpg', normal: 'ok.jpg' } },
      { id: 'a', name: 'doublon' },
    ] }));
    expect(list).toEqual([{ id: 'a', name: 'a', maps: { normal: 'ok.jpg' }, normalDX: false, scaleMm: 1000, grainRotation: 0, source: 'image' }]);
  });
  it('accepte un tableau nu', () => {
    expect(parseLibrary('[{"id":"b","name":"B"}]')[0].name).toBe('B');
  });
  it('clampScale', () => {
    expect(clampScale(0)).toBe(1000);
    expect(clampScale('500')).toBe(500);
    expect(clampScale(1e9)).toBe(100000);
    expect(normalizeMaterial({ id: 'x', tint: 'rouge' })?.tint).toBeUndefined();
  });
});

describe('planImport', () => {
  it('ZIP : un matériau par ZIP', () => {
    expect(planImport(['A_2K-JPG.zip', 'B_1K-JPG.ZIP'])).toEqual([{ kind: 'zip', file: 'A_2K-JPG.zip' }, { kind: 'zip', file: 'B_1K-JPG.ZIP' }]);
  });
  it('dossier ambientCG : un seul matériau avec toutes les images', () => {
    const files = ['Wood049_2K-JPG_Color.jpg', 'Wood049_2K-JPG_NormalGL.jpg', 'Wood049.png', 'Wood049_2K-JPG.mtlx'];
    expect(planImport(files)).toEqual([{ kind: 'maps', files: ['Wood049_2K-JPG_Color.jpg', 'Wood049_2K-JPG_NormalGL.jpg', 'Wood049.png'] }]);
  });
  it('images simples : une teinte par image', () => {
    expect(planImport(['chene.jpg', 'noyer.png'])).toEqual([{ kind: 'image', file: 'chene.jpg' }, { kind: 'image', file: 'noyer.png' }]);
  });
  it('une seule carte Color : image simple', () => {
    expect(planImport(['Wood_Color.jpg'])).toEqual([{ kind: 'image', file: 'Wood_Color.jpg' }]);
  });
  it('fichiers non pris en charge ignorés', () => {
    expect(planImport(['notes.txt', 'x.usda'])).toEqual([]);
  });
});
