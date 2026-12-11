import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { createBoard, type LibraryMaterial } from './model';
import { buildProjectJson, ProjectFileError } from './projectFile';
import { packProjectZip, unpackProjectZip } from './projectZip';

const wood: LibraryMaterial = {
  id: 'm_wood', name: 'Wood900', maps: { color: 'Wood900_Color.jpg', normal: 'Wood900_NormalGL.jpg' }, normalDX: false,
  scaleMm: 1000, grainRotation: 0, source: 'ambientcg', assetId: 'Wood900', thumb: 'thumb.png', tint: '#a07040',
};
const bytes = (s: string) => new TextEncoder().encode(s);
const files: Record<string, Uint8Array> = {
  'm_wood/Wood900_Color.jpg': bytes('COLOR'), 'm_wood/Wood900_NormalGL.jpg': bytes('NORMAL'), 'm_wood/thumb.png': bytes('THUMB'),
};
const reader = async (id: string, f: string) => {
  const d = files[`${id}/${f}`];
  if (!d) throw new Error('absent');
  return d;
};

async function zipOf(entries: Record<string, string | Uint8Array>): Promise<Uint8Array> {
  const z = new JSZip();
  for (const [k, v] of Object.entries(entries)) z.file(k, v);
  return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

describe('archive .meuble3d', () => {
  it('aller-retour : project.json + materials/<id>/<fichiers>', async () => {
    const boards = [createBoard({ id: 'b1', name: 'Dessus', materialId: 'm_wood' })];
    const { json } = buildProjectJson({ name: 'Test', boards }, [wood]);
    const { bytes: zipBytes, warnings } = await packProjectZip(json, reader);
    expect(warnings).toEqual([]);
    const z = await JSZip.loadAsync(zipBytes);
    expect(Object.keys(z.files).filter((k) => !z.files[k].dir).sort()).toEqual([
      'materials/m_wood/Wood900_Color.jpg', 'materials/m_wood/Wood900_NormalGL.jpg', 'materials/m_wood/thumb.png', 'project.json',
    ]);
    const { project, files: out } = await unpackProjectZip(zipBytes);
    expect(project.warnings).toEqual([]);
    expect(project.boards).toEqual(boards);
    expect(project.materials).toEqual([wood]);
    expect(new TextDecoder().decode(out.get('m_wood')!.get('Wood900_NormalGL.jpg'))).toBe('NORMAL');
  });

  it('fichier de matériau illisible à l\'enregistrement : omis et retiré du JSON', async () => {
    const m = { ...wood, maps: { ...wood.maps, roughness: 'absent.jpg' } };
    const { json } = buildProjectJson({ name: 'T', boards: [createBoard({ materialId: m.id })] }, [m]);
    const { bytes: zipBytes, warnings } = await packProjectZip(json, reader);
    expect(warnings[0]).toMatch(/absent\.jpg/);
    const { project } = await unpackProjectZip(zipBytes);
    expect(project.materials[0].maps.roughness).toBeUndefined();
    expect(json.materials[0].maps.roughness).toBe('absent.jpg'); // entrée non mutée
  });

  it('pas un ZIP / pas de project.json → erreur', async () => {
    await expect(unpackProjectZip(bytes('pas un zip'))).rejects.toThrow(ProjectFileError);
    await expect(unpackProjectZip(await zipOf({ 'autre.txt': 'x' }))).rejects.toThrow(/project.json absent/);
  });

  it('entrées dangereuses ignorées, fichiers absents signalés', async () => {
    const json = buildProjectJson({ name: 'T', boards: [createBoard({ materialId: 'm_wood' })] }, [wood]).json;
    const z = await zipOf({
      'project.json': JSON.stringify(json),
      'materials/m_wood/Wood900_Color.jpg': 'C',
      '../evil.txt': 'x',
      'materials/m_wood/../../evil2': 'x',
    });
    const { project, files: out } = await unpackProjectZip(z);
    const w = project.warnings.join('\n');
    expect(w).toMatch(/2 entrée\(s\).*dangereux/);
    expect(w).toMatch(/Wood900_NormalGL\.jpg, thumb\.png/);
    expect(project.materials[0].maps).toEqual({ color: 'Wood900_Color.jpg' });
    expect(project.materials[0].thumb).toBeUndefined();
    expect([...out.get('m_wood')!.keys()]).toEqual(['Wood900_Color.jpg']);
  });

  it('limites : nombre d\'entrées et taille décompressée', async () => {
    const json = JSON.stringify(buildProjectJson({ name: 'T', boards: [createBoard({ materialId: 'm_wood' })] }, [wood]).json);
    const many: Record<string, string> = { 'project.json': json };
    for (let i = 0; i < 12; i++) many[`f${i}`] = 'x';
    await expect(unpackProjectZip(await zipOf(many), { limits: { maxEntries: 10 } })).rejects.toThrow(/trop d'entrées/);
    const big = await zipOf({ 'project.json': json, 'materials/m_wood/Wood900_Color.jpg': new Uint8Array(200_000) });
    await expect(unpackProjectZip(big, { limits: { maxTotalBytes: 100_000 } })).rejects.toThrow(/trop volumineux/);
    await expect(unpackProjectZip(big, { limits: { maxFileBytes: 50_000 } })).rejects.toThrow(/trop volumineux une fois décompressé/);
    await expect(unpackProjectZip(big, { limits: { maxJsonBytes: 10 } })).rejects.toThrow(/project.json.*trop volumineux/);
  });
});
