// Tests complémentaires de l'étape 2 (agent testeur) : library.json corrompu, normalisation, planImport.
// Convention : `it.fails` + « BUG: » = bug constaté et documenté (la suite reste verte).
import { describe, expect, it } from 'vitest';
import { clampScale, normalizeMaterial, parseLibrary, planImport, serializeLibrary } from './library';

describe('library.json corrompu ou inattendu', () => {
  it('JSON valide mais racine inattendue', () => {
    for (const t of ['null', 'true', '42', '"texte"', '{}', '{"materials":null}', '{"materials":{"0":{"id":"a"}}}', '[1,2,3]', '[null]']) {
      expect(parseLibrary(t)).toEqual([]);
    }
  });
  it('fichier tronqué (écriture interrompue)', () => {
    const full = serializeLibrary([{ id: 'a', name: 'A', maps: { color: 'c.jpg' }, normalDX: false, scaleMm: 1000, grainRotation: 0, source: 'image' }]);
    for (let i = 1; i < full.length - 1; i += 7) expect(() => parseLibrary(full.slice(0, i))).not.toThrow();
    expect(parseLibrary(full.slice(0, full.length - 3))).toEqual([]);
  });
  it('octets binaires / caractères de remplacement', () => {
    expect(parseLibrary('\u0000\u0001\uFFFD{')).toEqual([]);
  });
  it('BOM UTF-8 en tête : le texte décodé par TextDecoder n\'en a pas, mais parseLibrary seul le refuse', () => {
    // TextDecoder('utf-8') retire le BOM par défaut : le cas réel (src/materials/library.ts:41) est couvert.
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('{"materials":[{"id":"a"}]}')]);
    expect(parseLibrary(new TextDecoder().decode(bytes))).toHaveLength(1);
  });
  it('très gros fichier avec beaucoup d\'entrées invalides : seules les valides restent, ordre conservé', () => {
    const list = [];
    for (let i = 0; i < 2000; i++) list.push(i % 3 === 0 ? { id: `m_${i}` } : { id: `bad id ${i}` });
    const r = parseLibrary(JSON.stringify({ materials: list }));
    expect(r).toHaveLength(667);
    expect(r[0].id).toBe('m_0');
    expect(r[1].id).toBe('m_3');
  });
  it('version future inconnue : entrées lues quand même', () => {
    expect(parseLibrary('{"version":99,"materials":[{"id":"a"}]}')).toHaveLength(1);
  });
});

describe('normalizeMaterial — champs mal typés', () => {
  it('id : longueur, caractères, type', () => {
    expect(normalizeMaterial({ id: 'a'.repeat(64) })?.id).toHaveLength(64);
    expect(normalizeMaterial({ id: 'a'.repeat(65) })).toBeNull();
    for (const id of ['..', '.', 'a/b', 'a\\b', 'a b', 'é', 'C:', '', 12, null, ['a']]) expect(normalizeMaterial({ id })).toBeNull();
    expect(normalizeMaterial({ id: ' ok ' })?.id).toBe('ok');
  });
  it('maps : chaîne au lieu d\'objet, valeurs non textuelles, chemins', () => {
    expect(normalizeMaterial({ id: 'a', maps: 'x' })?.maps).toEqual({});
    expect(normalizeMaterial({ id: 'a', maps: ['c.jpg'] })?.maps).toEqual({});
    expect(normalizeMaterial({ id: 'a', maps: { color: 3, normal: {}, ao: '..', roughness: '.', metalness: 'sub/dir.jpg', displacement: 'C:\\x.jpg' } })?.maps).toEqual({});
    expect(normalizeMaterial({ id: 'a', maps: { color: 'x'.repeat(161) } })?.maps).toEqual({});
    expect(normalizeMaterial({ id: 'a', maps: { color: 'ok.jpg', inconnu: 'z.jpg' } })?.maps).toEqual({ color: 'ok.jpg' });
  });
  it('thumb : chemin refusé', () => {
    expect(normalizeMaterial({ id: 'a', thumb: '../t.png' })?.thumb).toBeUndefined();
    expect(normalizeMaterial({ id: 'a', thumb: '..' })?.thumb).toBeUndefined();
    expect(normalizeMaterial({ id: 'a', thumb: 'thumb.png' })?.thumb).toBe('thumb.png');
  });
  it('booléens / énumérations : seules les valeurs exactes acceptées', () => {
    const m = normalizeMaterial({ id: 'a', normalDX: 'true', grainRotation: '90', source: 'ONLINE' })!;
    expect(m.normalDX).toBe(false);
    expect(m.grainRotation).toBe(0);
    expect(m.source).toBe('image');
    expect(normalizeMaterial({ id: 'a', normalDX: true, grainRotation: 90, source: 'online' })).toMatchObject({ normalDX: true, grainRotation: 90, source: 'online' });
  });
  it('tint : format #rrggbb uniquement, mis en minuscules', () => {
    expect(normalizeMaterial({ id: 'a', tint: '#ABCDEF' })?.tint).toBe('#abcdef');
    for (const t of ['#abc', 'abcdef', '#abcdefg', 'red', 123]) expect(normalizeMaterial({ id: 'a', tint: t })?.tint).toBeUndefined();
  });
  it('name : vide/espaces/non textuel → id', () => {
    expect(normalizeMaterial({ id: 'a', name: '   ' })?.name).toBe('a');
    expect(normalizeMaterial({ id: 'a', name: 5 })?.name).toBe('a');
  });
  it('assetId vide ignoré', () => {
    expect(normalizeMaterial({ id: 'a', assetId: '' })).not.toHaveProperty('assetId');
  });
  it('clampScale : valeurs limites', () => {
    expect(clampScale(Number.NaN)).toBe(1000);
    expect(clampScale(Number.POSITIVE_INFINITY)).toBe(1000);
    expect(clampScale(-1)).toBe(1000);
    expect(clampScale(0.2)).toBe(1);
    expect(clampScale('1,5')).toBe(1000); // virgule française : Number() échoue → défaut
    expect(clampScale(null)).toBe(1000);
    expect(clampScale(undefined)).toBe(1000);
    expect(clampScale('')).toBe(1000);
  });
  it('le résultat ne contient que des champs connus (pas de pollution par le JSON)', () => {
    const m = normalizeMaterial(JSON.parse('{"id":"a","__proto__":{"x":1},"evil":true}'))!;
    expect(Object.keys(m).sort()).toEqual(['grainRotation', 'id', 'maps', 'name', 'normalDX', 'scaleMm', 'source']);
    expect((m as unknown as Record<string, unknown>).x).toBeUndefined();
  });
});

describe('planImport — cas tordus', () => {
  it('casse de l\'extension et mélange ZIP + images', () => {
    expect(planImport(['A.ZIP', 'b.JPEG', 'c.Png'])).toEqual([
      { kind: 'zip', file: 'A.ZIP' }, { kind: 'image', file: 'b.JPEG' }, { kind: 'image', file: 'c.Png' },
    ]);
  });
  it('dossier avec seulement des cartes sans Color : images simples', () => {
    expect(planImport(['W_NormalGL.jpg', 'W_Roughness.jpg'])).toEqual([
      { kind: 'image', file: 'W_NormalGL.jpg' }, { kind: 'image', file: 'W_Roughness.jpg' },
    ]);
  });
  it('dossier ambientCG avec EXR et Opacity : seules les images jpg/png retenues', () => {
    expect(planImport(['W_Color.jpg', 'W_Opacity.jpg', 'W_NormalGL.exr'])).toEqual([{ kind: 'maps', files: ['W_Color.jpg', 'W_Opacity.jpg'] }]);
  });

  // Corrigé à l'étape 3 (ex-BUG) : plusieurs images sans rapport choisies ensemble avec une carte _Color sont fusionnées en un seul
  // matériau : « chene.jpg » devient la vignette de Wood049 au lieu d'être importée comme teinte
  // (src/core/library.ts:105-111). Gravité moyenne (perte silencieuse d'une teinte, vignette fausse).
  it('images simples + une carte _Color : la teinte reste un matériau séparé', () => {
    const plans = planImport(['Wood049_Color.jpg', 'Wood049_Roughness.jpg', 'chene.jpg']);
    expect(plans).toContainEqual({ kind: 'image', file: 'chene.jpg' });
  });

  // Corrigé à l'étape 3 (ex-BUG) : les cartes de DEUX matériaux choisies ensemble (ou un dossier contenant deux jeux) donnent un seul
  // matériau ; les cartes du second sont ignorées sans message (src/core/library.ts:105-111 + detectMaps).
  // Gravité moyenne.
  it('deux jeux de cartes (Wood049_*, Wood050_*) → deux matériaux', () => {
    const plans = planImport(['Wood049_Color.jpg', 'Wood049_NormalGL.jpg', 'Wood050_Color.jpg', 'Wood050_NormalGL.jpg']);
    expect(plans).toHaveLength(2);
  });
});
