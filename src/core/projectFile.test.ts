import { describe, expect, it } from 'vitest';
import { createBoard, type LibraryMaterial } from './model';
import {
  buildProjectJson, classifyZipEntry, isSafeFileName, materialFiles, nameFromFileName, parseProjectJson,
  planMaterialMerge, PROJECT_VERSION, ProjectFileError, projectFileName, projectFingerprint, referencedMaterialIds,
  remapBoards, serializeProjectJson,
} from './projectFile';

const mat = (id: string, extra: Partial<LibraryMaterial> = {}): LibraryMaterial => ({
  id, name: id, maps: { color: `${id}_Color.jpg` }, normalDX: false, scaleMm: 1000, grainRotation: 0, source: 'ambientcg', thumb: 'thumb.png', ...extra,
});

let n = 0;
const ids = () => `gen_${++n}`;

describe('noms de fichiers et chemins ZIP', () => {
  it('accepte les noms simples', () => {
    for (const f of ['Wood049_Color.jpg', 'thumb.png', 'été 2.png', 'a']) expect(isSafeFileName(f)).toBe(true);
  });
  it('refuse séparateurs, .., noms réservés Windows et caractères interdits', () => {
    for (const f of ['', '.', '..', 'a/b.jpg', 'a\\b.jpg', 'C:x', 'CON', 'nul.txt', 'a.', 'a ', ' a', 'a\u0000b', 'x?.png', 'x'.repeat(161)]) {
      expect(isSafeFileName(f), f).toBe(false);
    }
  });
  it('classe les entrées', () => {
    expect(classifyZipEntry('project.json')).toEqual({ kind: 'project' });
    expect(classifyZipEntry('materials/m_1/thumb.png')).toEqual({ kind: 'material', id: 'm_1', file: 'thumb.png' });
    expect(classifyZipEntry('README.txt')).toEqual({ kind: 'other' });
  });
  it('refuse les chemins dangereux', () => {
    for (const p of ['../x', 'materials/../project.json', '/etc/passwd', 'C:/x', 'C:x', 'materials\\m\\a.png', 'materials/m/../../a',
      'materials//a.png', 'materials/m/sub/a.png', 'materials/m', 'materials/b@d/a.png', 'materials/m/..', './project.json', '']) {
      expect(classifyZipEntry(p).kind, p).toBe('unsafe');
    }
  });
  it('fichiers d\'un matériau sans doublon', () => {
    expect(materialFiles(mat('m', { maps: { color: 'a.jpg', ao: 'a.jpg', normal: 'n.jpg' }, thumb: 'thumb.png' }))).toEqual(['a.jpg', 'n.jpg', 'thumb.png']);
  });
  it('nom de fichier projet', () => {
    expect(projectFileName('Mon meuble')).toBe('Mon meuble.meuble3d');
    expect(projectFileName('a/b:c?')).toBe('a_b_c_.meuble3d');
    expect(projectFileName('  ')).toBe('Sans titre.meuble3d');
    expect(projectFileName('CON')).toBe('Sans titre.meuble3d');
    expect(projectFileName('x', 'csv')).toBe('x.csv');
    expect(nameFromFileName('/home/a/Buffet salon.meuble3d')).toBe('Buffet salon');
    expect(nameFromFileName('C:\\a\\B.MEUBLE3D')).toBe('B');
  });
});

describe('sérialisation', () => {
  it('ne copie que les matériaux référencés (faces et chants), signale les absents', () => {
    const boards = [
      createBoard({ name: 'A', materialId: 'm1', edgeMaterialId: 'm2' }),
      createBoard({ name: 'B', materialId: 'm1' }),
      createBoard({ name: 'C', materialId: 'ghost' }),
    ];
    expect(referencedMaterialIds(boards)).toEqual(['m1', 'm2', 'ghost']);
    const { json, missing } = buildProjectJson({ name: 'P', boards }, [mat('m1'), mat('m2'), mat('m3')], { view: 'face' });
    expect(json.format).toBe('meuble3d');
    expect(json.version).toBe(PROJECT_VERSION);
    expect(json.createdWith).toMatch(/^Meuble3D/);
    expect(json.materials.map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(missing).toEqual(['ghost']);
    expect(json.view).toEqual({ view: 'face' });
  });
  it('aller-retour sans perte', () => {
    const boards = [createBoard({ id: 'b1', name: 'Côté « gauche »', size: [18, 720, 560], position: [1, 2, 3], rotation: [0, 90, 0], materialId: 'm1', grain: 90, texScaleMm: 500, texOffset: [12.5, -3] })];
    const { json } = buildProjectJson({ name: 'Buffet', boards }, [mat('m1', { assetId: 'Wood049', tint: '#aa8844' })], { view: 'orbit', camera: { position: [1, 2, 3], target: [4, 5, 6] } });
    const p = parseProjectJson(serializeProjectJson(json));
    expect(p.warnings).toEqual([]);
    expect(p.name).toBe('Buffet');
    expect(p.boards).toEqual(boards);
    expect(p.materials).toEqual(json.materials);
    expect(p.view).toEqual(json.view);
  });
});

describe('lecture robuste', () => {
  it('JSON invalide ou autre format → erreur', () => {
    expect(() => parseProjectJson('{oops')).toThrow(ProjectFileError);
    expect(() => parseProjectJson('[]')).toThrow(/objet/);
    expect(() => parseProjectJson('{"format":"autre","version":1}')).toThrow(/pas un projet Meuble3D/);
    expect(() => parseProjectJson('{"name":"x"}')).toThrow(/format/);
  });
  it('version inconnue → message clair', () => {
    expect(() => parseProjectJson('{"format":"meuble3d","version":2,"boards":[]}')).toThrow(/version plus récente/);
    expect(() => parseProjectJson('{"format":"meuble3d","version":"x","boards":[]}')).toThrow(/Version de fichier inconnue/);
    expect(() => parseProjectJson('{"format":"meuble3d","version":0,"boards":[]}')).toThrow(/inconnue/);
  });
  it('version absente → v1 supposée avec avertissement ; BOM toléré', () => {
    const p = parseProjectJson('\uFEFF{"format":"meuble3d","boards":[]}');
    expect(p.warnings.join()).toMatch(/version 1 supposée/);
    expect(p.name).toBe('Sans titre');
  });
  it('champs manquants → valeurs par défaut', () => {
    const p = parseProjectJson(JSON.stringify({ format: 'meuble3d', version: 1, boards: [{}, { size: [-1, 'a', 50], position: [NaN, 1], grain: 45, texScaleMm: -5, texOffset: 'x' }, 42] }), { newId: ids });
    expect(p.boards).toHaveLength(2);
    const [a, b] = p.boards;
    expect(a.name).toBe('Planche 1');
    expect(b.name).toBe('Planche 2');
    expect(a.id).not.toBe(b.id);
    expect(a.size).toEqual([600, 18, 300]);
    expect(b.size).toEqual([600, 18, 50]);
    expect(b.position).toEqual([0, 9, 0]);
    expect(b.grain).toBe(0);
    expect(b.texScaleMm).toBeNull();
    expect(b.texOffset).toEqual([0, 0]);
    expect(b.materialId).toBeNull();
    expect(p.warnings.join()).toMatch(/1 planche\(s\) illisible/);
  });
  it('ids de planches en double → nouvel id', () => {
    const p = parseProjectJson(JSON.stringify({ format: 'meuble3d', version: 1, boards: [{ id: 'x' }, { id: 'x' }] }), { newId: ids });
    expect(new Set(p.boards.map((b) => b.id)).size).toBe(2);
    expect(p.boards[0].id).toBe('x');
  });
  it('matériaux manquants → bois par défaut + avertissement', () => {
    const p = parseProjectJson(JSON.stringify({
      format: 'meuble3d', version: 1,
      boards: [{ materialId: 'm1', edgeMaterialId: 'absent' }, { materialId: 'absent' }],
      materials: [mat('m1'), { id: '../evil', name: 'x', maps: {} }, mat('m1')],
    }));
    expect(p.boards[0].materialId).toBe('m1');
    expect(p.boards[0].edgeMaterialId).toBeNull();
    expect(p.boards[1].materialId).toBeNull();
    expect(p.materials.map((m) => m.id)).toEqual(['m1']);
    const w = p.warnings.join('\n');
    expect(w).toMatch(/« absent » introuvable.*2 face/);
    expect(w).toMatch(/2 matériau\(x\) invalide/);
  });
  it('noms de cartes dangereux retirés du matériau', () => {
    const p = parseProjectJson(JSON.stringify({
      format: 'meuble3d', version: 1, boards: [{ materialId: 'm1' }],
      materials: [mat('m1', { maps: { color: 'CON.jpg', normal: 'ok.jpg', roughness: '../x.jpg' }, thumb: 'a/b.png' })],
    }));
    expect(p.materials[0].maps).toEqual({ normal: 'ok.jpg' });
    expect(p.materials[0].thumb).toBeUndefined();
  });
  it('vue invalide ignorée', () => {
    const p = parseProjectJson(JSON.stringify({ format: 'meuble3d', version: 1, boards: [], view: { view: 'nadir' } }));
    expect(p.view).toBeUndefined();
  });
});

describe('fusion des matériaux avec la bibliothèque', () => {
  it('même id + même contenu → réutilisé', () => {
    const plan = planMaterialMerge([mat('m1')], [mat('m1', { tint: '#123456', source: 'online' })], ids);
    expect(plan.reuse.get('m1')).toBe('m1');
    expect(plan.imports).toEqual([]);
    expect(plan.remap.size).toBe(0);
  });
  it('même assetId + même contenu → réutilise le matériau existant (remapping)', () => {
    const maps = { color: 'Wood049_2K-JPG_Color.jpg' };
    const plan = planMaterialMerge([mat('m1', { assetId: 'Wood049', name: 'Wood049', maps })], [mat('mX', { assetId: 'Wood049', name: 'Wood049', maps })], ids);
    expect(plan.reuse.get('m1')).toBe('mX');
    expect(plan.remap.get('m1')).toBe('mX');
    expect(plan.imports).toEqual([]);
  });
  it('conflit d\'id avec contenu différent → nouvel id', () => {
    const plan = planMaterialMerge([mat('m1', { scaleMm: 600 })], [mat('m1')], () => 'm_new');
    expect(plan.imports).toHaveLength(1);
    expect(plan.imports[0].material.id).toBe('m_new');
    expect(plan.imports[0].sourceId).toBe('m1');
    expect(plan.remap.get('m1')).toBe('m_new');
  });
  it('absent → importé avec son id', () => {
    const plan = planMaterialMerge([mat('m2')], [mat('m1')], ids);
    expect(plan.imports.map((i) => i.material.id)).toEqual(['m2']);
    expect(plan.remap.size).toBe(0);
  });
  it('remapBoards remplace faces et chants sans muter', () => {
    const boards = [createBoard({ materialId: 'a', edgeMaterialId: 'b' }), createBoard({ materialId: null, edgeMaterialId: 'a' })];
    const out = remapBoards(boards, new Map([['a', 'z']]));
    expect(out.map((b) => [b.materialId, b.edgeMaterialId])).toEqual([['z', 'b'], [null, 'z']]);
    expect(boards[0].materialId).toBe('a');
  });
  it('empreinte de projet', () => {
    const b = [createBoard({ id: 'x' })];
    expect(projectFingerprint({ name: 'a', boards: b })).toBe(projectFingerprint({ name: 'a', boards: JSON.parse(JSON.stringify(b)) }));
    expect(projectFingerprint({ name: 'a', boards: b })).not.toBe(projectFingerprint({ name: 'b', boards: b }));
    // Matériaux de la bibliothèque : seuls ceux utilisés par le projet comptent.
    const lib = [{ id: 'm_u', name: 'Chêne', maps: {}, normalDX: false, scaleMm: 1000, grainRotation: 0 as const, source: 'image' as const }];
    const used = [{ ...b[0], materialId: 'm_u' }];
    const f1 = projectFingerprint({ name: 'a', boards: used }, lib);
    expect(projectFingerprint({ name: 'a', boards: used }, [{ ...lib[0], name: 'Chêne clair' }])).not.toBe(f1);
    expect(projectFingerprint({ name: 'a', boards: b }, [{ ...lib[0], name: 'Chêne clair' }])).toBe(projectFingerprint({ name: 'a', boards: b }, lib));
  });
});
