/**
 * Maillages des planches : synchronisation modèle → scène, surbrillance de la sélection.
 * La géométrie est construite par src/core/uv.ts (6 groupes, UV en mm). Les matériaux viennent
 * du MaterialResolver injecté (groupe 0 = faces principales, groupe 1 = chants).
 * La sélection est affichée par un voile orange (maillage enfant partageant la géométrie) et des
 * arêtes en surbrillance, sans jamais échanger les matériaux de la planche.
 */
import * as THREE from 'three';
import { isCylinder, normalizeTaper, type Board } from '../core/model';
import { buildBoxGeometryData, buildCylinderGeometryData, type UvOptions } from '../core/uv';
import { buildProfiledGeometryData } from '../core/profile';
import type { MaterialResolver } from './materials';

const DEG = Math.PI / 180;

/** Réglages UV effectifs d'une planche (échelle et sens d'image résolus depuis ses matériaux). */
export function effectiveUvOptions(b: Board, resolver: Pick<MaterialResolver, 'info'> & Partial<Pick<MaterialResolver, 'keyOf'>>): UvOptions {
  const main = resolver.info(b.materialId);
  // Matériau de chant absent ou introuvable : les chants reprennent le matériau principal.
  const edgeKnown = !!b.edgeMaterialId && (resolver.keyOf ? resolver.keyOf(b.edgeMaterialId) !== null : true);
  const edge = edgeKnown ? resolver.info(b.edgeMaterialId) : main;
  return {
    grain: b.grain,
    texScaleMm: b.texScaleMm ?? main.scaleMm,
    textureGrain: main.grainRotation,
    texOffset: b.texOffset,
    edge: { texScaleMm: b.texScaleMm ?? edge.scaleMm, textureGrain: edge.grainRotation },
  };
}

/** Construit la BufferGeometry d'une planche à partir des données pures de uv.ts. */
export function createBoardGeometry(b: Board, opts: UvOptions = { grain: b.grain, texScaleMm: b.texScaleMm ?? 1000, texOffset: b.texOffset }): THREE.BufferGeometry {
  const data = isCylinder(b)
    ? buildCylinderGeometryData(b.size, normalizeTaper(b.taper), opts)
    : b.profiles?.length || b.holes?.length || b.grooves?.length
      ? buildProfiledGeometryData(b.size, b.profiles ?? [], opts, undefined, b.holes ?? [], b.grooves ?? [])
      : buildBoxGeometryData(b.size, opts);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(data.positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(data.normals, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(data.uvs, 2));
  g.setIndex(data.indices);
  for (const gr of data.groups) g.addGroup(gr.start, gr.count, gr.materialIndex);
  if (data.lines) g.userData.lines = data.lines;
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** Arêtes affichées : sur un cylindre, seulement le contour des bouts (pas les facettes). */
function edgesOf(geometry: THREE.BufferGeometry, b: Board): THREE.BufferGeometry {
  // Géométrie issue d'une soustraction (feuillure) : traits déjà calculés (jonctions en T du BSP).
  const lines = geometry.userData.lines as number[] | undefined;
  if (lines) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
    return g;
  }
  // Quart de rond : facettes à 7,5° l'une de l'autre, sans trait ; le chanfrein (45°) garde ses arêtes.
  return new THREE.EdgesGeometry(geometry, isCylinder(b) ? 30 : b.profiles?.length || b.holes?.length ? 20 : 1);
}

/** Clé de géométrie : tout ce qui change les sommets ou les UV, échelles effectives comprises. */
export function geometryKey(b: Board, o: UvOptions): string {
  return [
    isCylinder(b) ? `cyl${normalizeTaper(b.taper)}` : `box${(b.profiles ?? []).map((p) => `${p.edge}${p.type}${p.size}x${p.width ?? ''}`).join(';')}${b.holes?.length ? JSON.stringify(b.holes) : ''}${b.grooves?.length ? JSON.stringify(b.grooves) : ''}`,
    b.size.join(','), o.grain, o.texScaleMm, o.textureGrain, o.edge?.texScaleMm, o.edge?.textureGrain, (o.texOffset ?? [0, 0]).join(','),
  ].join('|');
}

interface Entry {
  mesh: THREE.Mesh;
  lines: THREE.LineSegments;
  overlay: THREE.Mesh;
  key: string;
  /** Clés de matériaux acquises auprès du resolver (null = matériau par défaut). */
  mainKey: string | null;
  edgeKey: string | null;
  bound: boolean;
}

export class BoardMeshes {
  private entries = new Map<string, Entry>();
  private readonly lineMat = new THREE.LineBasicMaterial({ color: 0x3d2f20, transparent: true, opacity: 0.45 });
  private readonly lineSel = new THREE.LineBasicMaterial({ color: 0xffa040, depthTest: false, transparent: true });
  /** Voile de sélection : teinte orange translucide par-dessus le matériau réel. */
  private readonly overlayMat = new THREE.MeshBasicMaterial({
    color: 0xff8a1f, transparent: true, opacity: 0.2, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
  });

  constructor(private readonly group: THREE.Group, private readonly resolver: MaterialResolver) {}

  /** Met la scène en accord avec la liste des planches. */
  sync(boards: Board[], selected: ReadonlySet<string>): void {
    this.resolver.syncNames();
    const seen = new Set<string>();
    for (const b of boards) {
      seen.add(b.id);
      const opts = effectiveUvOptions(b, this.resolver);
      const key = geometryKey(b, opts);
      let e = this.entries.get(b.id);
      if (!e) {
        const geometry = createBoardGeometry(b, opts);
        const mesh = new THREE.Mesh(geometry, [this.resolver.defaultFace, this.resolver.defaultEdge]);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData.boardId = b.id;
        const lines = new THREE.LineSegments(edgesOf(geometry, b), this.lineMat);
        lines.raycast = () => {}; // non sélectionnable directement
        const overlay = new THREE.Mesh(geometry, this.overlayMat);
        overlay.raycast = () => {};
        overlay.visible = false;
        overlay.renderOrder = 5;
        mesh.add(lines, overlay);
        this.group.add(mesh);
        e = { mesh, lines, overlay, key, mainKey: null, edgeKey: null, bound: false };
        this.entries.set(b.id, e);
      } else if (e.key !== key) {
        e.mesh.geometry.dispose();
        e.mesh.geometry = createBoardGeometry(b, opts);
        e.overlay.geometry = e.mesh.geometry;
        e.lines.geometry.dispose();
        e.lines.geometry = edgesOf(e.mesh.geometry, b);
        e.key = key;
      }
      this.bindMaterials(e, b);
      this.applyTransform(e.mesh, b);
      const sel = selected.has(b.id);
      e.overlay.visible = sel;
      e.lines.material = sel ? this.lineSel : this.lineMat;
      e.lines.renderOrder = sel ? 10 : 0;
      e.mesh.name = b.name;
    }
    for (const [id, e] of this.entries) {
      if (seen.has(id)) continue;
      this.group.remove(e.mesh);
      this.unbind(e);
      e.mesh.geometry.dispose();
      e.lines.geometry.dispose();
      this.entries.delete(id);
    }
  }

  /**
   * Force la reconstruction des matériaux qui utilisent `materialId` (matériau supprimé ou
   * modifié) : les références sont rendues tout de suite, la prochaine `sync` en reprend.
   */
  invalidateMaterial(materialId: string): void {
    for (const e of this.entries.values()) {
      if (e.mainKey === materialId || e.edgeKey === materialId) this.unbind(e);
    }
  }

  /** Mise à jour rapide des transformations seulement (pendant un glisser). */
  updateTransforms(boards: Board[]): void {
    for (const b of boards) {
      const e = this.entries.get(b.id);
      if (e) this.applyTransform(e.mesh, b);
    }
  }

  meshes(): THREE.Mesh[] {
    return [...this.entries.values()].map((e) => e.mesh);
  }

  private bindMaterials(e: Entry, b: Board): void {
    const mainKey = this.resolver.keyOf(b.materialId);
    // Matériau de chant absent ou introuvable : les chants reprennent le matériau principal.
    const edgeKey = this.resolver.keyOf(b.edgeMaterialId) ?? mainKey;
    if (e.bound && mainKey === e.mainKey && edgeKey === e.edgeKey) return;
    this.unbind(e);
    const main = this.resolver.acquire(mainKey, 'main');
    const edge = this.resolver.acquire(edgeKey, 'edge');
    e.mesh.material = [main, edge];
    e.mainKey = mainKey;
    e.edgeKey = edgeKey;
    e.bound = true;
  }

  private unbind(e: Entry): void {
    if (!e.bound) return;
    this.resolver.release(e.mainKey);
    this.resolver.release(e.edgeKey);
    e.mesh.material = [this.resolver.defaultFace, this.resolver.defaultEdge];
    e.mainKey = null;
    e.edgeKey = null;
    e.bound = false;
  }

  private applyTransform(mesh: THREE.Mesh, b: Board): void {
    mesh.position.set(b.position[0], b.position[1], b.position[2]);
    mesh.rotation.set(b.rotation[0] * DEG, b.rotation[1] * DEG, b.rotation[2] * DEG, 'XYZ');
    mesh.updateMatrixWorld();
  }
}
