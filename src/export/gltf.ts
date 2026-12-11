/**
 * Export glTF binaire (.glb) des planches seules (sans sol, grille, gizmo, contours ni voile de
 * sélection), avec les matériaux PBR et leurs textures embarquées.
 *
 * Unités : le modèle est en millimètres, glTF est en mètres. Les planches sont placées sous un nœud
 * racine (nom du projet) portant une échelle de 0,001 : les sommets restent en mm, la scène importée
 * (Blender, visionneuses…) mesure les bonnes dimensions en mètres. Y vers le haut (convention glTF).
 * Noms des nœuds = noms des planches. Les UV sont déjà en mm/échelle (texture en RepeatWrapping) :
 * le rendu est identique dans les visionneuses glTF.
 *
 * Normales DirectX : glTF impose la convention OpenGL (Y+) et n'a qu'une échelle de normale scalaire.
 * Les matériaux dont la carte normale est DirectX (normalScale.y < 0) sont exportés avec une copie
 * de la carte dont le canal vert est inversé (canvas), et une échelle positive.
 */
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

export const GLTF_SCALE = 0.001;

/**
 * Construit la scène d'export à partir des maillages des planches (géométries et matériaux partagés,
 * sans les enfants d'affichage) puis l'encode en GLB.
 */
export async function exportGlb(meshes: readonly THREE.Mesh[], rootName: string, opts: { maxTextureSize?: number } = {}): Promise<Uint8Array> {
  const root = new THREE.Group();
  root.name = rootName || 'Meuble3D';
  root.scale.setScalar(GLTF_SCALE);
  const conv = new DxConverter();
  const created: THREE.BufferGeometry[] = [];
  for (const src of meshes) {
    const material = Array.isArray(src.material) ? src.material.map((x) => conv.material(x)) : conv.material(src.material);
    const merged = mergeGroupsByMaterial(src.geometry, material);
    if (merged.geometry !== src.geometry) created.push(merged.geometry);
    const m = new THREE.Mesh(merged.geometry, merged.material);
    m.name = src.name;
    m.position.copy(src.position);
    m.quaternion.copy(src.quaternion);
    m.scale.copy(src.scale);
    root.add(m);
  }
  root.updateMatrixWorld(true);
  const exporter = new GLTFExporter();
  try {
    const result = await exporter.parseAsync(root, {
      binary: true,
      onlyVisible: false,
      maxTextureSize: opts.maxTextureSize ?? 4096,
    });
    if (!(result instanceof ArrayBuffer)) throw new Error('Export GLB : résultat inattendu.');
    return new Uint8Array(result);
  } finally {
    conv.dispose();
    for (const g of created) g.dispose();
  }
}

/**
 * Regroupe les groupes de la géométrie qui utilisent le même matériau : une planche (6 faces de
 * boîte) devient 2 primitives glTF (faces, chants), ou 1 si faces et chants ont le même matériau.
 * Les attributs sont partagés avec la géométrie d'origine ; seul l'index est réordonné.
 */
export function mergeGroupsByMaterial(geometry: THREE.BufferGeometry, material: THREE.Material | THREE.Material[]): { geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[] } {
  if (!Array.isArray(material) || geometry.groups.length === 0) return { geometry, material };
  const index = geometry.getIndex();
  const count = index ? index.count : geometry.getAttribute('position').count;
  const at = (i: number) => (index ? index.getX(i) : i);
  const order: THREE.Material[] = [];
  const byMat = new Map<THREE.Material, number[]>();
  for (const g of geometry.groups) {
    const mat = material[g.materialIndex ?? 0];
    if (!mat) continue;
    let list = byMat.get(mat);
    if (!list) { list = []; byMat.set(mat, list); order.push(mat); }
    const end = Math.min(count, g.start + g.count);
    for (let i = g.start; i < end; i++) list.push(at(i));
  }
  const out = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(geometry.attributes)) out.setAttribute(name, attr);
  const indices: number[] = [];
  order.forEach((mat, k) => {
    const list = byMat.get(mat)!;
    if (order.length > 1) out.addGroup(indices.length, list.length, k);
    for (const v of list) indices.push(v);
  });
  out.setIndex(indices);
  out.boundingBox = geometry.boundingBox?.clone() ?? null;
  out.boundingSphere = geometry.boundingSphere?.clone() ?? null;
  return { geometry: out, material: order.length === 1 ? order[0] : order };
}

type ImageLike = CanvasImageSource & { width: number; height: number };

/** Carte normale DirectX → OpenGL : canal vert inversé (G' = 255 − G). */
export function flipGreen(data: Uint8ClampedArray): void {
  for (let i = 1; i < data.length; i += 4) data[i] = 255 - data[i];
}

/** Copies d'export des matériaux à normale DirectX (mises en cache, libérées après l'export). */
class DxConverter {
  private mats = new Map<THREE.Material, THREE.Material>();
  private textures = new Map<THREE.Texture, THREE.Texture>();

  material(m: THREE.Material): THREE.Material {
    if (!(m instanceof THREE.MeshStandardMaterial) || !m.normalMap || m.normalScale.y >= 0) return m;
    let out = this.mats.get(m);
    if (!out) {
      const tex = this.texture(m.normalMap);
      if (!tex) return m;
      const c = m.clone();
      c.normalMap = tex;
      c.normalScale.set(Math.abs(m.normalScale.x), Math.abs(m.normalScale.x));
      out = c;
      this.mats.set(m, out);
    }
    return out;
  }

  private texture(t: THREE.Texture): THREE.Texture | null {
    const cached = this.textures.get(t);
    if (cached) return cached;
    const img = t.image as ImageLike | undefined;
    if (!img || !img.width || !img.height || typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    flipGreen(data.data);
    ctx.putImageData(data, 0, 0);
    const out = new THREE.CanvasTexture(canvas);
    out.name = t.name;
    out.flipY = t.flipY;
    out.wrapS = t.wrapS;
    out.wrapT = t.wrapT;
    out.repeat.copy(t.repeat);
    out.offset.copy(t.offset);
    out.colorSpace = t.colorSpace;
    // Carte normale recalculée : PNG (sans perte), jamais ré-encodée en JPEG (artefacts sur les normales).
    out.userData = { ...t.userData, mimeType: 'image/png' };
    this.textures.set(t, out);
    return out;
  }

  dispose(): void {
    for (const m of this.mats.values()) m.dispose();
    for (const t of this.textures.values()) t.dispose();
    this.mats.clear();
    this.textures.clear();
  }
}
