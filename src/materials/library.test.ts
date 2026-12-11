// Tests de l'étape 2 (agent testeur) : MaterialLibrary (entrées/sorties) avec une plateforme en mémoire.
// En environnement Node, la vignette (canvas) échoue proprement : `thumb` absent, avertissement console.
// Convention : `it.fails` + « BUG: » = bug constaté et documenté.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import type { DirEntry, PickedFile, Platform } from '../platform';
import { MaterialLibrary } from './library';

// node:fs chargé dynamiquement : le tsconfig du projet n'inclut pas @types/node.
const { readFileSync } = (await import(/* @vite-ignore */ `node:${'fs'}`)) as { readFileSync(p: URL): Uint8Array };
const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);
const zipBytes = () => new Uint8Array(readFileSync(new URL('Wood900_1K-JPG.zip', FIXTURES)));
const jpgBytes = () => new Uint8Array(readFileSync(new URL('noyer-teinte.jpg', FIXTURES)));

class MemPlatform implements Platform {
  readonly kind = 'browser' as const;
  files = new Map<string, Uint8Array>();
  failWrite: ((path: string) => boolean) | null = null;
  async readFile(path: string) {
    const v = this.files.get(path);
    if (!v) throw new Error(`Fichier introuvable : ${path}`);
    return v.slice();
  }
  async writeFile(path: string, data: Uint8Array) {
    if (this.failWrite?.(path)) throw new Error(`Écriture impossible : ${path}`);
    this.files.set(path, data.slice());
  }
  async listDir(path: string): Promise<DirEntry[]> {
    const prefix = `${path}/`;
    const out = new Map<string, boolean>();
    for (const k of this.files.keys()) {
      if (!k.startsWith(prefix)) continue;
      const rest = k.slice(prefix.length);
      const i = rest.indexOf('/');
      if (i < 0) out.set(rest, false); else out.set(rest.slice(0, i), true);
    }
    return [...out].map(([name, is_dir]) => ({ name, is_dir }));
  }
  async makeDir() {}
  async removePath(path: string) {
    for (const k of [...this.files.keys()]) if (k === path || k.startsWith(`${path}/`)) this.files.delete(k);
  }
  async appDataDir() { return '/appdata'; }
  async httpGet(): Promise<Uint8Array> { throw new Error('hors ligne'); }
  async downloadToFile(_url: string, dest: string, onProgress?: (r: number, t: number | null) => void) {
    const b = zipBytes();
    onProgress?.(0, b.length);
    this.files.set(dest, b);
    onProgress?.(b.length, b.length);
    return b.length;
  }
  async cancelDownload(_url: string) {}
  setDirty() {}
  onCloseRequested() {}
  async confirmClose() {}
  async pickFiles(): Promise<PickedFile[]> { return []; }
  async pickDirectory(): Promise<PickedFile[]> { return []; }
  async saveFile() { return null; }
  join(...parts: string[]) {
    return parts.filter((p) => p !== '').map((p, i) => (i === 0 ? p.replace(/\/+$/, '') : p.replace(/^\/+|\/+$/g, ''))).join('/');
  }
}

let pf: MemPlatform;
let lib: MaterialLibrary;
beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  pf = new MemPlatform();
  lib = new MaterialLibrary(pf);
});
afterEach(() => vi.restoreAllMocks());

const libJson = () => JSON.parse(new TextDecoder().decode(pf.files.get('/appdata/library.json')!));
const dirFiles = (id: string) => [...pf.files.keys()].filter((k) => k.startsWith(`/appdata/materials/${id}/`)).map((k) => k.split('/').pop()).sort();

describe('MaterialLibrary — import ZIP', () => {
  it('ZIP ambientCG : cartes copiées (sans Displacement ni NormalDX), library.json écrit', async () => {
    const m = await lib.importZip('Wood900_1K-JPG.zip', zipBytes());
    expect(m).toMatchObject({ name: 'Wood900', assetId: 'Wood900', source: 'ambientcg', scaleMm: 1000, grainRotation: 0, normalDX: false });
    expect(Object.keys(m.maps).sort()).toEqual(['ao', 'color', 'normal', 'roughness']);
    expect(dirFiles(m.id)).toEqual([
      'Wood900_1K-JPG_AmbientOcclusion.jpg', 'Wood900_1K-JPG_Color.jpg', 'Wood900_1K-JPG_NormalGL.jpg', 'Wood900_1K-JPG_Roughness.jpg',
    ]);
    expect(libJson().materials[0].id).toBe(m.id);
  });

  it('octets qui ne sont pas un ZIP : message clair, rien écrit', async () => {
    await expect(lib.importZip('faux.zip', new Uint8Array([1, 2, 3]))).rejects.toThrow(/n'est pas une archive ZIP valide/);
    expect(pf.files.size).toBe(0);
  });

  it('ZIP sans carte Color : erreur qui liste les fichiers, dossier nettoyé', async () => {
    const z = new JSZip();
    z.file('W_NormalGL.jpg', jpgBytes());
    z.file('lisez-moi.txt', 'x');
    const bytes = await z.generateAsync({ type: 'uint8array' });
    await expect(lib.importZip('W.zip', bytes)).rejects.toThrow(/Aucune carte de couleur.*W_NormalGL\.jpg/);
    await new Promise((r) => setTimeout(r, 0));
    expect([...pf.files.keys()].filter((k) => k.includes('/materials/'))).toEqual([]);
    expect(lib.materials).toEqual([]);
  });

  it('ZIP malveillant (chemins « ../ ») : écrit seulement dans le dossier du matériau', async () => {
    const z = new JSZip();
    z.file('../../../evil_Color.jpg', jpgBytes());
    z.file('..\\..\\evil_Roughness.jpg', jpgBytes());
    const m = await lib.importZip('evil.zip', await z.generateAsync({ type: 'uint8array' }));
    for (const k of pf.files.keys()) expect(k === '/appdata/library.json' || k.startsWith(`/appdata/materials/${m.id}/`)).toBe(true);
    expect(m.maps.color).toBe('evil_Color.jpg');
    expect(m.maps.roughness).toBe('evil_Roughness.jpg');
  });

  it('ZIP en ligne : source « online », nom et assetId fournis, fichier temporaire supprimé', async () => {
    const progress: number[] = [];
    const m = await lib.importOnline({ assetId: 'Wood099', name: 'Wood 099' },
      { attribute: '2K-JPG', url: 'https://ambientcg.com/get?file=Wood099_2K-JPG.zip', size: 10, fileName: '../Wood099_2K-JPG.zip' },
      (r) => progress.push(r));
    expect(m).toMatchObject({ source: 'online', assetId: 'Wood099', name: 'Wood 099' });
    expect(progress.length).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 0));
    expect([...pf.files.keys()].some((k) => k.startsWith('/appdata/tmp/'))).toBe(false);
  });
});

describe('MaterialLibrary — image simple et dossier', () => {
  it('image simple : matériau teinte, couleur seule', async () => {
    const m = await lib.importImage('noyer-teinte.jpg', jpgBytes());
    expect(m).toMatchObject({ name: 'noyer-teinte', source: 'image', maps: { color: 'noyer-teinte.jpg' } });
  });

  it('importPicked : dossier ambientCG (images séparées) → un matériau nommé d\'après les cartes', async () => {
    const z = await JSZip.loadAsync(zipBytes());
    const files: PickedFile[] = [];
    for (const name of Object.keys(z.files)) files.push({ name, data: await z.file(name)!.async('uint8array') });
    const [m, ...rest] = await lib.importPicked(files);
    expect(rest).toEqual([]);
    expect(m.name).toBe('Wood900');
    expect(m.maps.normal).toBe('Wood900_1K-JPG_NormalGL.jpg');
  });

  it('importPicked : aucun fichier pris en charge → erreur', async () => {
    await expect(lib.importPicked([{ name: 'a.txt', data: new Uint8Array() }])).rejects.toThrow(/Aucun fichier pris en charge/);
  });

  // Corrigé : la vignette est stockée sous le nom réservé « __thumb.png » (ex-BUG : une image simple
  // nommée « thumb.png » était écrasée par sa propre vignette). Simulation : faux makeThumbnail.
  it('image simple « thumb.png » : la texture n\'est pas écrasée par la vignette', async () => {
    vi.resetModules();
    vi.doMock('./thumbnail', () => ({
      makeThumbnail: async () => ({ png: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]), tint: '#123456' }),
      bytesToBlob: () => new Blob(),
    }));
    const { MaterialLibrary: ML } = await import('./library');
    const l = new ML(pf);
    const original = jpgBytes();
    const m = await l.importImage('thumb.png', original);
    const stored = pf.files.get(`/appdata/materials/${m.id}/${m.maps.color}`)!;
    vi.doUnmock('./thumbnail');
    expect(stored.length).toBe(original.length);
  });
});

describe('MaterialLibrary — library.json, mise à jour, suppression', () => {
  it('library.json absent : bibliothèque vide', async () => {
    await lib.load();
    expect(lib.materials).toEqual([]);
  });

  it('library.json corrompu : chargé vide sans exception', async () => {
    pf.files.set('/appdata/library.json', new TextEncoder().encode('{"materials":[{"id":"m_a"'));
    await lib.load();
    expect(lib.materials).toEqual([]);
  });

  // Corrigé : library.json illisible → copie « library.json.corrompu-<date> » et avertissement
  // (ex-BUG : bibliothèque vide sans message, puis écrasée au prochain enregistrement).
  it('library.json corrompu : conservé (copie de secours) avant d\'être réécrit', async () => {
    const corrupt = '{"version":1,"materials":[{"id":"m_a","name":"Chêne","maps":{"color":"c.jpg"}}'; // tronqué
    pf.files.set('/appdata/library.json', new TextEncoder().encode(corrupt));
    pf.files.set('/appdata/materials/m_a/c.jpg', jpgBytes());
    await lib.importImage('noyer.jpg', jpgBytes());
    const copies = [...pf.files.entries()].filter(([, v]) => new TextDecoder().decode(v) === corrupt);
    expect(copies.length).toBeGreaterThan(0);
    expect(copies.some(([k]) => /\/library\.json\.corrompu-\d{4}-\d\d-\d\d_/.test(k))).toBe(true);
    expect(lib.warning).toMatch(/illisible.*corrompu/);
  });

  it('update : nom vide ignoré, échelle bornée, sens d\'image 0/90, enregistré', async () => {
    const m = await lib.importImage('a.jpg', jpgBytes());
    const changes = vi.fn();
    lib.onChange(changes);
    await lib.update(m.id, { name: '   ' });
    expect(lib.get(m.id)!.name).toBe('a');
    await lib.update(m.id, { name: '  Chêne  ', scaleMm: -5, grainRotation: 90 });
    expect(lib.get(m.id)).toMatchObject({ name: 'Chêne', scaleMm: 1000, grainRotation: 90 });
    await lib.update(m.id, { scaleMm: 1e9 });
    expect(lib.get(m.id)!.scaleMm).toBe(100000);
    expect(libJson().materials[0]).toMatchObject({ name: 'Chêne', scaleMm: 100000, grainRotation: 90 });
    expect(changes).toHaveBeenCalled();
    await expect(lib.update('inconnu', { name: 'x' })).resolves.toBeUndefined();
  });

  // Correction (revue étape 2, n° 4) : la suppression est annulable. Les fichiers restent jusqu'au
  // prochain démarrage, où les dossiers absents de library.json sont purgés.
  it('remove : retiré, library.json réécrit, fichiers purgés au démarrage suivant ; id inconnu sans effet', async () => {
    const a = await lib.importZip('Wood900_1K-JPG.zip', zipBytes());
    const b = await lib.importImage('b.jpg', jpgBytes());
    await lib.remove(a.id);
    expect(lib.materials.map((m) => m.id)).toEqual([b.id]);
    expect(libJson().materials.map((m: { id: string }) => m.id)).toEqual([b.id]);
    expect(lib.isRemoved(a.id)).toBe(true);
    await expect(lib.remove('inconnu')).resolves.toBeUndefined();
    const again = new MaterialLibrary(pf);
    await again.load();
    expect(dirFiles(a.id)).toEqual([]);
    expect(dirFiles(b.id).length).toBeGreaterThan(0);
  });

  it('remove puis restore : matériau remis à sa place et enregistré', async () => {
    const a = await lib.importImage('a.jpg', jpgBytes());
    const b = await lib.importImage('b.jpg', jpgBytes());
    await lib.remove(a.id);
    const back = await lib.restore([a.id, 'inconnu']);
    expect(back.map((m) => m.id)).toEqual([a.id]);
    expect(lib.materials.map((m) => m.id)).toEqual([a.id, b.id]);
    expect(libJson().materials.map((m: { id: string }) => m.id)).toEqual([a.id, b.id]);
    expect(dirFiles(a.id).length).toBeGreaterThan(0);
    expect(lib.isRemoved(a.id)).toBe(false);
  });

  it('démarrage : tmp/ vidé et dossiers orphelins supprimés seulement si library.json est lisible', async () => {
    const a = await lib.importImage('a.jpg', jpgBytes());
    pf.files.set('/appdata/tmp/dl_x-Wood.zip', new Uint8Array([1]));
    pf.files.set('/appdata/materials/m_orphelin/c.jpg', new Uint8Array([1]));
    await new MaterialLibrary(pf).load();
    expect(pf.files.has('/appdata/tmp/dl_x-Wood.zip')).toBe(false);
    expect(pf.files.has('/appdata/materials/m_orphelin/c.jpg')).toBe(false);
    expect(dirFiles(a.id).length).toBeGreaterThan(0);
    // library.json corrompu : rien n'est purgé.
    pf.files.set('/appdata/tmp/dl_y.zip', new Uint8Array([1]));
    pf.files.set('/appdata/materials/m_orphelin2/c.jpg', new Uint8Array([1]));
    pf.files.set('/appdata/library.json', new TextEncoder().encode('{"materials":['));
    const l2 = new MaterialLibrary(pf);
    await l2.load();
    expect(l2.warning).toMatch(/illisible/);
    expect(pf.files.has('/appdata/tmp/dl_y.zip')).toBe(true);
    expect(pf.files.has('/appdata/materials/m_orphelin2/c.jpg')).toBe(true);
  });

  it('rechargement : une nouvelle instance relit la même bibliothèque', async () => {
    const a = await lib.importImage('a.jpg', jpgBytes());
    await lib.update(a.id, { name: 'Renommé', scaleMm: 750 });
    const again = new MaterialLibrary(pf);
    await again.load();
    expect(again.materials).toEqual(lib.materials);
  });

  it('échec d\'écriture de library.json pendant l\'import : matériau non ajouté, dossier nettoyé, erreur propagée', async () => {
    pf.failWrite = (p) => p.endsWith('library.json');
    await expect(lib.importImage('a.jpg', jpgBytes())).rejects.toThrow(/Écriture impossible/);
    expect(lib.materials).toEqual([]);
    await new Promise((r) => setTimeout(r, 0));
    expect([...pf.files.keys()].filter((k) => k.includes('/materials/'))).toEqual([]);
  });

  it('imports concurrents : tous présents dans library.json à la fin', async () => {
    await Promise.all([lib.importImage('a.jpg', jpgBytes()), lib.importImage('b.jpg', jpgBytes()), lib.importZip('Wood900_1K-JPG.zip', zipBytes())]);
    expect(lib.materials).toHaveLength(3);
    expect(libJson().materials).toHaveLength(3);
  });
});

describe('MaterialLibrary — téléchargements (corrections revue étape 2, n° 3 et 5)', () => {
  const dl = { attribute: '1K-JPG', url: 'https://ambientcg.com/get?file=Wood099_1K-JPG.zip', size: 1000, fileName: 'Wood099_1K-JPG.zip' };
  const asset = { assetId: 'Wood099', name: 'Wood 099' };

  function slowDownloads() {
    const aborts = new Map<string, () => void>();
    const dests: string[] = [];
    pf.downloadToFile = (_url: string, dest: string) => new Promise<number>((_resolve, reject) => {
      dests.push(dest);
      aborts.set(_url, () => reject(new Error('Téléchargement annulé')));
    });
    pf.cancelDownload = async (url: string) => { aborts.get(url)?.(); };
    return { dests };
  }

  it('un seul téléchargement à la fois par asset ; annulation propre', async () => {
    const { dests } = slowDownloads();
    const changes = vi.fn();
    lib.onDownloads(changes);
    const first = lib.importOnline(asset, dl);
    await new Promise((r) => setTimeout(r, 0));
    expect(lib.downloads.get('Wood099')?.phase).toBe('download');
    await expect(lib.importOnline(asset, dl)).rejects.toThrow(/déjà en cours/);
    await lib.cancelDownload('Wood099');
    await expect(first).rejects.toThrow(/annulé/);
    expect(lib.downloads.size).toBe(0);
    expect(lib.materials).toHaveLength(0);
    expect(changes).toHaveBeenCalled();
    expect(dests[0]).toMatch(/^\/appdata\/tmp\/dl_[^/]+-Wood099_1K-JPG\.zip$/);
  });

  it('destinations uniques pour deux téléchargements successifs du même fichier', async () => {
    const seen: string[] = [];
    const orig = pf.downloadToFile.bind(pf);
    pf.downloadToFile = async (u, dest, p) => { seen.push(dest); return orig(u, dest, p); };
    await lib.importOnline(asset, dl);
    await lib.importOnline({ assetId: 'Wood100', name: 'Wood 100' }, dl);
    expect(new Set(seen).size).toBe(2);
  });

  it('archive annoncée trop volumineuse : refusée avant téléchargement', async () => {
    const spy = vi.spyOn(pf, 'downloadToFile');
    await expect(lib.importOnline(asset, { ...dl, size: 2 * 1024 ** 3 })).rejects.toThrow(/trop volumineuse/);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('MaterialLibrary — robustesse des imports', () => {
  it('ZIP : seules les images sont décompressées (un .exr n\'est jamais lu)', async () => {
    const z = new JSZip();
    z.file('W_Color.jpg', jpgBytes());
    z.file('W_Roughness.exr', new Uint8Array(1024));
    const src = await z.generateAsync({ type: 'uint8array' });
    const m = await lib.importZip('W.zip', src);
    expect(Object.values(m.maps)).toEqual(['W_Color.jpg']);
  });

  it('ZIP : taille décompressée annoncée trop grande → refus avant décompression', async () => {
    const z = new JSZip();
    z.file('W_Color.jpg', jpgBytes());
    const src = await z.generateAsync({ type: 'uint8array' });
    // Taille décompressée du répertoire central falsifiée (300 Mio) pour W_Color.jpg.
    const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
    for (let i = 0; i < src.length - 4; i++) {
      if (dv.getUint32(i, true) === 0x02014b50) dv.setUint32(i + 24, 300 * 1024 * 1024, true);
      if (dv.getUint32(i, true) === 0x04034b50) dv.setUint32(i + 22, 300 * 1024 * 1024, true);
    }
    await expect(lib.importZip('W.zip', src)).rejects.toThrow(/trop volumineux/);
    expect([...pf.files.keys()].filter((k) => k.includes('/materials/'))).toEqual([]);
  });

  it('enregistrements en file : jamais deux écritures de library.json simultanées', async () => {
    let inFlight = 0;
    let max = 0;
    const write = pf.writeFile.bind(pf);
    pf.writeFile = async (p, d) => {
      if (!p.endsWith('library.json')) return write(p, d);
      inFlight++;
      max = Math.max(max, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      await write(p, d);
      inFlight--;
    };
    const a = await lib.importImage('a.jpg', jpgBytes());
    await Promise.all([lib.update(a.id, { name: 'A1' }), lib.update(a.id, { scaleMm: 500 }), lib.importImage('b.jpg', jpgBytes())]);
    expect(max).toBe(1);
    expect(libJson().materials).toHaveLength(2);
    expect(libJson().materials[0]).toMatchObject({ name: 'A1', scaleMm: 500 });
  });

  it('échec d\'enregistrement d\'un import : seul ce matériau est retiré (pas pop())', async () => {
    const a = await lib.importImage('a.jpg', jpgBytes());
    let fail = true;
    const write = pf.writeFile.bind(pf);
    pf.writeFile = async (p, d) => {
      if (p.endsWith('library.json') && fail) { fail = false; throw new Error('disque plein'); }
      return write(p, d);
    };
    const [rb, rc] = await Promise.allSettled([lib.importImage('b.jpg', jpgBytes()), lib.importImage('c.jpg', jpgBytes())]);
    expect(rb.status).toBe('rejected');
    expect(rc.status).toBe('fulfilled');
    const c = (rc as PromiseFulfilledResult<{ id: string }>).value;
    expect(lib.materials.map((m) => m.id)).toEqual([a.id, c.id]);
    expect(libJson().materials.map((m: { id: string }) => m.id)).toEqual([a.id, c.id]);
  });
});
