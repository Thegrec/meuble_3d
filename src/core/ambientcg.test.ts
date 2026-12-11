import { describe, expect, it } from 'vitest';
import fixture from '../../tests/fixtures/ambientcg-api-sample.json';
import {
  buildSearchUrl, chooseDefaultDownload, detectMaps, formatBytes, mapKindOf, materialNameFromZip,
  parseApiPage, parseApiResults, safeFileName, type AssetDownload,
} from './ambientcg';


describe('detectMaps', () => {
  it('format actuel ambientCG (Wood049_2K-JPG_*.jpg) + fichiers annexes ignorés', () => {
    const files = [
      'Wood049_2K-JPG_AmbientOcclusion.jpg',
      'Wood049_2K-JPG_Color.jpg',
      'Wood049_2K-JPG_Displacement.jpg',
      'Wood049_2K-JPG_NormalDX.jpg',
      'Wood049_2K-JPG_NormalGL.jpg',
      'Wood049_2K-JPG_Roughness.jpg',
      'Wood049_2K-JPG.usda',
      'Wood049_2K-JPG.mtlx',
      'Wood049.png',
    ];
    const r = detectMaps(files);
    expect(r.maps).toEqual({
      color: 'Wood049_2K-JPG_Color.jpg',
      normal: 'Wood049_2K-JPG_NormalGL.jpg',
      roughness: 'Wood049_2K-JPG_Roughness.jpg',
      ao: 'Wood049_2K-JPG_AmbientOcclusion.jpg',
      displacement: 'Wood049_2K-JPG_Displacement.jpg',
    });
    expect(r.normalDX).toBe(false);
    expect(r.preview).toBe('Wood049.png');
  });

  it('ancien format (Wood049_2K_Color.jpg)', () => {
    const r = detectMaps(['Wood049_2K_Color.jpg', 'Wood049_2K_Normal.jpg', 'Wood049_2K_Roughness.jpg', 'Wood049_2K_AmbientOcclusion.jpg']);
    expect(r.maps.color).toBe('Wood049_2K_Color.jpg');
    expect(r.maps.normal).toBe('Wood049_2K_Normal.jpg');
    expect(r.maps.roughness).toBe('Wood049_2K_Roughness.jpg');
    expect(r.maps.ao).toBe('Wood049_2K_AmbientOcclusion.jpg');
    expect(r.normalDX).toBe(false);
    expect(r.preview).toBe('Wood049_2K_Color.jpg'); // pas de vignette → couleur
  });

  it('NormalDX seul → normalDX = true', () => {
    const r = detectMaps(['Planks012_1K-JPG_Color.jpg', 'Planks012_1K-JPG_NormalDX.jpg']);
    expect(r.maps.normal).toBe('Planks012_1K-JPG_NormalDX.jpg');
    expect(r.normalDX).toBe(true);
  });

  it('NormalGL préférée à NormalDX quel que soit l\'ordre', () => {
    const r = detectMaps(['A_NormalDX.jpg', 'A_NormalGL.jpg', 'A_Color.jpg']);
    expect(r.maps.normal).toBe('A_NormalGL.jpg');
    expect(r.normalDX).toBe(false);
  });

  it('PNG, majuscules et métal', () => {
    const r = detectMaps(['METAL001_2K-PNG_COLOR.PNG', 'metal001_2k-png_normalgl.png', 'Metal001_2K-PNG_Metalness.png', 'Metal001_2K-PNG_ROUGHNESS.Png']);
    expect(r.maps.color).toBe('METAL001_2K-PNG_COLOR.PNG');
    expect(r.maps.normal).toBe('metal001_2k-png_normalgl.png');
    expect(r.maps.metalness).toBe('Metal001_2K-PNG_Metalness.png');
    expect(r.maps.roughness).toBe('Metal001_2K-PNG_ROUGHNESS.Png');
  });

  it('chemins de ZIP (sous-dossier) et métadonnées macOS ignorées', () => {
    const r = detectMaps([
      'Wood049_2K-JPG/',
      'Wood049_2K-JPG/Wood049_2K-JPG_Color.jpg',
      '__MACOSX/Wood049_2K-JPG/._Wood049_2K-JPG_Color.jpg',
      'Wood049_2K-JPG/.DS_Store',
      'Wood049_2K-JPG/Wood049.png',
    ]);
    expect(r.maps.color).toBe('Wood049_2K-JPG/Wood049_2K-JPG_Color.jpg');
    expect(r.preview).toBe('Wood049_2K-JPG/Wood049.png');
  });

  it('JPG préféré au PNG pour une même carte', () => {
    const r = detectMaps(['A_Color.png', 'A_Color.jpg']);
    expect(r.maps.color).toBe('A_Color.jpg');
  });

  it('autres cartes (Opacity) ni vignette ni carte ; liste vide', () => {
    const r = detectMaps(['A_Color.jpg', 'A_Opacity.jpg']);
    expect(r.preview).toBe('A_Color.jpg');
    expect(detectMaps([])).toEqual({ maps: {}, normalDX: false, preview: undefined });
    expect(detectMaps(['notes.txt', 'A.usda', 'A.mtlx'])).toEqual({ maps: {}, normalDX: false, preview: undefined });
  });

  it('mapKindOf', () => {
    expect(mapKindOf('x/Wood_Color.jpeg')).toBe('color');
    expect(mapKindOf('Wood_NormalDX.jpg')).toBe('normalDX');
    expect(mapKindOf('Wood.png')).toBeNull();
    expect(mapKindOf('Wood_Color.usda')).toBeNull();
  });
});

describe('materialNameFromZip', () => {
  it('retire résolution et format', () => {
    expect(materialNameFromZip('Wood049_2K-JPG.zip')).toBe('Wood049');
    expect(materialNameFromZip('Wood049_1K-JPG.zip')).toBe('Wood049');
    expect(materialNameFromZip('Planks012_4K-PNG.zip')).toBe('Planks012');
    expect(materialNameFromZip('Wood049_2K.zip')).toBe('Wood049');
    expect(materialNameFromZip('wood049_8k-jpg.ZIP')).toBe('wood049');
    expect(materialNameFromZip('/home/u/Téléchargements/Wood049_2K-JPG (1).zip')).toBe('Wood049');
    expect(materialNameFromZip('C:\\Users\\u\\Wood049_12K-EXR.zip')).toBe('Wood049');
  });
  it('nom libre conservé', () => {
    expect(materialNameFromZip('Chêne clair.zip')).toBe('Chêne clair');
    expect(materialNameFromZip('.zip')).toBe('Matériau');
  });
});

describe('safeFileName', () => {
  it('aucun chemin ni caractère interdit', () => {
    expect(safeFileName('../../etc/passwd')).toBe('passwd');
    expect(safeFileName('a/b\\c:d.jpg')).toBe('c_d.jpg');
    expect(safeFileName('..')).toBe('_');
    expect(safeFileName('')).toBe('fichier');
  });
});

describe('API ambientCG', () => {
  it('parseApiResults sur la fixture réelle', () => {
    const r = parseApiResults(fixture);
    expect(r.length).toBeGreaterThan(0);
    const w = r[0];
    expect(w.assetId).toBe('Wood099');
    expect(w.name).toBe('Wood 099');
    expect(w.thumbUrl).toBe('https://acg-media.struffelproductions.com/file/ambientCG-Web/media/thumbnail/256-PNG/Wood099.png');
    expect(w.downloads.map((d) => d.attribute)).toEqual(['1K-JPG', '2K-JPG', '4K-JPG', '2K-PNG']);
    expect(w.downloads[1]).toEqual({
      attribute: '2K-JPG',
      url: 'https://ambientcg.com/get?file=Wood099_2K-JPG.zip',
      size: 7562357,
      fileName: 'Wood099_2K-JPG.zip',
    });
    expect(chooseDefaultDownload(w.downloads)?.attribute).toBe('2K-JPG');
  });

  it('parseApiPage : nombre total', () => {
    const p = parseApiPage(fixture);
    expect(p.total).toBe(105);
  });

  it('robuste aux champs manquants ou mal typés', () => {
    expect(parseApiResults(null)).toEqual([]);
    expect(parseApiResults('oups')).toEqual([]);
    expect(parseApiResults({})).toEqual([]);
    expect(parseApiResults({ foundAssets: 'x' })).toEqual([]);
    const r = parseApiResults({
      foundAssets: [
        null,
        { displayName: 'Sans id' },
        { assetId: 'Wood001' },
        { assetId: 'Wood002', previewImage: { '64-PNG': 'http://non-securise/x.png', autre: 'https://ok/y.png' },
          downloadFolders: { default: { downloadFiletypeCategories: { zip: { downloads: [
            { attribute: '1K-JPG', downloadLink: 'https://ambientcg.com/get?file=Wood002_1K-JPG.zip', size: 'grand' },
            { attribute: '2K-JPG', fullDownloadPath: 'http://ambientcg.com/get?file=Wood002_2K-JPG.zip' },
            { attribute: 'USD', fullDownloadPath: 'https://ambientcg.com/get?file=Wood002.usdz', filetype: 'usdz' },
            'pas un objet',
          ] } } }, broken: 3 } },
      ],
    });
    expect(r.map((x) => x.assetId)).toEqual(['Wood001', 'Wood002']);
    expect(r[0]).toEqual({ assetId: 'Wood001', name: 'Wood001', thumbUrl: null, downloads: [] });
    expect(r[1].thumbUrl).toBe('https://ok/y.png');
    expect(r[1].downloads).toEqual([
      { attribute: '1K-JPG', url: 'https://ambientcg.com/get?file=Wood002_1K-JPG.zip', size: null, fileName: 'Wood002_1K-JPG.zip' },
    ]);
  });

  it('chooseDefaultDownload : 2K-JPG > 1K-JPG > premier JPG > premier', () => {
    const d = (attribute: string): AssetDownload => ({ attribute, url: `https://x/${attribute}`, size: 1, fileName: `${attribute}.zip` });
    expect(chooseDefaultDownload([d('4K-JPG'), d('1K-JPG'), d('2K-JPG')])?.attribute).toBe('2K-JPG');
    expect(chooseDefaultDownload([d('4K-JPG'), d('1K-JPG')])?.attribute).toBe('1K-JPG');
    expect(chooseDefaultDownload([d('2K-PNG'), d('8K-JPG')])?.attribute).toBe('8K-JPG');
    expect(chooseDefaultDownload([d('2K-PNG')])?.attribute).toBe('2K-PNG');
    expect(chooseDefaultDownload([])).toBeNull();
  });

  it('buildSearchUrl', () => {
    const u = new URL(buildSearchUrl({ q: ' chêne ', offset: 24 }));
    expect(u.origin + u.pathname).toBe('https://ambientcg.com/api/v2/full_json');
    expect(u.searchParams.get('type')).toBe('Material');
    expect(u.searchParams.get('q')).toBe('chêne');
    expect(u.searchParams.get('category')).toBe('Wood');
    expect(u.searchParams.get('include')).toBe('downloadData,imageData');
    expect(u.searchParams.get('limit')).toBe('24');
    expect(u.searchParams.get('offset')).toBe('24');
    const all = new URL(buildSearchUrl({ q: '', category: null, limit: 500 }));
    expect(all.searchParams.has('category')).toBe(false);
    expect(all.searchParams.has('q')).toBe(false);
    expect(all.searchParams.get('limit')).toBe('100');
  });

  it('formatBytes', () => {
    expect(formatBytes(7562357)).toBe('7,2 Mo');
    expect(formatBytes(null)).toBe('? Mo');
  });
});
