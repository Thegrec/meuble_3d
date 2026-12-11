// Tests complémentaires de l'étape 3 (agent TESTEUR) : archive .meuble3d face aux archives piégées.
// Convention : `it.fails` + « BUG: » = bug constaté et documenté (la suite reste verte).
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { createBoard, type LibraryMaterial } from './model';
import { buildProjectJson, ProjectFileError, serializeProjectJson } from './projectFile';
import { packProjectZip, unpackProjectZip } from './projectZip';

const enc = (s: string) => new TextEncoder().encode(s);
const wood: LibraryMaterial = {
  id: 'm_wood', name: 'Wood900', maps: { color: 'c.jpg', normal: 'n.jpg' }, normalDX: true,
  scaleMm: 800, grainRotation: 90, source: 'ambientcg', assetId: 'Wood900', thumb: '__thumb.png', tint: '#a07040',
};
const tint: LibraryMaterial = { id: 'm_tint', name: 'Noyer ; "teinté"', maps: { color: 'noyer.jpg' }, normalDX: false, scaleMm: 1000, grainRotation: 0, source: 'image', thumb: '__thumb.png' };
const projectJson = (boards = [createBoard({ id: 'b1', name: 'Dessus', materialId: 'm_wood', edgeMaterialId: 'm_tint' })]) =>
  serializeProjectJson(buildProjectJson({ name: 'Test', boards }, [wood, tint]).json);

async function zipOf(entries: [string, string | Uint8Array][], compression: 'STORE' | 'DEFLATE' = 'DEFLATE'): Promise<Uint8Array> {
  const z = new JSZip();
  for (const [k, v] of entries) z.file(k, v, { compression });
  return z.generateAsync({ type: 'uint8array', compression });
}

/** Modifie un champ 32 bits (en-tête local + répertoire central) de l'entrée `name`. */
function patchEntry(bytes: Uint8Array, name: string, field: 'crc' | 'usize', value: number): Uint8Array {
  const out = bytes.slice();
  const dv = new DataView(out.buffer);
  const nameBytes = enc(name);
  const matches = (at: number) => nameBytes.every((b, i) => out[at + i] === b);
  for (let i = 0; i + 46 < out.length; i++) {
    const sig = dv.getUint32(i, true);
    if (sig === 0x04034b50 && dv.getUint16(i + 26, true) === nameBytes.length && matches(i + 30)) {
      dv.setUint32(i + (field === 'crc' ? 14 : 22), value >>> 0, true);
    } else if (sig === 0x02014b50 && dv.getUint16(i + 28, true) === nameBytes.length && matches(i + 46)) {
      dv.setUint32(i + (field === 'crc' ? 16 : 24), value >>> 0, true);
    }
  }
  return out;
}

describe('chemins dangereux (zip-slip)', () => {
  const evil: [string, string][] = [
    ['../evasion.txt', 'x'],
    ['../../../../etc/passwd', 'x'],
    ['materials/m_wood/../../c.jpg', 'EVIL1'],
    ['/abs/c.jpg', 'x'],
    ['/materials/m_wood/c.jpg', 'EVIL2'],
    ['C:\\Windows\\system32\\x.dll', 'x'],
    ['C:/x.jpg', 'x'],
    ['c:materials/m_wood/c.jpg', 'EVIL3'],
    ['\\\\server\\share\\x.jpg', 'x'],
    ['//server/share/x.jpg', 'x'],
    ['materials\\m_wood\\n.jpg', 'EVIL4'],
    ['materials//m_wood/n.jpg', 'EVIL5'],
    ['materials/./m_wood/n.jpg', 'EVIL6'],
    ['materials/m_wood/sub/n.jpg', 'EVIL7'],
    ['materials/m wood/n.jpg', 'EVIL8'],
    ['materials/m_wood/CON.jpg', 'x'],
    ['materials/m_wood/n.jpg.', 'x'],
  ];
  it('toutes les entrées dangereuses sont ignorées et comptées ; seuls les fichiers légitimes sont extraits', async () => {
    const bytes = await zipOf([
      ['project.json', projectJson()],
      ['materials/m_wood/c.jpg', 'COLOR'],
      ['materials/m_tint/noyer.jpg', 'NOYER'],
      ['materials/m_tint/__thumb.png', 'THUMB'],
      ...evil,
    ]);
    const { project, files } = await unpackProjectZip(bytes);
    const w = project.warnings.join('\n');
    // Les noms « matériau » mal formés (sous-dossier, espace, CON, point final) sont aussi « dangereux ».
    // « materials//m_wood/n.jpg » et « materials/./m_wood/n.jpg » ont le même nom nettoyé par JSZip :
    // une seule des deux subsiste dans zip.files (d'où evil.length - 1).
    expect(w).toMatch(new RegExp(`${evil.length - 1} entrée\\(s\\) de l'archive au chemin dangereux`));
    const wf = files.get('m_wood')!;
    expect([...wf.keys()]).toEqual(['c.jpg']);
    expect(new TextDecoder().decode(wf.get('c.jpg'))).toBe('COLOR');
    // n.jpg n'existe que sous des chemins piégés : carte retirée, avertissement.
    expect(project.materials.find((m) => m.id === 'm_wood')!.maps).toEqual({ color: 'c.jpg' });
    expect(project.materials.find((m) => m.id === 'm_wood')!.thumb).toBeUndefined();
    expect(w).toMatch(/Wood900.*absent\(s\).*n\.jpg/);
    for (const m of files.values()) for (const d of m.values()) expect(new TextDecoder().decode(d)).not.toMatch(/EVIL/);
  });
  it('« ../project.json » ou « /project.json » seuls : project.json absent (jamais lu)', async () => {
    for (const p of ['../project.json', '/project.json', 'C:\\project.json', 'sub/project.json', 'project.json/']) {
      const bytes = await zipOf([[p, projectJson()]]);
      await expect(unpackProjectZip(bytes), p).rejects.toThrow(/project.json absent/);
    }
  });
  it('entrée piégée qui, « nettoyée » par JSZip, porte le même nom qu\'une entrée légitime : jamais lue', async () => {
    // JSZip ramène « materials/m_tint/../m_wood/c.jpg » à « materials/m_wood/c.jpg » et garde la dernière.
    const bytes = await zipOf([
      ['project.json', projectJson()],
      ['materials/m_wood/c.jpg', 'COLOR'],
      ['materials/m_tint/../m_wood/c.jpg', 'EVIL'],
    ]);
    const { files } = await unpackProjectZip(bytes);
    const d = files.get('m_wood')!.get('c.jpg');
    if (d) expect(new TextDecoder().decode(d)).toBe('COLOR');
  });
  it('« ./project.json » placé après le vrai : il le masque (nom nettoyé identique) → refus, jamais lu', async () => {
    // Comportement sûr (l'entrée piégée n'est jamais lue) ; l'archive est seulement refusée.
    const bytes = await zipOf([['project.json', projectJson()], ['./project.json', '{"format":"meuble3d","version":1,"name":"EVIL","boards":[]}']]);
    await expect(unpackProjectZip(bytes)).rejects.toThrow(/project.json absent/);
  });
  it('fichiers présents sous materials/<id>/ mais non déclarés par le matériau : non extraits', async () => {
    const bytes = await zipOf([
      ['project.json', projectJson()],
      ['materials/m_wood/c.jpg', 'COLOR'],
      ['materials/m_wood/script.js', 'alert(1)'],
      ['materials/inconnu/c.jpg', 'X'],
    ]);
    const { files } = await unpackProjectZip(bytes);
    expect([...files.get('m_wood')!.keys()]).toEqual(['c.jpg']);
    expect(files.has('inconnu')).toBe(false);
  });
});

describe('limites (archives piégées)', () => {
  it('nombre d\'entrées : limite atteinte acceptée, dépassée refusée ; dossiers non comptés', async () => {
    const base: [string, string][] = [['project.json', projectJson([])]];
    const four: [string, string][] = [...base, ['a', '1'], ['b', '2'], ['dir/c', '3'], ['dir/d', '4']];
    await expect(unpackProjectZip(await zipOf(four), { limits: { maxEntries: 5 } })).resolves.toBeTruthy();
    await expect(unpackProjectZip(await zipOf([...four, ['e', '5']]), { limits: { maxEntries: 5 } })).rejects.toThrow(/trop d'entrées \(6, maximum 5\)/);
  });
  it('bombe : taille annoncée honnête au-delà du total → refus AVANT décompression des cartes', async () => {
    const bytes = await zipOf([['project.json', projectJson()], ['materials/m_wood/c.jpg', new Uint8Array(3_000_000)]]);
    await expect(unpackProjectZip(bytes, { limits: { maxTotalBytes: 1_000_000 } })).rejects.toThrow(/contenu décompressé trop volumineux/);
  });
  it('bombe : taille annoncée mensongère (petite) → refusée quand même', async () => {
    const good = await zipOf([['project.json', projectJson()], ['materials/m_wood/c.jpg', new Uint8Array(3_000_000)]]);
    const lying = patchEntry(good, 'materials/m_wood/c.jpg', 'usize', 10);
    await expect(unpackProjectZip(lying, { limits: { maxTotalBytes: 1_000_000, maxFileBytes: 1_000_000 } })).rejects.toThrow(ProjectFileError);
  });
  it('bombe répartie sur plusieurs cartes : le total réel est plafonné', async () => {
    const bytes = await zipOf([
      ['project.json', projectJson()],
      ['materials/m_wood/c.jpg', new Uint8Array(600_000)],
      ['materials/m_wood/n.jpg', new Uint8Array(600_000)],
    ]);
    await expect(unpackProjectZip(bytes, { limits: { maxTotalBytes: 1_000_000, maxFileBytes: 700_000 } })).rejects.toThrow(/trop volumineux/);
  });
  it('project.json trop gros → refus', async () => {
    const bytes = await zipOf([['project.json', projectJson() + ' '.repeat(5000)]]);
    await expect(unpackProjectZip(bytes, { limits: { maxJsonBytes: 1000 } })).rejects.toThrow(/project.json.*trop volumineux/);
  });
  // CORRIGÉ (ex-BUG: gravité moyenne) `JSZip.loadAsync(bytes, { checkCRC32: true })` (projectZip.ts:101)
  // décompresse TOUTES les entrées de l'archive pour vérifier leur CRC, en parallèle, AVANT les
  // contrôles du nombre d'entrées, des chemins et des tailles. Les entrées ignorées (README, chemins
  // « ../ ») et les bombes de décompression sont donc entièrement décompressées : la promesse du
  // cahier (« arrêt dès le dépassement ») n'est pas tenue. Mesuré sous Node : une entrée de 400 Mo de
  // zéros (archive de 400 Ko) = 2 s de calcul ; 100 000 petites entrées = 10 s et +318 Mo avant le
  // refus « trop d'entrées ». Une archive de 100 Mo peut représenter ~100 Go à décompresser
  // (minutes de calcul, « Ouverture… » bloquée, `busy` empêche toute autre opération de fichier).
  // Preuves déterministes ci-dessous : un CRC faux dans une entrée ignorée fait échouer l'ouverture,
  // et masque le message « trop d'entrées ». Correctif : checkCRC32: false (readLimited lit déjà en
  // flux ; vérifier le CRC des seules entrées lues, par ex. avec un Crc32 sur les morceaux).
  it('une entrée IGNORÉE (README) au CRC faux ne doit pas être décompressée ni bloquer l\'ouverture', async () => {
    const good = await zipOf([['project.json', projectJson([])], ['README.txt', 'bonjour'.repeat(100)]], 'STORE');
    const bad = patchEntry(good, 'README.txt', 'crc', 0xdeadbeef);
    await expect(unpackProjectZip(bad)).resolves.toBeTruthy();
  });
  it('trop d\'entrées : refus « trop d\'entrées » sans décompresser le contenu (CRC faux non lu)', async () => {
    const entries: [string, string][] = [['project.json', projectJson([])]];
    for (let i = 0; i < 20; i++) entries.push([`f${i}`, 'x'.repeat(50)]);
    const bad = patchEntry(await zipOf(entries, 'STORE'), 'f7', 'crc', 1);
    await expect(unpackProjectZip(bad, { limits: { maxEntries: 10 } })).rejects.toThrow(/trop d'entrées/);
  });
  it('CRC faux dans une carte LUE → refusé (intégrité)', async () => {
    const good = await zipOf([['project.json', projectJson()], ['materials/m_wood/c.jpg', 'COLOR'.repeat(20)]], 'STORE');
    const bad = patchEntry(good, 'materials/m_wood/c.jpg', 'crc', 0x1234);
    await expect(unpackProjectZip(bad)).rejects.toThrow(ProjectFileError);
  });
});

describe('project.json absent ou invalide, archive illisible', () => {
  it('archive vide, octets aléatoires, ZIP tronqué → « ZIP illisible »', async () => {
    const empty = await new JSZip().generateAsync({ type: 'uint8array' });
    await expect(unpackProjectZip(empty)).rejects.toThrow(/project.json absent/);
    await expect(unpackProjectZip(new Uint8Array(0))).rejects.toThrow(/ZIP illisible/);
    await expect(unpackProjectZip(Uint8Array.from({ length: 4096 }, (_, i) => (i * 7919) % 256))).rejects.toThrow(/ZIP illisible/);
    const full = await zipOf([['project.json', projectJson()]]);
    for (const cut of [10, 30, full.length - 30, full.length - 1]) {
      await expect(unpackProjectZip(full.slice(0, cut)), String(cut)).rejects.toThrow(ProjectFileError);
    }
  });
  it('project.json vide, non JSON, tableau, autre format, version future → ProjectFileError', async () => {
    for (const [txt, re] of [
      ['', /illisible/], ['pas du json', /illisible/], ['[]', /objet attendu/],
      ['{"format":"autre","version":1}', /pas un projet/], ['{"format":"meuble3d","version":2,"boards":[]}', /version plus récente/],
    ] as [string, RegExp][]) {
      await expect(unpackProjectZip(await zipOf([['project.json', txt]])), txt).rejects.toThrow(re);
    }
  });
  it('project.json en UTF-8 avec BOM et nom accentué → lu', async () => {
    const txt = `\uFEFF${JSON.stringify({ format: 'meuble3d', version: 1, name: 'Buffet été', boards: [] })}`;
    const { project } = await unpackProjectZip(await zipOf([['project.json', txt]]));
    expect(project.name).toBe('Buffet été');
  });
});

describe('aller-retour pack / unpack', () => {
  const store: Record<string, Uint8Array> = {
    'm_wood/c.jpg': Uint8Array.from({ length: 5000 }, (_, i) => (i * 31) & 255),
    'm_wood/n.jpg': Uint8Array.from({ length: 3000 }, (_, i) => (i * 17) & 255),
    'm_wood/__thumb.png': enc('THUMB-W'),
    'm_tint/noyer.jpg': enc('NOYER'),
    'm_tint/__thumb.png': enc('THUMB-T'),
  };
  const read = async (id: string, f: string) => { const d = store[`${id}/${f}`]; if (!d) throw new Error('absent'); return d; };
  const boards = [
    createBoard({ id: 'b1', name: 'Côté « gauche »', size: [18, 720, 555.5], position: [-1.25, 360, 0], rotation: [0, Math.PI / 2, 0], materialId: 'm_wood', edgeMaterialId: 'm_tint', grain: 90, texScaleMm: 1234.5, texOffset: [-12.5, 7] }),
    createBoard({ id: 'b2', name: 'Étagère 😀', materialId: 'm_tint' }),
    createBoard({ id: 'b3', name: 'Défaut' }),
  ];
  const view = { view: 'orbit' as const, camera: { position: [1, 2, 3] as [number, number, number], target: [0, 0.5, 0] as [number, number, number] } };

  it('contenu identique après pack → unpack → pack (JSON, cartes octet pour octet)', async () => {
    const { json, missing } = buildProjectJson({ name: 'Buffet ; "salon"', boards }, [wood, tint, { ...tint, id: 'inutilise' }], view);
    expect(missing).toEqual([]);
    const a = await packProjectZip(json, read);
    expect(a.warnings).toEqual([]);
    const u = await unpackProjectZip(a.bytes);
    expect(u.project.warnings).toEqual([]);
    expect(u.project.name).toBe('Buffet ; "salon"');
    expect(u.project.boards).toEqual(boards);
    expect(u.project.materials).toEqual([wood, tint]);
    expect(u.project.view).toEqual(view);
    for (const [k, v] of Object.entries(store)) {
      const [id, f] = k.split('/');
      expect([...u.files.get(id)!.get(f)!], k).toEqual([...v]);
    }
    // Second passage : project.json identique au caractère près.
    const json2 = buildProjectJson({ name: u.project.name, boards: u.project.boards }, u.project.materials, u.project.view).json;
    const b = await packProjectZip(json2, async (id, f) => u.files.get(id)!.get(f)!);
    const pj = async (bytes: Uint8Array) => (await JSZip.loadAsync(bytes)).file('project.json')!.async('string');
    expect(await pj(b.bytes)).toBe(await pj(a.bytes));
    const listing = async (bytes: Uint8Array) => Object.keys((await JSZip.loadAsync(bytes)).files).filter((k) => !k.endsWith('/')).sort();
    expect(await listing(b.bytes)).toEqual(await listing(a.bytes));
  });
  it('cartes stockées sans recompression (STORE), project.json compressé', async () => {
    const { json } = buildProjectJson({ name: 'T', boards }, [wood, tint]);
    const { bytes } = await packProjectZip(json, read);
    const z = await JSZip.loadAsync(bytes);
    const method = (name: string) => (z.files[name] as unknown as { _data: { compression: { magic: string } } })._data.compression.magic;
    expect(method('materials/m_wood/c.jpg')).toBe('\x00\x00');
    expect(method('project.json')).toBe('\x08\x00');
  });
});
