// Tests complémentaires de l'étape 3 (agent TESTEUR) : lecture robuste de project.json, fusion des
// matériaux, noms de projet.
// Convention : `it.fails` + « BUG: » = bug constaté et documenté (la suite reste verte).
import { describe, expect, it } from 'vitest';
import { createBoard, type Board, type LibraryMaterial } from './model';
import {
  buildProjectJson, nameFromFileName, parseProjectJson, planMaterialMerge, PROJECT_VERSION, ProjectFileError,
  projectFileName, remapBoards, serializeProjectJson, ZIP_LIMITS,
} from './projectFile';

const mat = (id: string, extra: Partial<LibraryMaterial> = {}): LibraryMaterial => ({
  id, name: id, maps: { color: `${id}_Color.jpg` }, normalDX: false, scaleMm: 1000, grainRotation: 0, source: 'ambientcg', ...extra,
});
const doc = (o: Record<string, unknown>) => JSON.stringify({ format: 'meuble3d', version: 1, ...o });
let n = 0;
const gen = () => `gen_${++n}`;
const parse = (o: Record<string, unknown>, opts: Parameters<typeof parseProjectJson>[1] = {}) => parseProjectJson(doc(o), { newId: gen, ...opts });

describe('versions du format', () => {
  it('versions futures refusées avec « version plus récente »', () => {
    for (const v of [2, 3, 99, 2 ** 31]) {
      expect(() => parse({ version: v }), String(v)).toThrow(ProjectFileError);
      expect(() => parse({ version: v }), String(v)).toThrow(/version plus récente/);
    }
  });
  it('versions invalides (0, négative, décimale, texte, null, booléen, objet) → erreur claire', () => {
    for (const v of [0, -1, 1.5, '1', null, true, {}, [1]]) {
      expect(() => parse({ version: v }), JSON.stringify(v)).toThrow(/Version de fichier inconnue/);
    }
  });
  it('version 1 (y compris « 1.0 » dans le JSON) acceptée sans avertissement', () => {
    const p = parseProjectJson('{"format":"meuble3d","version":1.0,"boards":[]}');
    expect(p.warnings).toEqual([]);
    expect(PROJECT_VERSION).toBe(1);
  });
  it('version absente → v1 supposée, un seul avertissement', () => {
    const p = parseProjectJson('{"format":"meuble3d","boards":[]}');
    expect(p.warnings).toHaveLength(1);
    expect(p.warnings[0]).toMatch(/version 1 supposée/);
  });
  it('autre format (casse, nombre, objet) → « n\'est pas un projet Meuble3D »', () => {
    for (const f of ['Meuble3D', 'MEUBLE3D', 'meuble3d ', 1, null, {}]) {
      expect(() => parseProjectJson(JSON.stringify({ format: f, version: 1, boards: [] })), JSON.stringify(f)).toThrow(/pas un projet Meuble3D/);
    }
  });
  it('racine non objet (tableau, nombre, chaîne, null) ou texte vide → erreur', () => {
    for (const t of ['[]', '1', '"meuble3d"', 'null', '', '   ', '{', 'NaN', '{"format":"meuble3d",}']) {
      expect(() => parseProjectJson(t), t).toThrow(ProjectFileError);
    }
  });
  // CORRIGÉ (ex-BUG: écart au cahier, gravité très faible) docs/ARCHITECTURE.md déclare « format » obligatoire
  // (sinon « n'est pas un projet Meuble3D »), mais un JSON sans « format » contenant un tableau
  // « boards » est accepté comme projet (src/core/projectFile.ts:254-259). C'est une tolérance
  // volontaire possible : à trancher dans le cahier ou dans le code.
  it('« format » absent → refusé comme l\'exige le cahier', () => {
    expect(() => parseProjectJson('{"version":1,"boards":[]}')).toThrow(/pas un projet Meuble3D/);
  });
  it('« format » absent et pas de « boards » → refusé', () => {
    expect(() => parseProjectJson('{"version":1,"name":"x"}')).toThrow(/champ « format » absent/);
  });
});

describe('champs de types faux', () => {
  it('boards / materials qui ne sont pas des listes → ignorés avec avertissement', () => {
    for (const bad of ['x', 3, {}, true]) {
      const p = parse({ boards: bad, materials: bad });
      expect(p.boards).toEqual([]);
      expect(p.materials).toEqual([]);
      expect(p.warnings.join('\n')).toMatch(/Liste de planches invalide/);
      expect(p.warnings.join('\n')).toMatch(/Liste de matériaux invalide/);
    }
  });
  it('planches qui ne sont pas des objets → ignorées et comptées', () => {
    const p = parse({ boards: [null, 1, 'x', [], true, { name: 'OK' }] });
    expect(p.boards.map((b) => b.name)).toEqual(['OK']);
    expect(p.warnings.join('\n')).toMatch(/5 planche\(s\) illisible\(s\)/);
  });
  it('champs de planche mal typés → valeurs par défaut, composante par composante', () => {
    const def = createBoard();
    const [b] = parse({
      boards: [{
        id: 42, name: 7, size: [600, '18', 300], position: 'x', rotation: [0, 0], materialId: 12, edgeMaterialId: '   ',
        grain: '90', texScaleMm: '500', texOffset: 'a',
      }],
    }).boards;
    expect(b.id).toMatch(/^gen_/);
    expect(b.name).toBe('Planche 1');
    expect(b.size).toEqual([600, 18, 300]);
    expect(b.position).toEqual(def.position);
    expect(b.rotation).toEqual(def.rotation);
    expect(b.materialId).toBeNull();
    expect(b.edgeMaterialId).toBeNull();
    expect(b.grain).toBe(0);
    expect(b.texScaleMm).toBeNull();
    expect(b.texOffset).toEqual([0, 0]);
  });
  it('grain : seule la valeur 90 donne 90 (45, -90, 180, "90" → 0)', () => {
    const p = parse({ boards: [45, -90, 180, '90', 90].map((g) => ({ grain: g })) });
    expect(p.boards.map((b) => b.grain)).toEqual([0, 0, 0, 0, 90]);
  });
  it('échelle de texture bornée [1 ; 100 000], ≤ 0 → null ; décalage borné ±1 000 000', () => {
    const p = parseProjectJson('{"format":"meuble3d","version":1,"boards":['
      + '{"texScaleMm":0.2},{"texScaleMm":1e9},{"texScaleMm":0},{"texScaleMm":-5},{"texScaleMm":1e999},'
      + '{"texOffset":[1e999,-1e999]},{"texOffset":[5e8,-5e8]},{"texOffset":[1,2,3]}]}');
    expect(p.boards.map((b) => b.texScaleMm)).toEqual([1, 100000, null, null, null, null, null, null]);
    expect(p.boards.slice(5).map((b) => b.texOffset)).toEqual([[0, 0], [1e6, -1e6], [0, 0]]);
  });
  it('position et rotation : infini → défaut, valeurs énormes bornées à ±1e7', () => {
    const p = parseProjectJson('{"format":"meuble3d","version":1,"boards":[{"position":[1e999,5e12,-5e12],"rotation":[-1e999,0.5,1e300]}]}');
    expect(p.boards[0].position).toEqual([0, 1e7, -1e7]);
    expect(p.boards[0].rotation).toEqual([0, 0.5, 1e7]);
  });
  it('nom de projet non textuel → nom de repli', () => {
    expect(parse({ name: 12 }, { fallbackName: 'Fichier' }).name).toBe('Fichier');
    expect(parse({ name: null }).name).toBe('Sans titre');
    expect(parse({ name: ['a'] }).name).toBe('Sans titre');
  });
  it('vue : caméra mal formée ignorée, vue conservée ; createdWith tronqué', () => {
    const p = parse({ view: { view: 'dessus', camera: { position: 'x', target: [0, 0, 0] } }, createdWith: 'x'.repeat(500) });
    expect(p.view).toEqual({ view: 'dessus' });
    expect(p.createdWith).toHaveLength(100);
    expect(parse({ view: 'orbit' }).view).toBeUndefined();
    expect(parse({ createdWith: 5 }).createdWith).toBeUndefined();
  });
});

describe('identifiants de planches', () => {
  it('ids dupliqués (même après trim), vides ou trop longs → nouveaux ids uniques ; premier conservé', () => {
    const p = parse({ boards: [{ id: 'a' }, { id: 'a' }, { id: ' a ' }, { id: '' }, { id: '   ' }, { id: 'x'.repeat(129) }, { id: 'x'.repeat(128) }, { id: 'a' }] });
    const ids = p.boards.map((b) => b.id);
    expect(ids[0]).toBe('a');
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[6]).toBe('x'.repeat(128));
    for (const i of [1, 2, 3, 4, 5, 7]) expect(ids[i]).toMatch(/^gen_/);
  });
  it('id généré qui entrerait en collision avec un id lu plus loin : la planche suivante est renommée', () => {
    // Le générateur renvoie « b2 », id d'une planche lue après : celle-ci doit recevoir un autre id.
    const seq = ['b2', 'z9'];
    const p = parseProjectJson(doc({ boards: [{ id: 'b1' }, { id: 'b1' }, { id: 'b2' }] }), { newId: () => seq.shift()! });
    const ids = p.boards.map((b) => b.id);
    expect(new Set(ids).size).toBe(3);
  });
  it('20 000 planches (nommées) acceptées, 20 001 refusées', () => {
    const ok = Array.from({ length: ZIP_LIMITS.maxBoards }, (_, i) => ({ id: `b${i}`, name: `P${i}` }));
    expect(parse({ boards: ok }).boards).toHaveLength(ZIP_LIMITS.maxBoards);
    expect(() => parse({ boards: [...ok, {}] })).toThrow(/Trop de planches/);
  });
  // CORRIGÉ (ex-BUG: gravité faible) lecture quadratique des planches sans nom : normalizeBoard appelle
  // nextBoardName(usedNames) pour chaque planche anonyme, qui reparcourt tous les noms avec une
  // regex (projectFile.ts:202 → model.ts:144). 20 000 planches anonymes (limite autorisée) =
  // ~30 s de blocage du fil principal à l'ouverture (mesuré : 32 s). Un fichier corrompu ou
  // malveillant fige l'application. Correctif : compteur incrémental des « Planche N ».
  it('4 000 planches sans nom lues aussi vite que 4 000 planches nommées', () => {
    const named = Array.from({ length: 4000 }, (_, i) => ({ name: `P${i}` }));
    const anon = Array.from({ length: 4000 }, () => ({}));
    let t = performance.now();
    parse({ boards: named });
    const tNamed = performance.now() - t;
    t = performance.now();
    parse({ boards: anon });
    const tAnon = performance.now() - t;
    expect(tAnon).toBeLessThan(tNamed * 10 + 150);
  });
});

describe('dimensions des planches', () => {
  it('nulles, négatives, infinies, null, texte → valeur par défaut de la composante', () => {
    const p = parseProjectJson('{"format":"meuble3d","version":1,"boards":['
      + '{"size":[0,0,0]},{"size":[-600,-18,-300]},{"size":[1e999,18,-1e999]},{"size":[null,"18",{}]},{"size":[700,-1,400]}]}');
    const def = createBoard().size;
    expect(p.boards[0].size).toEqual(def);
    expect(p.boards[1].size).toEqual(def);
    expect(p.boards[2].size).toEqual([def[0], 18, def[2]]);
    expect(p.boards[3].size).toEqual(def);
    expect(p.boards[4].size).toEqual([700, def[1], 400]);
  });
  it('NaN littéral (JSON invalide) → erreur bloquante, pas de planche NaN', () => {
    expect(() => parseProjectJson('{"format":"meuble3d","version":1,"boards":[{"size":[NaN,18,300]}]}')).toThrow(ProjectFileError);
  });
  it('dimensions énormes bornées à 1 000 000 mm', () => {
    expect(parse({ boards: [{ size: [5e6, 18, 1e7] }] }).boards[0].size).toEqual([1e6, 18, 1e6]);
  });
  it('mauvais nombre de composantes → dimensions par défaut', () => {
    const def = createBoard().size;
    expect(parse({ boards: [{ size: [600, 18] }, { size: [1, 2, 3, 4] }, { size: {} }] }).boards.map((b) => b.size)).toEqual([def, def, def]);
  });
  it('aucune valeur non finie ne sort de la lecture (fuzz déterministe)', () => {
    const vals = [0, -0, -1, 1e999, -1e999, null, 'x', true, [], {}, 1e-300, 5, 1e400];
    const boards: unknown[] = [];
    for (const a of vals) for (const b of vals) boards.push({ size: [a, b, 10], position: [a, b, 0], rotation: [b, a, 0], texScaleMm: a, texOffset: [a, b] });
    const text = JSON.stringify({ format: 'meuble3d', version: 1, boards }).replace(/null/g, 'null');
    const p = parseProjectJson(text);
    for (const bd of p.boards) {
      for (const v of [...bd.size, ...bd.position, ...bd.rotation, ...bd.texOffset]) expect(Number.isFinite(v)).toBe(true);
      for (const v of bd.size) expect(v).toBeGreaterThan(0);
      if (bd.texScaleMm !== null) expect(bd.texScaleMm >= 1 && bd.texScaleMm <= 100000).toBe(true);
    }
  });
});

describe('matériaux embarqués et références', () => {
  it('matériau référencé absent (faces et chants) → null + un avertissement par id avec le compte', () => {
    const p = parse({
      materials: [mat('m_ok')],
      boards: [
        { materialId: 'disparu', edgeMaterialId: 'disparu' },
        { materialId: 'm_ok', edgeMaterialId: 'autre' },
      ],
    });
    expect(p.boards.map((b) => [b.materialId, b.edgeMaterialId])).toEqual([[null, null], ['m_ok', null]]);
    const w = p.warnings.join('\n');
    expect(w).toMatch(/« disparu » introuvable.*2 face\(s\)\/chant\(s\)/);
    expect(w).toMatch(/« autre » introuvable.*1 face/);
  });
  it('matériau à id dangereux ou invalide → ignoré, planches qui le référencent → bois par défaut', () => {
    const p = parse({
      materials: [mat('../x'), mat('a/b'), mat('x'.repeat(65)), { name: 'sans id' }, null, 'm', mat('ok_1')],
      boards: [{ materialId: '../x' }, { materialId: 'a/b' }, { materialId: 'ok_1' }],
    });
    expect(p.materials.map((m) => m.id)).toEqual(['ok_1']);
    expect(p.boards.map((b) => b.materialId)).toEqual([null, null, 'ok_1']);
    expect(p.warnings.join('\n')).toMatch(/6 matériau\(x\) invalide\(s\)/);
  });
  it('ids de matériaux dupliqués → seul le premier est gardé', () => {
    const p = parse({ materials: [mat('m1', { name: 'Premier' }), mat('m1', { name: 'Second' })], boards: [{ materialId: 'm1' }] });
    expect(p.materials).toHaveLength(1);
    expect(p.materials[0].name).toBe('Premier');
    expect(p.warnings.join('\n')).toMatch(/1 matériau\(x\) invalide\(s\) ou en double/);
  });
  it('noms de cartes réservés Windows / chemins → retirés ; nom de matériau tronqué à 200', () => {
    const p = parse({ boards: [{ materialId: 'm1' }], materials: [mat('m1', { name: 'n'.repeat(500), maps: { color: 'CON.jpg', normal: '../n.jpg', roughness: 'ok.jpg', ao: 'C:x.jpg' }, thumb: 'nul.png' })] });
    expect(p.materials[0].maps).toEqual({ roughness: 'ok.jpg' });
    expect(p.materials[0].thumb).toBeUndefined();
    expect(p.materials[0].name).toHaveLength(200);
  });
  it('référence avec espaces autour de l\'id → retrouvée', () => {
    expect(parse({ materials: [mat('m1')], boards: [{ materialId: ' m1 ' }] }).boards[0].materialId).toBe('m1');
  });
});

describe('fusion : conflits d\'id et remapping faces + chants', () => {
  const lib = [
    mat('x', { name: 'Chêne', scaleMm: 500 }), // même id que le fichier, contenu différent
    mat('t', { name: 'Wood900', assetId: 'Wood900' }), // jumeau ambientCG
    mat('same', { name: 'Identique' }),
  ];
  const incoming = [
    mat('x', { name: 'Chêne', scaleMm: 1000 }),
    // Jumeau : même assetId et même contenu (cartes, échelle, fil) sous un autre id (revue I7).
    mat('w', { name: 'Wood900', assetId: 'Wood900', maps: { color: 't_Color.jpg' } }),
    mat('same', { name: 'Identique' }),
    mat('neuf', { name: 'Neuf' }),
  ];
  it('plan : conflit → nouvel id, jumeau → réutilisé, identique → réutilisé, nouveau → importé tel quel', () => {
    const plan = planMaterialMerge(incoming, lib, () => 'x_2');
    expect([...plan.reuse]).toEqual([['w', 't'], ['same', 'same']]);
    expect(plan.imports.map((i) => [i.sourceId, i.material.id])).toEqual([['x', 'x_2'], ['neuf', 'neuf']]);
    expect([...plan.remap]).toEqual([['x', 'x_2'], ['w', 't']]);
    // L'import ne modifie pas le matériau d'origine.
    expect(incoming[0].id).toBe('x');
  });
  it('remapping appliqué aux faces ET aux chants, références inchangées ailleurs', () => {
    const plan = planMaterialMerge(incoming, lib, () => 'x_2');
    const boards: Board[] = [
      createBoard({ id: 'b1', materialId: 'x', edgeMaterialId: 'w' }),
      createBoard({ id: 'b2', materialId: 'w', edgeMaterialId: 'x' }),
      createBoard({ id: 'b3', materialId: 'neuf', edgeMaterialId: null }),
      createBoard({ id: 'b4', materialId: 'same', edgeMaterialId: 'inconnu' }),
    ];
    const out = remapBoards(boards, plan.remap);
    expect(out.map((b) => [b.materialId, b.edgeMaterialId])).toEqual([['x_2', 't'], ['t', 'x_2'], ['neuf', null], ['same', 'inconnu']]);
    expect(boards[0].materialId).toBe('x');
  });
  it('id généré déjà pris (bibliothèque ou import précédent) ou invalide → on en redemande un', () => {
    const seq = ['t', 'bad id!', 'neuf', 'ok_9'];
    const plan = planMaterialMerge([mat('x', { name: 'Autre' }), mat('neuf')], lib, () => seq.shift()!);
    // « neuf » est importé après « x » : l'id « neuf » n'était pas encore pris quand x a été traité…
    const finalIds = plan.imports.map((i) => i.material.id);
    expect(new Set(finalIds).size).toBe(finalIds.length);
    for (const id of finalIds) expect(lib.some((l) => l.id === id)).toBe(false);
  });
  it('chaîne d\'ids : x → y (généré) alors que y est l\'id d\'un autre matériau du fichier → pas de mélange', () => {
    const seq = ['y', 'y_2'];
    const inc = [mat('x', { name: 'A' }), mat('y', { name: 'B' })];
    const plan = planMaterialMerge(inc, [mat('x', { name: 'A', scaleMm: 10 })], () => seq.shift()!);
    const boards = [createBoard({ materialId: 'x', edgeMaterialId: 'y' }), createBoard({ materialId: 'y', edgeMaterialId: 'x' })];
    const out = remapBoards(boards, plan.remap);
    const idOf = (src: string) => plan.imports.find((i) => i.sourceId === src)!.material.id;
    expect(idOf('x')).not.toBe(idOf('y'));
    expect(out.map((b) => [b.materialId, b.edgeMaterialId])).toEqual([[idOf('x'), idOf('y')], [idOf('y'), idOf('x')]]);
  });
  // Revue I7 : un jumeau aux réglages différents n'est plus réutilisé (le projet changerait
  // d'apparence) ; la copie du projet est importée sous un nouvel id.
  it('même id, même nom et même assetId mais réglages différents → copie du projet importée (nouvel id)', () => {
    const plan = planMaterialMerge([mat('t', { name: 'Wood900', assetId: 'Wood900', scaleMm: 333 })], lib, () => 't_2');
    expect([...plan.reuse]).toEqual([]);
    expect(plan.imports.map((i) => [i.sourceId, i.material.id, i.material.scaleMm])).toEqual([['t', 't_2', 333]]);
    expect([...plan.remap]).toEqual([['t', 't_2']]);
  });
  it('jumeau ambientCG : résolution différente (nom des cartes) ou fil différent → importé', () => {
    const res = planMaterialMerge([mat('a', { name: 'Wood900', assetId: 'Wood900', maps: { color: 'Wood900_4K_Color.jpg' } })], lib);
    expect(res.reuse.size).toBe(0);
    const fil = planMaterialMerge([mat('a', { name: 'Wood900', assetId: 'Wood900', maps: { color: 't_Color.jpg' }, grainRotation: 90 })], lib);
    expect(fil.reuse.size).toBe(0);
    const same = planMaterialMerge([mat('a', { name: 'Wood900', assetId: 'Wood900', maps: { color: 't_Color.jpg' } })], lib);
    expect([...same.reuse]).toEqual([['a', 't']]);
  });
});

describe('nom du projet', () => {
  it('vide ou blanc → nom de repli (nom du fichier) ou « Sans titre »', () => {
    expect(parse({ name: '' }, { fallbackName: 'Buffet' }).name).toBe('Buffet');
    expect(parse({ name: '   \t ' }).name).toBe('Sans titre');
    expect(nameFromFileName('C:\\Users\\a\\Mon meuble.MEUBLE3D')).toBe('Mon meuble');
    expect(nameFromFileName('/a/.meuble3d')).toBe('Sans titre');
  });
  it('très long → tronqué à 200 caractères ; caractères de contrôle → espaces', () => {
    expect(parse({ name: 'é'.repeat(10_000) }).name).toBe('é'.repeat(200));
    expect(parse({ name: 'a\nb\u0000c\u007f' }).name).toBe('a b c');
  });
  it('caractères spéciaux conservés dans le projet, neutralisés dans le nom de fichier', () => {
    const name = 'Buffet <salon> : "chêne" / noyer \\ ? * | été 😀';
    const { json } = buildProjectJson({ name, boards: [] }, []);
    expect(parseProjectJson(serializeProjectJson(json)).name).toBe(name);
    const f = projectFileName(name);
    expect(f).toBe('Buffet _salon_ _ _chêne_ _ noyer _ _ _ _ été 😀.meuble3d');
    expect(f).not.toMatch(/[<>:"/\\|?*]/);
  });
  it('nom de fichier : noms réservés Windows, points/espaces aux bords, vide, NFC, longueur', () => {
    expect(projectFileName('CON')).toBe('Sans titre.meuble3d');
    expect(projectFileName('lpt1.txt')).toBe('Sans titre.meuble3d');
    expect(projectFileName(' .. ')).toBe('Sans titre.meuble3d');
    expect(projectFileName('...Meuble...')).toBe('Meuble.meuble3d');
    expect(projectFileName('')).toBe('Sans titre.meuble3d');
    expect(projectFileName('e\u0301te\u0301')).toBe('été.meuble3d');
    expect(projectFileName('a'.repeat(500))).toBe(`${'a'.repeat(120)}.meuble3d`);
  });
  // CORRIGÉ (ex-BUG: gravité faible) la coupe à 120 unités UTF-16 (projectFile.ts:118 `slice(0, 120)`, idem
  // à 200 pour le nom lu, projectFile.ts:201/290/326, et editor.ts:464 setProjectName) peut couper un
  // emoji en deux : il reste une demi-paire de substitution isolée. Dans Tauri, le chemin passe
  // par JSON → serde_json refuse les substituts isolés (« lone leading surrogate ») : l'enregistrement
  // ou l'export échoue ; dans le navigateur, le nom de téléchargement est altéré.
  it('coupe à 120 caractères sans demi-emoji isolé', () => {
    const f = projectFileName(`${'a'.repeat(119)}😀b`);
    expect(f).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
  it('coupe du nom lu à 200 caractères sans demi-emoji isolé', () => {
    const name = parse({ name: `${'a'.repeat(199)}😀` }).name;
    expect(name).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
});
