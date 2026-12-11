// Tests complémentaires de l'étape 2 (agent testeur) : cas tordus de ambientcg.ts.
// Convention : `it.fails` + commentaire « BUG: » = comportement erroné constaté, documenté,
// la suite reste verte ; le test se mettra à échouer quand le bug sera corrigé (le passer alors en `it`).
import { describe, expect, it } from 'vitest';
import fixture from '../../tests/fixtures/ambientcg-api-sample.json';
import {
  baseName, buildSearchUrl, chooseDefaultDownload, detectMaps, formatBytes, isImageFile, mapKindOf,
  materialNameFromZip, parseApiPage, parseApiResults, safeFileName, type AssetDownload,
} from './ambientcg';

const dl = (attribute: string, extra: Partial<AssetDownload> = {}): AssetDownload => ({
  attribute, url: `https://ambientcg.com/get?file=X_${attribute}.zip`, size: 1, fileName: `X_${attribute}.zip`, ...extra,
});

describe('detectMaps — cas tordus', () => {
  it('noms avec espaces (séparateur espace accepté)', () => {
    const r = detectMaps(['Chêne clair Color.jpg', 'Chêne clair NormalGL.jpg', 'Chêne clair Roughness.jpg', 'Chêne clair.png']);
    expect(r.maps).toEqual({
      color: 'Chêne clair Color.jpg', normal: 'Chêne clair NormalGL.jpg', roughness: 'Chêne clair Roughness.jpg',
    });
    expect(r.preview).toBe('Chêne clair.png');
  });

  it('espaces dans le dossier du ZIP et séparateurs Windows', () => {
    const r = detectMaps(['Mon bois/Wood 1_Color.jpg', 'Mon bois\\Wood 1_NormalGL.jpg']);
    expect(r.maps.color).toBe('Mon bois/Wood 1_Color.jpg');
    expect(r.maps.normal).toBe('Mon bois\\Wood 1_NormalGL.jpg');
  });

  it('séparateur tiret et variantes (Normal-GL, Base Color, AO, Nrm, Diffuse)', () => {
    expect(mapKindOf('Wood-Normal-GL.jpg')).toBe('normal');
    expect(mapKindOf('Wood_Nor_DX.png')).toBe('normalDX');
    expect(mapKindOf('Wood_Base Color.jpg')).toBe('color');
    expect(mapKindOf('Wood_BaseColor.jpg')).toBe('color');
    expect(mapKindOf('Wood-AO.jpeg')).toBe('ao');
    expect(mapKindOf('Wood_Nrm.jpg')).toBe('normal');
    expect(mapKindOf('Wood_Diffuse.jpg')).toBe('color');
    expect(mapKindOf('Wood_Metallic.png')).toBe('metalness');
    expect(mapKindOf('Wood_Height.png')).toBe('displacement');
  });

  it('suffixe sans séparateur ou mot contenant le suffixe : non reconnu', () => {
    expect(mapKindOf('WoodColor.jpg')).toBeNull();
    expect(mapKindOf('Abnormal.jpg')).toBeNull();
    expect(mapKindOf('Wood_Colorful.jpg')).toBeNull();
  });

  it('« _Color » dans le nom de dossier : seul le nom de fichier compte', () => {
    const r = detectMaps([
      'Wood_Color/Wood049_2K-JPG_Roughness.jpg',
      'Wood_Color/Wood049_2K-JPG_Color.jpg',
      'Wood_Color/Wood049.png',
      'Wood_Color/',
    ]);
    expect(r.maps.color).toBe('Wood_Color/Wood049_2K-JPG_Color.jpg');
    expect(r.maps.roughness).toBe('Wood_Color/Wood049_2K-JPG_Roughness.jpg');
    expect(r.preview).toBe('Wood_Color/Wood049.png');
    expect(mapKindOf('Bois_Color/preview.png')).toBeNull();
  });

  it('dossier « _Color » sans aucune carte : pas de couleur détectée', () => {
    expect(detectMaps(['Wood_Color/photo.jpg']).maps.color).toBeUndefined();
  });

  it('double extension « .jpg.png » : reconnue comme image ; la carte est-elle détectée ?', () => {
    expect(isImageFile('Wood_Color.jpg.png')).toBe(true);
    // Le suffixe est cherché sur « Wood_Color.jpg » : non reconnu → l'image devient la vignette.
    const r = detectMaps(['Wood_Color.jpg.png']);
    expect(r.maps.color).toBeUndefined();
    expect(r.preview).toBe('Wood_Color.jpg.png');
  });

  it('double extension « .png.jpg » (après conversion) : extension finale seule prise en compte', () => {
    expect(mapKindOf('Wood_Color.png.jpg')).toBeNull();
    expect(mapKindOf('Wood_Color.zip')).toBeNull();
    expect(mapKindOf('Wood_Color.jpg.zip')).toBeNull();
  });

  it('plusieurs résolutions dans un même ZIP : un jeu cohérent (même résolution pour toutes les cartes)', () => {
    const r = detectMaps([
      'Wood049_2K-JPG/Wood049_2K-JPG_Color.jpg',
      'Wood049_2K-JPG/Wood049_2K-JPG_NormalGL.jpg',
      'Wood049_2K-JPG/Wood049_2K-JPG_Roughness.jpg',
      'Wood049_1K-JPG/Wood049_1K-JPG_Color.jpg',
      'Wood049_1K-JPG/Wood049_1K-JPG_NormalGL.jpg',
      'Wood049_1K-JPG/Wood049_1K-JPG_Roughness.jpg',
    ]);
    const res = Object.values(r.maps).map((f) => /_(\dK)-/.exec(f!)?.[1]);
    expect(new Set(res).size).toBe(1);
  });

  it('plusieurs résolutions, la plus petite manque une carte : la carte manquante vient d\'une autre résolution (mélange)', () => {
    // Comportement constaté et accepté : chaque type de carte est choisi indépendamment.
    const r = detectMaps(['W_1K-JPG_Color.jpg', 'W_2K-JPG_Color.jpg', 'W_2K-JPG_Roughness.jpg']);
    expect(r.maps.color).toBe('W_1K-JPG_Color.jpg');
    expect(r.maps.roughness).toBe('W_2K-JPG_Roughness.jpg');
  });

  it('JPG et PNG de même carte : le JPG gagne même si son nom est plus long', () => {
    const r = detectMaps(['W_2K-PNG_Color.png', 'W_2K-JPEG_Color.jpeg']);
    expect(r.maps.color).toBe('W_2K-JPEG_Color.jpeg');
  });

  it('_Opacity, _Emission, _Specular, _Mask : ni carte, ni vignette', () => {
    const r = detectMaps(['Leaf_Color.jpg', 'Leaf_Opacity.jpg', 'Leaf_Emission.png', 'Leaf_Specular.jpg', 'Leaf_IdMask.png', 'Leaf_Alpha.png']);
    expect(r.maps).toEqual({ color: 'Leaf_Color.jpg' });
    expect(r.preview).toBe('Leaf_Color.jpg');
  });

  it('cartes .exr / .tif : ignorées (seuls jpg/jpeg/png)', () => {
    const r = detectMaps(['W_8K-EXR_Color.exr', 'W_8K-EXR_NormalGL.exr', 'W_Displacement.tif', 'W_Roughness.tiff', 'W_Color.webp']);
    expect(r).toEqual({ maps: {}, normalDX: false, preview: undefined });
  });

  it('ZIP EXR + JPG mélangés : seuls les JPG retenus', () => {
    const r = detectMaps(['W_Color.exr', 'W_Color.jpg', 'W_NormalGL.exr']);
    expect(r.maps).toEqual({ color: 'W_Color.jpg' });
  });

  it('vignette : l\'image nue la plus courte, fichiers cachés et __MACOSX exclus', () => {
    const r = detectMaps(['W_Color.jpg', 'W_preview_large.png', 'W.png', '.W.png', '__MACOSX/W.png', 'a/__MACOSX/x.png']);
    expect(r.preview).toBe('W.png');
  });

  it('dossier __MACOSX en profondeur et fichiers AppleDouble ignorés même s\'ils ressemblent à des cartes', () => {
    const r = detectMaps(['x/__MACOSX/W_Color.jpg', 'x/._W_Color.jpg']);
    expect(r.maps.color).toBeUndefined();
  });

  it('seulement NormalDX et NormalGL en PNG + JPG : GL gagne toujours', () => {
    const r = detectMaps(['W_NormalDX.jpg', 'W_NormalGL.png', 'W_Color.jpg']);
    expect(r.maps.normal).toBe('W_NormalGL.png');
    expect(r.normalDX).toBe(false);
  });

  it('entrées dupliquées : sans erreur, résultat stable', () => {
    const r = detectMaps(['W_Color.jpg', 'W_Color.jpg']);
    expect(r.maps.color).toBe('W_Color.jpg');
  });

  it('chemins se terminant par « \\ » (dossier Windows) ignorés', () => {
    expect(detectMaps(['Dossier_Color.jpg\\']).maps.color).toBeUndefined();
  });

  // Corrigé à l'étape 3 (ex-BUG) : un suffixe de doublon de navigateur « (1) » empêche la détection :
  // « Wood049_2K-JPG_Color (1).jpg » n'est pas reconnu comme carte Color (src/core/ambientcg.ts:47-53).
  // Gravité faible (renommage par le navigateur lors d'un second téléchargement d'images séparées).
  it('suffixe de doublon « (1) » toléré comme pour materialNameFromZip', () => {
    expect(mapKindOf('Wood049_2K-JPG_Color (1).jpg')).toBe('color');
  });
});

describe('materialNameFromZip — cas tordus', () => {
  it('espaces autour et dans le nom', () => {
    expect(materialNameFromZip('  Wood049_2K-JPG.zip  ')).toBe('Wood049');
    expect(materialNameFromZip('Planche de chêne_2K-JPG.zip')).toBe('Planche de chêne');
    expect(materialNameFromZip('Wood049 2K JPG.zip')).toBe('Wood049');
  });
  it('variantes de format et de casse', () => {
    expect(materialNameFromZip('Wood049_2K-PNG.zip')).toBe('Wood049');
    expect(materialNameFromZip('Wood049_2K-TIFF.zip')).toBe('Wood049');
    expect(materialNameFromZip('Wood049-4k-jpeg.zip')).toBe('Wood049');
    expect(materialNameFromZip('Wood049_JPG.zip')).toBe('Wood049');
    expect(materialNameFromZip('Wood049_16K-EXR.zip')).toBe('Wood049');
  });
  it('doublons de téléchargement', () => {
    expect(materialNameFromZip('Wood049_2K-JPG(2).zip')).toBe('Wood049');
    expect(materialNameFromZip('Wood049_2K-JPG (12).zip')).toBe('Wood049');
  });
  it('un nombre qui n\'est pas une résolution est conservé', () => {
    expect(materialNameFromZip('Wood049.zip')).toBe('Wood049');
    expect(materialNameFromZip('Planches 2024.zip')).toBe('Planches 2024');
    expect(materialNameFromZip('Bois_2K-JPG_v2.zip')).toBe('Bois_2K-JPG_v2');
  });
  it('nom vide ou réduit au suffixe → « Matériau »', () => {
    expect(materialNameFromZip('')).toBe('Matériau');
    expect(materialNameFromZip('   ')).toBe('Matériau');
    expect(materialNameFromZip('_2K-JPG.zip')).toBe('Matériau');
  });
  it('dossier (sans extension) : nom intact', () => {
    expect(materialNameFromZip('Wood049_2K-JPG')).toBe('Wood049');
  });

  // Corrigé à l'étape 3 (ex-BUG) : double extension « .zip.zip » (fréquente sous Windows quand les extensions sont masquées) :
  // le nom garde « _2K-JPG.zip » (src/core/ambientcg.ts:101-107). Gravité faible (nom modifiable).
  it('double extension « .zip.zip »', () => {
    expect(materialNameFromZip('Wood049_2K-JPG.zip.zip')).toBe('Wood049');
  });

  // Corrigé à l'étape 3 (ex-BUG) : un point dans un nom sans extension (dossier, ou nom dérivé d'une carte lors de l'import de
  // dossier : library.ts appelle materialNameFromZip sur « Chêne 1.5_Color.jpg » privé de « _Color.jpg »)
  // est pris pour une extension : « Chêne 1.5 » → « Chêne 1 » (src/core/ambientcg.ts:31-33 et 102).
  // Gravité faible (nom modifiable par l'utilisateur).
  it('point dans un nom sans extension conservé', () => {
    expect(materialNameFromZip('Chêne 1.5')).toBe('Chêne 1.5');
  });
});

describe('safeFileName — sécurité des chemins', () => {
  it('traversée de chemin : seul le nom de base est gardé', () => {
    for (const p of ['../../etc/passwd', '..\\..\\Windows\\win.ini', '/abs/path/x.jpg', 'C:\\Users\\x.jpg', 'a/../../b.jpg']) {
      const s = safeFileName(p);
      expect(s).not.toMatch(/[\\/]/);
      expect(s).not.toBe('..');
      expect(s.startsWith('.')).toBe(false);
    }
    expect(safeFileName('a/../../b.jpg')).toBe('b.jpg');
    expect(safeFileName('..\\..\\Windows\\win.ini')).toBe('win.ini');
  });
  it('« . », « .. », « ... », fichiers cachés : neutralisés', () => {
    expect(safeFileName('.')).toBe('_');
    expect(safeFileName('...')).toBe('_');
    expect(safeFileName('.bashrc')).toBe('_bashrc');
    expect(safeFileName('dir/..')).toBe('_');
  });
  it('caractères interdits sous Windows < > : " / \\ | ? * remplacés', () => {
    const s = safeFileName('a<b>c:d"e|f?g*h.jpg');
    expect(s).toBe('a_b_c_d_e_f_g_h.jpg');
    expect(s).not.toMatch(/[<>:"/\\|?*]/);
  });
  it('caractères de contrôle remplacés', () => {
    expect(safeFileName('a\u0000b\u001fc\n.jpg')).toBe('a_b_c_.jpg');
  });
  it('nom vide ou séparateur seul → « fichier »', () => {
    expect(safeFileName('')).toBe('fichier');
    expect(safeFileName('   ')).toBe('fichier');
    expect(safeFileName('/')).not.toMatch(/[\\/]/);
  });
  it('normalisation Unicode NFC (é décomposé macOS)', () => {
    expect(safeFileName('Che\u0301ne.jpg')).toBe('Che\u0301ne.jpg'.normalize('NFC'));
  });
  it('longueur limitée à 120 caractères', () => {
    expect(safeFileName('a'.repeat(300) + '.jpg').length).toBeLessThanOrEqual(120);
  });

  // Corrigé à l'étape 3 (ex-BUG) : noms réservés de Windows non neutralisés (CON, PRN, AUX, NUL, COM1…, LPT1…, avec ou sans
  // extension) : l'écriture de « materials/<id>/CON.jpg » échoue sous Windows (src/core/ambientcg.ts:110-113).
  // Gravité faible : il faut une vignette « CON.jpg » dans un ZIP ou une image simple nommée « nul.png ».
  it('noms réservés Windows (CON, NUL, COM1, lpt1.txt) neutralisés', () => {
    for (const n of ['CON', 'nul.png', 'COM1.jpg', 'lpt1.txt', 'Aux.jpeg', 'PRN']) {
      expect(safeFileName(n).replace(/\..*$/, '').toUpperCase()).not.toMatch(/^(CON|PRN|AUX|NUL|COM\d|LPT\d)$/);
    }
  });

  // Corrigé à l'étape 3 (ex-BUG) : point ou espace final non retiré (« a.jpg. » ou « a.jpg  » après coupe) : Windows les supprime
  // silencieusement, deux noms différents peuvent viser le même fichier (src/core/ambientcg.ts:111).
  it('point final retiré (Windows)', () => {
    expect(safeFileName('photo.jpg.')).not.toMatch(/[. ]$/);
  });

  // Corrigé à l'étape 3 (ex-BUG) : la coupe à 120 caractères supprime l'extension (« aaaa…a.jpg » → « aaaa…a ») : le type MIME
  // de la texture (mimeOf(nom)) devient inconnu (src/core/ambientcg.ts:112). Gravité faible.
  it('extension conservée après coupe à 120 caractères', () => {
    expect(safeFileName('a'.repeat(300) + '_Color.jpg')).toMatch(/\.jpg$/);
  });
});

describe('parseApiPage / parseApiResults — robustesse', () => {
  it('liste vide', () => {
    expect(parseApiPage({ foundAssets: [], numberOfResults: 0 })).toEqual({ total: 0, results: [] });
    expect(parseApiPage({ foundAssets: [] })).toEqual({ total: 0, results: [] });
  });
  it('liste vide mais numberOfResults > 0 (offset au-delà de la fin)', () => {
    expect(parseApiPage({ foundAssets: [], numberOfResults: 105 })).toEqual({ total: 105, results: [] });
  });
  it('numberOfResults de type faux, négatif, NaN, Infinity → nombre de résultats reçus', () => {
    const one = [{ assetId: 'W1' }];
    expect(parseApiPage({ foundAssets: one, numberOfResults: '105' }).total).toBe(1);
    expect(parseApiPage({ foundAssets: one, numberOfResults: -4 }).total).toBe(1);
    expect(parseApiPage({ foundAssets: one, numberOfResults: Number.NaN }).total).toBe(1);
    expect(parseApiPage({ foundAssets: one, numberOfResults: Number.POSITIVE_INFINITY }).total).toBe(1);
    expect(parseApiPage({ foundAssets: one, numberOfResults: null }).total).toBe(1);
  });
  it('racine de type faux (tableau, nombre, booléen)', () => {
    expect(parseApiPage([])).toEqual({ total: 0, results: [] });
    expect(parseApiPage(42)).toEqual({ total: 0, results: [] });
    expect(parseApiPage(true)).toEqual({ total: 0, results: [] });
    expect(parseApiPage(undefined)).toEqual({ total: 0, results: [] });
  });
  it('assetId de type faux ou vide : entrée ignorée ; displayName vide → assetId', () => {
    const r = parseApiResults({ foundAssets: [{ assetId: 12 }, { assetId: '  ' }, { assetId: ['x'] }, { assetId: ' W2 ', displayName: '   ' }, [1, 2]] });
    expect(r).toEqual([{ assetId: 'W2', name: 'W2', thumbUrl: null, downloads: [] }]);
  });
  it('previewImage de type faux (chaîne, tableau, valeurs non https)', () => {
    expect(parseApiResults({ foundAssets: [{ assetId: 'A', previewImage: 'https://x/y.png' }] })[0].thumbUrl).toBeNull();
    expect(parseApiResults({ foundAssets: [{ assetId: 'A', previewImage: ['https://x/y.png'] }] })[0].thumbUrl).toBeNull();
    expect(parseApiResults({ foundAssets: [{ assetId: 'A', previewImage: { '256-PNG': 'javascript:alert(1)', x: 'data:image/png;base64,AA', y: 5 } }] })[0].thumbUrl).toBeNull();
  });
  it('vignette : clé préférée 256-PNG même si elle n\'est pas la première', () => {
    const r = parseApiResults({ foundAssets: [{ assetId: 'A', previewImage: { '1024-PNG': 'https://x/1024.png', '256-PNG': 'https://x/256.png' } }] });
    expect(r[0].thumbUrl).toBe('https://x/256.png');
  });
  it('downloadFolders de types faux à chaque niveau', () => {
    const bad = [
      { downloadFolders: 'x' },
      { downloadFolders: [] },
      { downloadFolders: { a: null } },
      { downloadFolders: { a: { downloadFiletypeCategories: [] } } },
      { downloadFolders: { a: { downloadFiletypeCategories: { zip: { downloads: {} } } } } },
      { downloadFolders: { a: { downloadFiletypeCategories: { zip: { downloads: [{ attribute: '1K-JPG' }] } } } } },
      { downloadFolders: { a: { downloadFiletypeCategories: { zip: { downloads: [{ fullDownloadPath: 42 }] } } } } },
    ];
    for (const extra of bad) expect(parseApiResults({ foundAssets: [{ assetId: 'A', ...extra }] })[0].downloads).toEqual([]);
  });
  it('téléchargement : filetype absent → l\'extension .zip du nom décide ; attribut déduit du nom', () => {
    const r = parseApiResults({ foundAssets: [{ assetId: 'A', downloadFolders: { d: { downloadFiletypeCategories: { c: { downloads: [
      { fullDownloadPath: 'https://ambientcg.com/get?file=A_4K-PNG.zip' },
      { fullDownloadPath: 'https://ambientcg.com/get?file=A.usdc' },
    ] } } } } }] });
    expect(r[0].downloads).toEqual([{ attribute: '4K-PNG', url: 'https://ambientcg.com/get?file=A_4K-PNG.zip', size: null, fileName: 'A_4K-PNG.zip' }]);
  });
  it('taille : 0, négative, NaN, chaîne → null', () => {
    const mk = (size: unknown) => parseApiResults({ foundAssets: [{ assetId: 'A', downloadFolders: { d: { downloadFiletypeCategories: { c: { downloads: [
      { attribute: '1K-JPG', fullDownloadPath: 'https://ambientcg.com/get?file=A_1K-JPG.zip', size },
    ] } } } } }] })[0].downloads[0].size;
    expect(mk(0)).toBeNull();
    expect(mk(-5)).toBeNull();
    expect(mk(Number.NaN)).toBeNull();
    expect(mk('123')).toBeNull();
    expect(mk(123)).toBe(123);
  });
  it('doublons d\'URL dans plusieurs dossiers : dédoublonnés', () => {
    const d = { attribute: '1K-JPG', fullDownloadPath: 'https://ambientcg.com/get?file=A_1K-JPG.zip', filetype: 'zip' };
    const r = parseApiResults({ foundAssets: [{ assetId: 'A', downloadFolders: {
      a: { downloadFiletypeCategories: { zip: { downloads: [d] } } },
      b: { downloadFiletypeCategories: { zip: { downloads: [d] } } },
    } }] });
    expect(r[0].downloads).toHaveLength(1);
  });
  it('lien http (non sécurisé) ou autre protocole refusé', () => {
    const r = parseApiResults({ foundAssets: [{ assetId: 'A', downloadFolders: { d: { downloadFiletypeCategories: { c: { downloads: [
      { attribute: '1K-JPG', fullDownloadPath: 'ftp://x/A.zip', filetype: 'zip' },
      { attribute: '2K-JPG', fullDownloadPath: 'file:///etc/passwd', filetype: 'zip' },
    ] } } } } }] });
    expect(r[0].downloads).toEqual([]);
  });
  it('fixture réelle : toutes les URL https, tous les ZIP ont un attribut', () => {
    for (const a of parseApiResults(fixture)) {
      expect(a.thumbUrl === null || a.thumbUrl.startsWith('https://')).toBe(true);
      for (const d of a.downloads) {
        expect(d.url.startsWith('https://')).toBe(true);
        expect(d.attribute).not.toBe('?');
        expect(d.fileName).toMatch(/\.zip$/i);
      }
    }
  });
  it('nom de fichier fourni par l\'API contenant un chemin : non utilisé tel quel pour écrire (safeFileName)', () => {
    const r = parseApiResults({ foundAssets: [{ assetId: 'A', downloadFolders: { d: { downloadFiletypeCategories: { c: { downloads: [
      { attribute: '1K-JPG', fullDownloadPath: 'https://ambientcg.com/get?file=A_1K-JPG.zip', fileName: '../../evil.zip', filetype: 'zip' },
    ] } } } } }] });
    expect(safeFileName(r[0].downloads[0].fileName)).toBe('evil.zip');
  });
});

describe('chooseDefaultDownload — cas tordus', () => {
  it('casse de l\'attribut ignorée', () => {
    expect(chooseDefaultDownload([dl('4k-jpg'), dl('2k-jpg')])?.attribute).toBe('2k-jpg');
  });
  it('JPEG reconnu comme JPG en repli', () => {
    expect(chooseDefaultDownload([dl('8K-PNG'), dl('4K-JPEG')])?.attribute).toBe('4K-JPEG');
  });
  it('1K-JPG préféré à 2K-PNG', () => {
    expect(chooseDefaultDownload([dl('2K-PNG'), dl('1K-JPG')])?.attribute).toBe('1K-JPG');
  });
  it('un seul élément non JPG', () => {
    expect(chooseDefaultDownload([dl('12K-EXR')])?.attribute).toBe('12K-EXR');
  });
});

describe('buildSearchUrl — encodage', () => {
  it('caractères spéciaux et tentatives d\'injection de paramètres encodés', () => {
    const q = 'chêne & noyer=1?#/ "x"';
    const u = new URL(buildSearchUrl({ q }));
    expect(u.searchParams.get('q')).toBe(q.trim());
    expect(u.searchParams.getAll('category')).toEqual(['Wood']);
    expect(u.hash).toBe('');
    expect(buildSearchUrl({ q })).not.toContain(' ');
  });
  it('injection « &category=Metal&limit=999 » sans effet', () => {
    const u = new URL(buildSearchUrl({ q: 'x&category=Metal&limit=999' }));
    expect(u.searchParams.getAll('category')).toEqual(['Wood']);
    expect(u.searchParams.getAll('limit')).toEqual(['24']);
  });
  it('catégorie personnalisée encodée, chaîne vide = toutes catégories', () => {
    expect(new URL(buildSearchUrl({ q: '', category: 'Paving Stones' })).searchParams.get('category')).toBe('Paving Stones');
    expect(new URL(buildSearchUrl({ q: '', category: '' })).searchParams.has('category')).toBe(false);
  });
  it('limit/offset bornés et arrondis', () => {
    const p = (limit?: number, offset?: number) => new URL(buildSearchUrl({ q: '', limit, offset })).searchParams;
    expect(p(0).get('limit')).toBe('1');
    expect(p(-10).get('limit')).toBe('1');
    expect(p(12.6).get('limit')).toBe('13');
    expect(p(Number.POSITIVE_INFINITY).get('limit')).toBe('100');
    expect(p(12, -5).get('offset')).toBe('0');
    expect(p(12, 7.4).get('offset')).toBe('7');
  });
  it('Unicode et emoji', () => {
    const u = new URL(buildSearchUrl({ q: 'bois 🌳 été' }));
    expect(u.searchParams.get('q')).toBe('bois 🌳 été');
  });

  // Corrigé à l'étape 3 (ex-BUG) : limit/offset NaN produisent « limit=NaN » / « offset=NaN » dans l'URL
  // (src/core/ambientcg.ts:136-137 : Math.max/Math.min propagent NaN). Gravité très faible
  // (l'interface passe des constantes), mais la fonction se veut défensive.
  it('limit/offset NaN → valeurs par défaut', () => {
    const s = new URL(buildSearchUrl({ q: '', limit: Number.NaN, offset: Number.NaN })).searchParams;
    expect(s.get('limit')).not.toBe('NaN');
    expect(s.get('offset')).not.toBe('NaN');
  });
});

describe('divers', () => {
  it('baseName : chemins mixtes et dossier final', () => {
    expect(baseName('a\\b/c.jpg')).toBe('c.jpg');
    expect(baseName('a/b/')).toBe('a/b/');
  });
  it('formatBytes : bornes', () => {
    expect(formatBytes(0)).toBe('0 o');
    expect(formatBytes(1023)).toBe('1023 o');
    expect(formatBytes(1024)).toBe('1 Ko');
    expect(formatBytes(1024 ** 3 * 1.5)).toBe('1,50 Go');
    expect(formatBytes(Number.NaN)).toBe('? Mo');
  });
});
