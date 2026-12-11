// Tests complémentaires de l'étape 3 (agent TESTEUR) : taille d'export PNG et lecture GLB.
// Convention : `it.fails` + « BUG: » = bug constaté et documenté (la suite reste verte).
import { describe, expect, it } from 'vitest';
import { exportSize, MAX_EXPORT_SIZE } from './exportSize';
import { parseGlb } from './glb';

describe('exportSize : bornes 8192 et limite GPU', () => {
  it('8192 exactement : non réduit ; 8193 : réduit proportionnellement', () => {
    expect(exportSize({ width: 4096, height: 2048 }, 2)).toEqual({ width: 8192, height: 4096, clamped: false });
    expect(exportSize({ width: 2048, height: 2048 }, 4)).toEqual({ width: 8192, height: 8192, clamped: false });
    const r = exportSize({ width: 4097, height: 2000 }, 2);
    expect(r.clamped).toBe(true);
    expect(r.width).toBe(8192);
    expect(r.height).toBe(Math.round(8192 * 2000 / 4097));
  });
  it('dimension verticale dominante réduite elle aussi', () => {
    const r = exportSize({ width: 1000, height: 3000 }, 4);
    expect(r).toEqual({ width: Math.round(8192 / 3), height: 8192, clamped: true });
  });
  it('limite GPU plus petite (4096) appliquée ; plus grande (16384) plafonnée à 8192', () => {
    expect(exportSize({ width: 1920, height: 1080 }, 4, undefined, 4096)).toEqual({ width: 4096, height: 2304, clamped: true });
    expect(exportSize({ width: 1920, height: 1080 }, 2, undefined, 4096)).toEqual({ width: 3840, height: 2160, clamped: false });
    expect(exportSize({ width: 3000, height: 1000 }, 4, undefined, 16384).width).toBe(MAX_EXPORT_SIZE);
    expect(exportSize({ width: 3000, height: 1000 }, 4, undefined, Infinity).width).toBe(MAX_EXPORT_SIZE);
    expect(exportSize({ width: 100, height: 100 }, 1, undefined, 4096.9)).toEqual({ width: 100, height: 100, clamped: false });
    expect(exportSize({ width: 5000, height: 5000 }, 1, undefined, 4096.9).width).toBe(4096);
  });
  it('rapports extrêmes : aucune dimension < 1 ni > limite', () => {
    for (const [w, h, m] of [[8000, 1, 4], [1, 8000, 4], [10000, 3, 1], [3, 10000, 1]] as [number, number, 1 | 4][]) {
      const r = exportSize({ width: w, height: h }, m);
      expect(r.width >= 1 && r.width <= 8192 && r.height >= 1 && r.height <= 8192, `${w}×${h}`).toBe(true);
    }
    const c = exportSize({ width: 1, height: 8000 }, 'custom', 100);
    expect(c).toEqual({ width: 1, height: 8192, clamped: true });
  });
  it('taille de base nulle ou fractionnaire → au moins 1 px', () => {
    expect(exportSize({ width: 0, height: 0 }, 2)).toEqual({ width: 2, height: 2, clamped: false });
    expect(exportSize({ width: 799.6, height: 600.4 }, 1)).toEqual({ width: 800, height: 600, clamped: false });
  });
  it('largeur personnalisée invalide (0, négative, < 1, NaN, infinie) → RangeError', () => {
    for (const c of [0, -5, 0.4, Number.NaN, Infinity, -Infinity, undefined]) {
      expect(() => exportSize({ width: 800, height: 600 }, 'custom', c as number), String(c)).toThrow(RangeError);
    }
    expect(exportSize({ width: 800, height: 600 }, 'custom', 1.4)).toEqual({ width: 1, height: 1, clamped: false });
    expect(exportSize({ width: 800, height: 600 }, 'custom', 1e9)).toEqual({ width: 8192, height: 6144, clamped: true });
  });
  it('limite GPU nulle ou négative → 1 px (jamais 0)', () => {
    expect(exportSize({ width: 800, height: 600 }, 1, undefined, 0)).toEqual({ width: 1, height: 1, clamped: true });
    expect(exportSize({ width: 800, height: 600 }, 1, undefined, -10)).toEqual({ width: 1, height: 1, clamped: true });
  });
  // CORRIGÉ (ex-BUG: gravité très faible, non atteignable aujourd'hui : maxRenderSize() et viewPixelSize()
  // renvoient des nombres finis) une limite ou une taille de base NaN donne une image NaN × NaN :
  // `Math.max(1, NaN)` vaut NaN (src/core/exportSize.ts:14-15 et 26). La fonction pure promet
  // pourtant « aucune dimension > max » ; renderer.setSize(NaN) casserait le rendu.
  // Choix du correctif : erreur claire (RangeError) plutôt qu'une taille inventée.
  it('valeurs non finies (limite NaN, base NaN) → RangeError explicite, jamais NaN × NaN', () => {
    expect(() => exportSize({ width: 800, height: 600 }, 1, undefined, Number.NaN)).toThrow(RangeError);
    expect(() => exportSize({ width: Number.NaN, height: 600 }, 2)).toThrow(/Taille de la vue invalide/);
    expect(() => exportSize({ width: 800, height: Infinity }, 2)).toThrow(RangeError);
  });
});

// ------------------------------------------------------------------ GLB
function makeGlb(json: unknown, bin = new Uint8Array(0)): Uint8Array {
  let j = new TextEncoder().encode(JSON.stringify(json));
  j = Uint8Array.from([...j, ...Array((4 - (j.length % 4)) % 4).fill(0x20)]);
  const binPad = (4 - (bin.length % 4)) % 4;
  const total = 20 + j.length + (bin.length ? 8 + bin.length + binPad : 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, j.length, true); dv.setUint32(16, 0x4e4f534a, true); out.set(j, 20);
  if (bin.length) {
    const o = 20 + j.length;
    dv.setUint32(o, bin.length + binPad, true); dv.setUint32(o + 4, 0x004e4942, true); out.set(bin, o + 8);
  }
  return out;
}
const setU32 = (b: Uint8Array, off: number, v: number) => { const c = b.slice(); new DataView(c.buffer).setUint32(off, v, true); return c; };

describe('parseGlb : fichiers tronqués, magique, blocs corrompus', () => {
  const good = makeGlb({ asset: { version: '2.0' }, nodes: [{ name: 'Côté' }] }, Uint8Array.from({ length: 37 }, (_, i) => i));
  it('fichier valide lu (y compris dans un tampon plus grand, byteOffset ≠ 0)', () => {
    expect(parseGlb(good).binLength).toBe(40);
    const big = new Uint8Array(good.length + 13);
    big.set(good, 5);
    expect(parseGlb(big.subarray(5, 5 + good.length)).json.nodes?.[0].name).toBe('Côté');
  });
  it('troncature à n\'importe quelle longueur → erreur', () => {
    for (let len = 0; len < good.length; len++) expect(() => parseGlb(good.slice(0, len)), String(len)).toThrow();
  });
  it('troncature avec longueur d\'en-tête recalculée : bloc binaire ou JSON tronqué détecté', () => {
    const jsonLen = new DataView(good.buffer).getUint32(12, true);
    const cutBin = setU32(good.slice(0, good.length - 8), 8, good.length - 8);
    expect(() => parseGlb(cutBin)).toThrow(/binaire GLB tronqué/);
    const cutHead = setU32(good.slice(0, 20 + jsonLen + 4), 8, 20 + jsonLen + 4);
    expect(() => parseGlb(cutHead)).toThrow(/tronqué/);
    const cutJson = setU32(good.slice(0, 20 + jsonLen - 4), 8, 20 + jsonLen - 4);
    expect(() => parseGlb(cutJson)).toThrow(/Bloc JSON GLB invalide/);
  });
  it('mauvais magique, version 1 ou 3, longueur annoncée fausse → erreur explicite', () => {
    expect(() => parseGlb(setU32(good, 0, 0x46546c68))).toThrow(/magique/);
    expect(() => parseGlb(setU32(good, 0, 0x676c5446))).toThrow(/magique/); // « glTF » gros-boutiste
    expect(() => parseGlb(setU32(good, 4, 1))).toThrow(/Version GLB non prise en charge : 1/);
    expect(() => parseGlb(setU32(good, 4, 3))).toThrow(/Version GLB/);
    expect(() => parseGlb(setU32(good, 8, good.length + 4))).toThrow(/incohérente/);
  });
  it('types de blocs inversés / inconnus → erreur', () => {
    expect(() => parseGlb(setU32(good, 16, 0x004e4942))).toThrow(/non JSON/);
    const jsonLen = new DataView(good.buffer).getUint32(12, true);
    expect(() => parseGlb(setU32(good, 20 + jsonLen + 4, 0x4e4f534a))).toThrow(/non binaire/);
  });
  it('longueur du bloc JSON non multiple de 4, nulle ou démesurée → erreur', () => {
    expect(() => parseGlb(setU32(good, 12, 6))).toThrow();
    expect(() => parseGlb(setU32(good, 12, 0))).toThrow();
    expect(() => parseGlb(setU32(good, 12, 0xfffffff0))).toThrow(/Bloc JSON GLB invalide/);
  });
  it('JSON corrompu (octets aléatoires, accolade manquante) → erreur', () => {
    const c = good.slice();
    c[21] = 0x7b; c[22] = 0xff; c[23] = 0x00;
    expect(() => parseGlb(c)).toThrow();
    const raw = new TextEncoder().encode('{"asset":{"version":"2.0"}   ');
    const g2 = makeGlb({});
    const g3 = new Uint8Array(20 + 32);
    g3.set(g2.subarray(0, 20));
    g3.set(raw, 20);
    g3.fill(0x20, 20 + raw.length);
    const fixed = setU32(setU32(g3, 12, 32), 8, g3.length);
    expect(() => parseGlb(fixed)).toThrow();
  });
  // CORRIGÉ (ex-BUG: gravité très faible, outil de vérification) un bloc JSON valide mais qui n'est pas un
  // objet (« null », « [] », « 3 ») est accepté : `json` vaut null et l'appelant plante plus loin
  // sur `info.json.nodes` au lieu de recevoir une erreur explicite (src/core/glb.ts:35).
  it('bloc JSON non objet (null) → erreur explicite', () => {
    expect(() => parseGlb(makeGlb(null))).toThrow(/JSON/);
  });
});
