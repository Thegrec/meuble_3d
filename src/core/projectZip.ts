/**
 * Lecture / écriture de l'archive `.meuble3d` (JSZip, sans DOM : testable sous Node).
 * La validation du contenu est dans projectFile.ts.
 */
import JSZip from 'jszip';
import {
  classifyZipEntry, isSafeFileName, materialEntryPath, materialFiles, parseProjectJson, PROJECT_JSON, ProjectFileError,
  serializeProjectJson, ZIP_LIMITS, type ParsedProject, type ProjectJson,
} from './projectFile';
import type { MaterialMaps } from './model';
import { checkImageDimensions } from './imageSize';

export type ReadMaterialFile = (materialId: string, file: string) => Promise<Uint8Array>;

/**
 * Construit l'archive. Les fichiers de matériaux illisibles sont omis (avec avertissement) et
 * retirés du project.json pour que le fichier reste cohérent.
 */
export async function packProjectZip(json: ProjectJson, readFile: ReadMaterialFile): Promise<{ bytes: Uint8Array; warnings: string[] }> {
  const zip = new JSZip();
  const warnings: string[] = [];
  // Copie limitée aux matériaux (modifiés ci-dessous) : les planches, potentiellement nombreuses,
  // ne sont pas recopiées (buildProjectJson en a déjà fait une copie).
  const out: ProjectJson = { ...json, materials: json.materials.map((m) => ({ ...m, maps: { ...m.maps } })) };
  for (const m of out.materials) {
    // Carte d'une ancienne bibliothèque au nom non portable : non enregistrée, on le dit.
    for (const k of Object.keys(m.maps) as (keyof MaterialMaps)[]) {
      const f = m.maps[k]!;
      if (!isSafeFileName(f)) {
        warnings.push(`Fichier « ${f} » du matériau « ${m.name} » : nom de fichier non portable, non enregistré.`);
        delete m.maps[k];
      }
    }
    if (m.thumb && !isSafeFileName(m.thumb)) delete m.thumb;
    for (const file of materialFiles(m)) {
      try {
        const data = await readFile(m.id, file);
        // Images déjà compressées (JPG/PNG) : stockées telles quelles.
        zip.file(materialEntryPath(m.id, file), data, { compression: 'STORE' });
      } catch {
        warnings.push(`Fichier « ${file} » du matériau « ${m.name} » introuvable : non enregistré.`);
        for (const k of Object.keys(m.maps) as (keyof MaterialMaps)[]) if (m.maps[k] === file) delete m.maps[k];
        if (m.thumb === file) delete m.thumb;
      }
    }
  }
  zip.file(PROJECT_JSON, serializeProjectJson(out), { compression: 'DEFLATE' });
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  return { bytes, warnings };
}

/** Table CRC-32 (polynôme ZIP 0xEDB88320). */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 incrémental : `crc32Update(crc32Update(0, a), b)` = CRC de a‖b. */
export function crc32Update(crc: number, data: Uint8Array): number {
  let c = (crc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** CRC annoncé par l'archive pour une entrée lue (null si inconnu, ex. entrée créée en mémoire). */
function declaredCrc(entry: JSZip.JSZipObject): number | null {
  const d = (entry as unknown as { _data?: { crc32?: number; compressedSize?: number } })._data;
  return d && typeof d.crc32 === 'number' && typeof d.compressedSize === 'number' ? d.crc32 >>> 0 : null;
}

/** Taille décompressée annoncée par le répertoire central (peut mentir : vérifiée en lecture). */
export function declaredSize(entry: JSZip.JSZipObject): number {
  const d = (entry as unknown as { _data?: { uncompressedSize?: number } })._data;
  return typeof d?.uncompressedSize === 'number' ? d.uncompressedSize : 0;
}

interface ZipStream {
  on(ev: 'data', fn: (chunk: Uint8Array) => void): ZipStream;
  on(ev: 'error', fn: (e: Error) => void): ZipStream;
  on(ev: 'end', fn: () => void): ZipStream;
  pause(): ZipStream;
  resume(): ZipStream;
}

/**
 * Décompresse une entrée en s'arrêtant dès que `max` octets sont dépassés, et vérifie son CRC-32
 * (l'archive est ouverte avec `checkCRC32: false` : seules les entrées réellement lues sont
 * décompressées, et leur intégrité est contrôlée ici).
 */
export function readLimited(entry: JSZip.JSZipObject, max: number, label: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    if (max <= 0) {
      reject(new ProjectFileError('Archive refusée : contenu décompressé trop volumineux.'));
      return;
    }
    const expectedCrc = declaredCrc(entry);
    let crc = 0;
    const chunks: Uint8Array[] = [];
    let total = 0;
    let done = false;
    // internalStream existe dans JSZip 3 mais n'est pas déclaré dans ses types.
    const stream = (entry as unknown as { internalStream(t: 'uint8array'): ZipStream }).internalStream('uint8array');
    stream.on('data', (chunk: Uint8Array) => {
      if (done) return;
      total += chunk.length;
      if (total > max) {
        done = true;
        stream.pause();
        reject(new ProjectFileError(`Fichier « ${label} » trop volumineux une fois décompressé (> ${Math.round(max / 1024 / 1024)} Mio).`));
        return;
      }
      if (expectedCrc !== null) crc = crc32Update(crc, chunk);
      chunks.push(chunk);
    });
    stream.on('error', (e: Error) => {
      if (done) return;
      done = true;
      reject(new ProjectFileError(`Fichier « ${label} » illisible dans l'archive : ${e.message}`));
    });
    stream.on('end', () => {
      if (done) return;
      done = true;
      if (expectedCrc !== null && crc !== expectedCrc) {
        reject(new ProjectFileError(`Fichier « ${label} » corrompu dans l'archive (somme de contrôle CRC-32 incorrecte).`));
        return;
      }
      const out = new Uint8Array(total);
      let o = 0;
      for (const c of chunks) { out.set(c, o); o += c.length; }
      resolve(out);
    });
    stream.resume();
  });
}

export interface UnpackedProject {
  project: ParsedProject;
  /** Fichiers de chaque matériau embarqué : id → (nom de fichier → contenu). */
  files: Map<string, Map<string, Uint8Array>>;
}

/** Ouvre une archive `.meuble3d` (limites : ZIP_LIMITS). */
export async function unpackProjectZip(bytes: Uint8Array, opts: { limits?: Partial<typeof ZIP_LIMITS>; newId?: () => string; fallbackName?: string } = {}): Promise<UnpackedProject> {
  const limits = { ...ZIP_LIMITS, ...opts.limits };
  let zip: JSZip;
  try {
    // Pas de vérification globale du CRC : elle décompresserait TOUTES les entrées (y compris
    // ignorées, ou une bombe de décompression) avant les contrôles de nombre, chemins et tailles.
    // Le CRC des entrées lues est vérifié par readLimited.
    zip = await JSZip.loadAsync(bytes, { checkCRC32: false });
  } catch {
    throw new ProjectFileError("Ce fichier n'est pas une archive Meuble3D valide (ZIP illisible).");
  }
  const entries = Object.values(zip.files).filter((e) => !e.dir);
  if (entries.length > limits.maxEntries) {
    throw new ProjectFileError(`Archive refusée : trop d'entrées (${entries.length}, maximum ${limits.maxEntries}).`);
  }
  let unsafe = 0;
  let projectEntry: JSZip.JSZipObject | null = null;
  const matEntries = new Map<string, JSZip.JSZipObject>();
  let declared = 0;
  for (const e of entries) {
    // JSZip « nettoie » les chemins dangereux (« ../a » → « a ») : on juge le nom d'origine.
    const original = (e as unknown as { unsafeOriginalName?: string }).unsafeOriginalName ?? e.name;
    const c = classifyZipEntry(original);
    if (c.kind === 'unsafe') { unsafe++; continue; }
    if (c.kind === 'project') projectEntry = e;
    else if (c.kind === 'material') matEntries.set(materialEntryPath(c.id, c.file), e);
    else continue;
    declared += declaredSize(e);
  }
  if (!projectEntry) throw new ProjectFileError("Ce fichier n'est pas un projet Meuble3D (project.json absent).");
  if (declared > limits.maxTotalBytes) {
    throw new ProjectFileError(`Archive refusée : contenu décompressé trop volumineux (${Math.round(declared / 1024 / 1024)} Mio, maximum ${Math.round(limits.maxTotalBytes / 1024 / 1024)} Mio).`);
  }
  let total = 0;
  const jsonBytes = await readLimited(projectEntry, limits.maxJsonBytes, PROJECT_JSON);
  total += jsonBytes.length;
  const project = parseProjectJson(new TextDecoder('utf-8').decode(jsonBytes), { newId: opts.newId, fallbackName: opts.fallbackName });
  if (unsafe) project.warnings.push(`${unsafe} entrée(s) de l'archive au chemin dangereux ou invalide ignorée(s).`);

  const files = new Map<string, Map<string, Uint8Array>>();
  for (const m of project.materials) {
    const map = new Map<string, Uint8Array>();
    const missing: string[] = [];
    for (const file of materialFiles(m)) {
      const e = matEntries.get(materialEntryPath(m.id, file));
      if (!e) { missing.push(file); continue; }
      const remaining = limits.maxTotalBytes - total;
      if (remaining <= 0) throw new ProjectFileError('Archive refusée : contenu décompressé trop volumineux.');
      const data = await readLimited(e, Math.min(limits.maxFileBytes, remaining), `${m.name}/${file}`);
      total += data.length;
      map.set(file, data);
    }
    if (missing.length) {
      project.warnings.push(`Matériau « ${m.name} » : fichier(s) absent(s) de l'archive (${missing.join(', ')}).`);
      for (const k of Object.keys(m.maps) as (keyof MaterialMaps)[]) if (missing.includes(m.maps[k]!)) delete m.maps[k];
      if (m.thumb && missing.includes(m.thumb)) delete m.thumb;
    }
    files.set(m.id, map);
  }
  return { project, files };
}

/**
 * Écarte les matériaux dont une image a des dimensions démesurées ou illisibles (vérifiées dans
 * l'en-tête, sans décodage : voir checkImageDimensions). Le matériau est ignoré avec un
 * avertissement et les planches concernées passent au bois par défaut. Modifie `unpacked`.
 */
export function rejectOversizedImages(unpacked: UnpackedProject): void {
  const { project, files } = unpacked;
  const rejected = new Set<string>();
  for (const m of project.materials) {
    for (const [file, data] of files.get(m.id) ?? []) {
      const bad = checkImageDimensions(data, file);
      if (bad) {
        project.warnings.push(`Matériau « ${m.name} » ignoré : ${bad}`);
        rejected.add(m.id);
        break;
      }
    }
  }
  if (!rejected.size) return;
  project.materials = project.materials.filter((m) => !rejected.has(m.id));
  for (const id of rejected) files.delete(id);
  for (const b of project.boards) {
    if (b.materialId && rejected.has(b.materialId)) b.materialId = null;
    if (b.edgeMaterialId && rejected.has(b.edgeMaterialId)) b.edgeMaterialId = null;
  }
}
