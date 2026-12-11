/**
 * Résolution des matériaux pour la scène : identifiant de bibliothèque → THREE.MeshStandardMaterial.
 * - Un matériau three par matériau de bibliothèque, partagé par toutes les planches, compté par
 *   références (libéré quand plus aucune planche ne l'utilise).
 * - Cache de textures à compteur de références (RefCache) : les textures sont chargées depuis les
 *   fichiers du matériau (platform.readFile → Blob → URL blob → TextureLoader) puis libérées.
 * - Cartes : Color (sRGB), Normal (normalScale.y = -1 si DirectX), Roughness, AO, Metalness.
 *   Displacement ignoré. AO : three 0.187 lit `aoMap` sur le canal UV `texture.channel` (0 par
 *   défaut) → l'attribut `uv` suffit, pas besoin de `uv1`.
 */
import * as THREE from 'three';
import type { LibraryMaterial, MaterialMaps } from '../core/model';
import { DEFAULT_MATERIAL_SCALE_MM } from '../core/model';
import { RefCache } from '../core/refcache';
import { bytesToBlob } from '../materials/thumbnail';
import { checkImageDimensions, fitSize, imageSize } from '../core/imageSize';

/** Côté maximal d'une texture envoyée au GPU (les 8K saturent la mémoire vidéo). */
export const MAX_TEXTURE_SIZE = 4096;

export interface MaterialProvider {
  get(id: string | null | undefined): LibraryMaterial | undefined;
  readFile(materialId: string, file: string): Promise<Uint8Array>;
}

export type MaterialRole = 'main' | 'edge';

export interface MaterialInfo {
  scaleMm: number;
  grainRotation: 0 | 90;
}

interface MatEntry {
  material: THREE.MeshStandardMaterial;
  count: number;
  textureKeys: string[];
}

const DEFAULT_INFO: MaterialInfo = { scaleMm: DEFAULT_MATERIAL_SCALE_MM, grainRotation: 0 };

async function loadTexture(bytes: Uint8Array, name: string, maxSize: number): Promise<THREE.Texture> {
  // Bibliothèque ancienne ou fichier modifié à la main : une image géante ne doit jamais être décodée.
  const bad = checkImageDimensions(bytes, name);
  if (bad) throw new Error(bad);
  const size = imageSize(bytes);
  if (size && Math.max(size.width, size.height) > maxSize && typeof createImageBitmap === 'function') {
    // Réduction avant envoi au GPU : décodage redimensionné puis canvas (orientation identique à <img>).
    const fit = fitSize(size.width, size.height, maxSize);
    const bmp = await createImageBitmap(bytesToBlob(bytes, name), { resizeWidth: fit.width, resizeHeight: fit.height, resizeQuality: 'high' });
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    canvas.getContext('2d')!.drawImage(bmp, 0, 0);
    bmp.close();
    const t = new THREE.CanvasTexture(canvas);
    t.userData.reducedFrom = [size.width, size.height];
    return t;
  }
  const url = URL.createObjectURL(bytesToBlob(bytes, name));
  try {
    return await new THREE.TextureLoader().loadAsync(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export class MaterialResolver {
  /** Bois clair uni (planches sans matériau) et chants légèrement plus foncés. */
  readonly defaultFace = new THREE.MeshStandardMaterial({ color: 0xd2b285, roughness: 0.62, metalness: 0, name: 'Par défaut (faces)' });
  readonly defaultEdge = new THREE.MeshStandardMaterial({ color: 0xbf9c6a, roughness: 0.7, metalness: 0, name: 'Par défaut (chants)' });
  private readonly entries = new Map<string, MatEntry>();
  private readonly textures = new RefCache<THREE.Texture>((t) => t.dispose());
  private readonly anisotropy: number;
  private readonly maxTextureSize: number;
  /** Promesses de chargement en cours (pour attendre la fin dans les tests/captures). */
  private pending = new Set<Promise<unknown>>();

  constructor(private readonly provider: MaterialProvider, renderer: THREE.WebGLRenderer, private readonly onError: (msg: string) => void = () => {}) {
    this.anisotropy = renderer.capabilities.getMaxAnisotropy();
    this.maxTextureSize = Math.min(MAX_TEXTURE_SIZE, renderer.capabilities.maxTextureSize || MAX_TEXTURE_SIZE);
  }

  /** Échelle et sens du fil d'image d'un matériau (sans l'acquérir). */
  info(id: string | null | undefined): MaterialInfo {
    const m = this.provider.get(id);
    return m ? { scaleMm: m.scaleMm, grainRotation: m.grainRotation } : DEFAULT_INFO;
  }

  /** Clé de comptage : identifiant connu de la bibliothèque, sinon null (matériau par défaut). */
  keyOf(id: string | null | undefined): string | null {
    return id && this.provider.get(id) ? id : null;
  }

  /** Matériau three pour un identifiant (incrémente son compteur ; à rendre avec `release`). */
  acquire(id: string | null, role: MaterialRole): THREE.Material {
    const key = this.keyOf(id);
    if (!key) return role === 'main' ? this.defaultFace : this.defaultEdge;
    let e = this.entries.get(key);
    if (!e) {
      e = this.create(this.provider.get(key)!);
      this.entries.set(key, e);
    }
    e.count++;
    return e.material;
  }

  release(id: string | null): void {
    const key = id;
    if (!key) return;
    const e = this.entries.get(key);
    if (!e) return;
    e.count--;
    if (e.count > 0) return;
    this.entries.delete(key);
    e.material.dispose();
    for (const k of e.textureKeys) this.textures.release(k);
  }

  /** Reporte les noms de la bibliothèque (renommage) sur les matériaux three (export GLB). */
  syncNames(): void {
    for (const [id, e] of this.entries) {
      const name = this.provider.get(id)?.name;
      if (name && e.material.name !== name) e.material.name = name;
    }
  }

  /** Nombre de matériaux et de textures vivants (diagnostic, tests). */
  stats(): { materials: number; textures: number } {
    return { materials: this.entries.size, textures: this.textures.size };
  }

  /** Attend la fin des chargements de textures en cours. */
  async idle(): Promise<void> {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }

  private create(m: LibraryMaterial): MatEntry {
    const mat = new THREE.MeshStandardMaterial({
      name: m.name,
      color: m.tint ? new THREE.Color(m.tint) : new THREE.Color(0xcccccc),
      roughness: 0.7,
      metalness: 0,
    });
    const entry: MatEntry = { material: mat, count: 0, textureKeys: [] };
    const job = this.loadMaps(m, entry).catch((err) => {
      this.onError(`Textures du matériau « ${m.name} » illisibles : ${String(err instanceof Error ? err.message : err)}`);
    });
    this.pending.add(job);
    void job.finally(() => this.pending.delete(job));
    return entry;
  }

  private async loadMaps(m: LibraryMaterial, entry: MatEntry): Promise<void> {
    const kinds: (keyof MaterialMaps)[] = ['color', 'normal', 'roughness', 'ao', 'metalness'];
    const jobs = kinds.filter((k) => m.maps[k]).map(async (kind) => {
      const file = m.maps[kind]!;
      const key = `${m.id}/${file}`;
      entry.textureKeys.push(key);
      const tex = await this.textures.acquire(key, async () => {
        const t = await loadTexture(await this.provider.readFile(m.id, file), file, this.maxTextureSize);
        t.name = file;
        // Format de ré-encodage à l'export glTF (GLTFExporter lit userData.mimeType ; PNG sinon).
        t.userData.mimeType = /\.jpe?g$/i.test(file) ? 'image/jpeg' : 'image/png';
        t.wrapS = THREE.RepeatWrapping;
        t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = this.anisotropy;
        t.colorSpace = kind === 'color' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.needsUpdate = true;
        return t;
      });
      return [kind, tex] as const;
    });
    const results = await Promise.allSettled(jobs);
    // Matériau libéré entre-temps : textures déjà rendues par release().
    if (!this.isAlive(entry)) return;
    const mat = entry.material;
    const errors: string[] = [];
    for (const r of results) {
      if (r.status === 'rejected') { errors.push(String(r.reason)); continue; }
      const [kind, tex] = r.value;
      if (kind === 'color') { mat.map = tex; mat.color.set(0xffffff); }
      else if (kind === 'normal') { mat.normalMap = tex; mat.normalScale.set(1, m.normalDX ? -1 : 1); }
      else if (kind === 'roughness') { mat.roughnessMap = tex; mat.roughness = 1; }
      else if (kind === 'ao') { mat.aoMap = tex; mat.aoMapIntensity = 1; }
      else if (kind === 'metalness') { mat.metalnessMap = tex; mat.metalness = 1; }
    }
    mat.needsUpdate = true;
    if (errors.length) throw new Error(errors[0]);
  }

  private isAlive(entry: MatEntry): boolean {
    for (const e of this.entries.values()) if (e === entry) return true;
    return false;
  }
}
