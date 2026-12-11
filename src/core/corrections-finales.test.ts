// Tests des corrections de la dernière passe (revue étape 3 : I3, I4, I7, M1, M2, M4, M5, M9 ;
// remarques du testeur : liste de découpe par identifiant, chants introuvables ; GLB fusionné).
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import * as THREE from 'three';
import { createBoard, createBoardNamer, nextBoardName, truncateText, type LibraryMaterial } from './model';
import { buildProjectJson, isSafeId, parseProjectJson, ProjectFileError, serializeProjectJson, ZIP_LIMITS } from './projectFile';
import { crc32Update, packProjectZip, readLimited, rejectOversizedImages, unpackProjectZip } from './projectZip';
import { checkImageDimensions, MAX_IMAGE_SIDE } from './imageSize';
import { buildCutList, csvCell, cutListToCsv, SAME_AS_FACES_LABEL } from './cutlist';
import { mergeGroupsByMaterial } from '../export/gltf';

const mat = (id: string, extra: Partial<LibraryMaterial> = {}): LibraryMaterial => ({
  id, name: id, maps: { color: `${id}_Color.jpg` }, normalDX: false, scaleMm: 1000, grainRotation: 0, source: 'image', ...extra,
});
const doc = (o: Record<string, unknown>) => JSON.stringify({ format: 'meuble3d', version: 1, ...o });

/** En-tête PNG minimal (signature + IHDR) annonçant w × h. */
function pngHeader(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, w);
  dv.setUint32(20, h);
  return b;
}

describe('texte : coupe sans demi-emoji', () => {
  it('truncateText ne laisse jamais de substitut isolé', () => {
    expect(truncateText(`${'a'.repeat(4)}😀`, 5)).toBe('aaaa');
    expect(truncateText(`${'a'.repeat(3)}😀`, 5)).toBe('aaa😀');
    expect(truncateText('abc', 10)).toBe('abc');
    expect(truncateText('a\uD800b', 10)).toBe('a�b'); // substitut isolé déjà présent
  });
});

describe('noms de planches en O(n)', () => {
  it('createBoardNamer suit la règle de nextBoardName', () => {
    const names = ['Planche 2', 'Planche 4', 'Autre'];
    const namer = createBoardNamer(names);
    expect(namer.next()).toBe(nextBoardName(names));
    expect(namer.next()).toBe('Planche 3');
    namer.add('Planche 5');
    expect(namer.next()).toBe('Planche 6');
  });
  it('20 000 planches anonymes lues en moins d\'une seconde', () => {
    const t = performance.now();
    const p = parseProjectJson(doc({ boards: Array.from({ length: ZIP_LIMITS.maxBoards }, () => ({})) }));
    expect(performance.now() - t).toBeLessThan(1000);
    expect(p.boards[19_999].name).toBe('Planche 20000');
  });
});

describe('ouverture : matériaux (I3, M1, M4) et valeurs extrêmes (M5)', () => {
  it('seuls les matériaux référencés par les planches sont gardés, avec avertissement', () => {
    const p = parseProjectJson(doc({ boards: [{ materialId: 'a' }], materials: [mat('a'), mat('b'), mat('c')] }));
    expect(p.materials.map((m) => m.id)).toEqual(['a']);
    expect(p.warnings.join('\n')).toMatch(/2 matériau\(x\) non utilisé/);
  });
  it(`plus de ${ZIP_LIMITS.maxMaterials} matériaux référencés → refus`, () => {
    const n = ZIP_LIMITS.maxMaterials + 1;
    const materials = Array.from({ length: n }, (_, i) => mat(`m${i}`));
    const boards = materials.map((m) => ({ materialId: m.id }));
    expect(() => parseProjectJson(doc({ boards, materials }))).toThrow(/Trop de matériaux/);
    expect(parseProjectJson(doc({ boards: boards.slice(1), materials: materials.slice(1) })).materials).toHaveLength(ZIP_LIMITS.maxMaterials);
  });
  it('identifiant de matériau réservé Windows (CON, nul, com1) → matériau ignoré, planche en bois par défaut', () => {
    for (const id of ['CON', 'nul', 'com1', 'LPT9']) expect(isSafeId(id)).toBe(false);
    expect(isSafeId('console')).toBe(true);
    const p = parseProjectJson(doc({ boards: [{ materialId: 'CON' }], materials: [mat('CON')] }));
    expect(p.materials).toEqual([]);
    expect(p.boards[0].materialId).toBeNull();
  });
  it('carte au nom non conforme retirée AVEC avertissement', () => {
    const p = parseProjectJson(doc({ boards: [{ materialId: 'a' }], materials: [mat('a', { maps: { color: 'ok.jpg', normal: 'a:b.jpg' } })] }));
    expect(p.materials[0].maps).toEqual({ color: 'ok.jpg' });
    expect(p.warnings.join('\n')).toMatch(/1 carte\(s\) de matériau au nom de fichier invalide/);
  });
  it('« format » absent → refusé', () => {
    expect(() => parseProjectJson('{"version":1,"boards":[]}')).toThrow(ProjectFileError);
  });
  it('dimension < 0,1 mm → valeur par défaut ; caméra confondue avec la cible ou trop lointaine → ignorée', () => {
    const def = createBoard().size;
    const p = parseProjectJson(doc({ boards: [{ size: [1e-300, 18, 0.05] }, { size: [0.1, 18, 300] }] }));
    expect(p.boards[0].size).toEqual([def[0], 18, def[2]]);
    expect(p.boards[1].size).toEqual([0.1, 18, 300]);
    const cam = (position: number[], target: number[]) => parseProjectJson(doc({ view: { view: 'orbit', camera: { position, target } } })).view?.camera;
    expect(cam([1, 1, 1], [1, 1, 1])).toBeUndefined();
    expect(cam([5e6, 0, 0], [-5e6, 0, 0])).toBeUndefined();
    expect(cam([1000, 1000, 1000], [0, 0, 0])).toBeTruthy();
  });
});

describe('archive : CRC, limites (M2), images (I4), cartes non portables (M4)', () => {
  const wood = mat('m_wood', { maps: { color: 'c.png' } });
  const json = (boards = [createBoard({ id: 'b1', materialId: 'm_wood' })]) => buildProjectJson({ name: 'T', boards }, [wood]).json;

  it('crc32Update : valeur de référence et calcul incrémental', () => {
    const data = new TextEncoder().encode('123456789');
    expect(crc32Update(0, data)).toBe(0xcbf43926);
    expect(crc32Update(crc32Update(0, data.subarray(0, 4)), data.subarray(4))).toBe(0xcbf43926);
  });
  it('readLimited : limite ≤ 0 → « trop volumineux », jamais de taille négative dans le message', async () => {
    const z = await JSZip.loadAsync(await new JSZip().file('a', 'abc').generateAsync({ type: 'uint8array' }));
    await expect(readLimited(z.file('a')!, -3 * 1024 * 1024, 'a')).rejects.toThrow(/contenu décompressé trop volumineux/);
  });
  it('total dépassé entre deux cartes → message clair sans valeur négative', async () => {
    const two = mat('m_wood', { maps: { color: 'c.png', normal: 'n.png' } });
    const j = buildProjectJson({ name: 'T', boards: [createBoard({ materialId: 'm_wood' })] }, [two]).json;
    const z = new JSZip();
    z.file('project.json', serializeProjectJson(j));
    z.file('materials/m_wood/c.png', new Uint8Array(600));
    z.file('materials/m_wood/n.png', new Uint8Array(600));
    const bytes = await z.generateAsync({ type: 'uint8array' });
    const err = await unpackProjectZip(bytes, { limits: { maxTotalBytes: serializeProjectJson(j).length + 600 } }).catch((e: Error) => e);
    expect(String(err)).toMatch(/trop volumineux/);
    expect(String(err)).not.toMatch(/-\d/);
  });
  it('image annonçant des dimensions énormes → matériau ignoré, planche en bois par défaut', async () => {
    const z = new JSZip();
    z.file('project.json', serializeProjectJson(json()));
    z.file('materials/m_wood/c.png', pngHeader(60000, 60000));
    const unpacked = await unpackProjectZip(await z.generateAsync({ type: 'uint8array' }));
    rejectOversizedImages(unpacked);
    expect(unpacked.project.materials).toEqual([]);
    expect(unpacked.files.size).toBe(0);
    expect(unpacked.project.boards[0].materialId).toBeNull();
    expect(unpacked.project.warnings.join('\n')).toMatch(/60000 × 60000 px/);
  });
  it('image raisonnable conservée', async () => {
    const z = new JSZip();
    z.file('project.json', serializeProjectJson(json()));
    z.file('materials/m_wood/c.png', pngHeader(4096, 4096));
    const unpacked = await unpackProjectZip(await z.generateAsync({ type: 'uint8array' }));
    rejectOversizedImages(unpacked);
    expect(unpacked.project.materials.map((m) => m.id)).toEqual(['m_wood']);
  });
  it('checkImageDimensions : côté, surface, format inconnu', () => {
    expect(checkImageDimensions(pngHeader(MAX_IMAGE_SIDE, 100), 'a')).toBeNull();
    expect(checkImageDimensions(pngHeader(MAX_IMAGE_SIDE + 1, 100), 'a')).toMatch(/refusée/);
    expect(checkImageDimensions(pngHeader(16384, 16384), 'a')).toBeNull(); // 16384² = 2^28 : limite incluse
    expect(checkImageDimensions(new Uint8Array([1, 2, 3]), 'x.jpg')).toMatch(/dimensions illisibles/);
  });
  it('enregistrement : carte au nom non portable signalée et retirée du project.json', async () => {
    const odd = mat('m_wood', { maps: { color: 'c.png', normal: 'a:b.png' } });
    const j = buildProjectJson({ name: 'T', boards: [createBoard({ materialId: 'm_wood' })] }, [odd]).json;
    const { bytes, warnings } = await packProjectZip(j, async () => pngHeader(8, 8));
    expect(warnings.join('\n')).toMatch(/a:b\.png.*non portable/);
    expect(j.materials[0].maps.normal).toBe('a:b.png'); // entrée non modifiée
    const back = await unpackProjectZip(bytes);
    expect(back.project.materials[0].maps).toEqual({ color: 'c.png' });
  });
});

describe('liste de découpe : regroupement par identifiant', () => {
  const names: Record<string, string> = { a: 'Chêne', b: 'Chêne', c: 'Noyer' };
  const nm = (id: string | null) => (id ? names[id] : undefined);
  it('deux matériaux homonymes ne sont pas fusionnés : « Chêne » et « Chêne (2) »', () => {
    const list = buildCutList([createBoard({ name: 'P1', materialId: 'a' }), createBoard({ name: 'P2', materialId: 'b' })], nm);
    expect(list.rows.map((r) => r.material).sort()).toEqual(['Chêne', 'Chêne (2)']);
    expect(list.totals).toHaveLength(2);
  });
  it('chant au matériau introuvable → matériau des faces (« Identique aux faces »)', () => {
    const list = buildCutList([createBoard({ materialId: 'c', edgeMaterialId: 'disparu' })], nm);
    expect(list.rows[0].edges).toBe(SAME_AS_FACES_LABEL);
    expect(cutListToCsv(list)).not.toMatch(/Bois par défaut/);
  });
  it('CSV : « - » suivi d\'une lettre ou d\'une espace non préfixé, sauf caractères de formule', () => {
    expect(csvCell('-Tablette')).toBe('-Tablette');
    expect(csvCell('- côté')).toBe('- côté');
    expect(csvCell('-2')).toBe("'-2");
    expect(csvCell('-(1)')).toBe("'-(1)");
    expect(csvCell("-cmd|' /C calc'!A0")).toBe("'-cmd|' /C calc'!A0");
    expect(csvCell('-A1+1')).toBe("'-A1+1");
    expect(csvCell('=1')).toBe("'=1");
  });
});

describe('GLB : groupes fusionnés par matériau', () => {
  it('6 groupes (4 faces A, 2 faces B) → 2 groupes ; même matériau partout → aucun groupe', () => {
    const g = new THREE.BoxGeometry(1, 1, 1); // 6 groupes, materialIndex 0..5
    const A = new THREE.MeshStandardMaterial();
    const B = new THREE.MeshStandardMaterial();
    const two = mergeGroupsByMaterial(g, [A, B, A, A, B, A]);
    expect(two.geometry.groups).toHaveLength(2);
    expect(two.material).toEqual([A, B]);
    expect(two.geometry.getIndex()!.count).toBe(g.getIndex()!.count);
    expect(two.geometry.groups.map((x) => x.count)).toEqual([24, 12]);
    const one = mergeGroupsByMaterial(g, [A, A, A, A, A, A]);
    expect(one.geometry.groups).toHaveLength(0);
    expect(one.material).toBe(A);
  });
});
