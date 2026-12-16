/**
 * Géométrie de pavé et mapping UV en mm (pur, sans three).
 * Produit des tableaux prêts à être chargés dans une BufferGeometry :
 * 6 faces, 6 groupes, dans l'ordre +X, -X, +Y, -Y, +Z, -Z ; 4 sommets et 6 indices par face.
 *
 * UV = (coordonnée en mm depuis le coin minimum du pavé + décalage en mm) / texScaleMm.
 * Sur chaque face, l'axe du fil (s'il est dans le plan de la face) est porté par V, l'autre axe par U.
 * Si l'axe du fil est normal à la face (bois de bout), V = axe de l'épaisseur.
 * Si le fil de l'image est horizontal (`textureGrain` = 90), U et V sont permutés à la sortie,
 * pour que le fil de l'image suive toujours le fil de la planche.
 */
import { grainAxis, thicknessAxis, type Axis, type Vec3 } from './model';

/** Index de matériau des groupes : 0 = faces principales, 1 = chants. */
export const MATERIAL_MAIN = 0;
export const MATERIAL_EDGE = 1;

export interface BoxGroup {
  start: number;
  count: number;
  materialIndex: number;
}

export interface BoxGeometryData {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
  groups: BoxGroup[];
  /** Pour chaque face (ordre +X,-X,+Y,-Y,+Z,-Z) : axe porté par U et par V. */
  faceAxes: { u: Axis; v: Axis }[];
  /** Traits des arêtes vives, déjà calculés (géométrie issue d'une soustraction) : [x1,y1,z1,x2,y2,z2, …]. */
  lines?: number[];
}

export interface UvOptions {
  grain?: 0 | 90;
  /** Taille en mm couverte par une répétition de texture (défaut 1000). */
  texScaleMm?: number;
  /** Décalage en mm : [travers du fil (U), le long du fil (V)]. */
  texOffset?: [number, number];
  /** Sens du fil dans l'image du matériau principal (0 = vertical, 90 = horizontal). */
  textureGrain?: 0 | 90;
  /** Réglages propres aux chants (matériau de chant différent) ; à défaut, ceux des faces. */
  edge?: { texScaleMm?: number; textureGrain?: 0 | 90 };
}

/** Ordre des faces : [axe normal, signe]. */
export const FACE_ORDER: ReadonlyArray<readonly [Axis, 1 | -1]> = [
  [0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1],
];

/** Axes (U, V) d'une face de normale `normalAxis` pour une planche donnée. */
export function faceUvAxes(size: Vec3, grain: 0 | 90, normalAxis: Axis): { u: Axis; v: Axis } {
  const g = grainAxis(size, grain);
  const t = thicknessAxis(size);
  const inPlane = ([0, 1, 2] as Axis[]).filter((a) => a !== normalAxis) as [Axis, Axis];
  let v: Axis;
  if (g !== normalAxis) v = g;
  else v = t !== normalAxis ? t : inPlane[1];
  const u = inPlane[0] === v ? inPlane[1] : inPlane[0];
  return { u, v };
}

/** Une face est-elle une face principale (normale à l'axe de l'épaisseur) ? */
export function isMainFace(size: Vec3, normalAxis: Axis): boolean {
  return thicknessAxis(size) === normalAxis;
}

export function buildBoxGeometryData(size: Vec3, opts: UvOptions = {}): BoxGeometryData {
  const grain = opts.grain ?? 0;
  const validScale = (s: number | undefined, fallback: number) => (s && s > 0 && Number.isFinite(s) ? s : fallback);
  const mainScale = validScale(opts.texScaleMm, 1000);
  const mainRot = opts.textureGrain ?? 0;
  const edgeScale = validScale(opts.edge?.texScaleMm, mainScale);
  const edgeRot = opts.edge?.textureGrain ?? mainRot;
  const finite = (x: number | undefined) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
  const ou = finite(opts.texOffset?.[0]);
  const ov = finite(opts.texOffset?.[1]);
  const half: Vec3 = [size[0] / 2, size[1] / 2, size[2] / 2];

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const groups: BoxGroup[] = [];
  const faceAxes: { u: Axis; v: Axis }[] = [];

  FACE_ORDER.forEach(([n, sign], faceIndex) => {
    const { u, v } = faceUvAxes(size, grain, n);
    faceAxes.push({ u, v });
    const main = isMainFace(size, n);
    const scale = main ? mainScale : edgeScale;
    const swap = (main ? mainRot : edgeRot) === 90;
    const base = positions.length / 3;
    // 4 coins dans le plan (u, v) : (0,0) (1,0) (1,1) (0,1)
    const corners: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const [cu, cv] of corners) {
      const p: Vec3 = [0, 0, 0];
      p[n] = sign * half[n];
      p[u] = cu * half[u];
      p[v] = cv * half[v];
      positions.push(p[0], p[1], p[2]);
      const nn: Vec3 = [0, 0, 0];
      nn[n] = sign;
      normals.push(nn[0], nn[1], nn[2]);
      const tu = (p[u] + half[u] + ou) / scale;
      const tv = (p[v] + half[v] + ov) / scale;
      if (swap) uvs.push(tv, tu);
      else uvs.push(tu, tv);
    }
    // Sens de l'enroulement : (eu × ev) doit pointer selon la normale extérieure.
    const eu: Vec3 = [0, 0, 0]; eu[u] = 1;
    const ev: Vec3 = [0, 0, 0]; ev[v] = 1;
    const cross: Vec3 = [
      eu[1] * ev[2] - eu[2] * ev[1],
      eu[2] * ev[0] - eu[0] * ev[2],
      eu[0] * ev[1] - eu[1] * ev[0],
    ];
    const ccw = cross[n] * sign > 0;
    if (ccw) indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    groups.push({ start: faceIndex * 6, count: 6, materialIndex: main ? MATERIAL_MAIN : MATERIAL_EDGE });
  });

  return { positions, normals, uvs, indices, groups, faceAxes };
}

/** Nombre de facettes du pourtour d'un cylindre. */
export const CYLINDER_SEGMENTS = 48;

/**
 * Cylindre ou cône d'axe Y (pied tourné), centré sur l'origine.
 * - Haut (y = +h/2) : ellipse de diamètres size[0] (X) × size[2] (Z) ; bas : mêmes diamètres × `taper`.
 * - Groupes : 0 = pourtour (matériau principal), 1 = bouts haut puis bas (matériau de chant, bois de bout).
 * - Pourtour : le fil suit toujours la hauteur (V = y en mm, U = longueur d'arc moyenne en mm) ; `grain`
 *   est ignoré. Bouts : projection plane X/Z. Échelle, décalage et sens d'image comme pour un pavé.
 * `faceAxes` est vide (pas de faces planes).
 */
export function buildCylinderGeometryData(size: Vec3, taper: number, opts: UvOptions = {}, segments = CYLINDER_SEGMENTS): BoxGeometryData {
  const validScale = (s: number | undefined, fallback: number) => (s && s > 0 && Number.isFinite(s) ? s : fallback);
  const mainScale = validScale(opts.texScaleMm, 1000);
  const mainSwap = (opts.textureGrain ?? 0) === 90;
  const edgeScale = validScale(opts.edge?.texScaleMm, mainScale);
  const edgeSwap = (opts.edge?.textureGrain ?? opts.textureGrain ?? 0) === 90;
  const finite = (x: number | undefined) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
  const ou = finite(opts.texOffset?.[0]);
  const ov = finite(opts.texOffset?.[1]);
  const t = Number.isFinite(taper) ? Math.min(1, Math.max(0.01, taper)) : 1;
  const n = Math.max(3, Math.floor(segments));
  const h = size[1];
  const top = { rx: size[0] / 2, rz: size[2] / 2, y: h / 2 };
  const bot = { rx: (size[0] / 2) * t, rz: (size[2] / 2) * t, y: -h / 2 };
  // Rayon moyen (pour la longueur d'arc des UV) et pente du flanc (pour les normales).
  const rTop = (top.rx + top.rz) / 2;
  const rBot = (bot.rx + bot.rz) / 2;
  const rMid = (rTop + rBot) / 2;
  const slope = h > 0 ? (rTop - rBot) / h : 0;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const groups: BoxGroup[] = [];
  const pushUv = (u: number, v: number, scale: number, swap: boolean) => {
    const tu = (u + ou) / scale;
    const tv = (v + ov) / scale;
    if (swap) uvs.push(tv, tu);
    else uvs.push(tu, tv);
  };

  // Pourtour : n + 1 colonnes (la couture est dupliquée pour des UV continus).
  for (let i = 0; i <= n; i++) {
    const a = (2 * Math.PI * i) / n;
    const c = Math.cos(a);
    const s = Math.sin(a);
    // Normale horizontale de l'ellipse, puis inclinaison du cône.
    let nx = top.rx > 0 ? c / top.rx : c;
    let nz = top.rz > 0 ? s / top.rz : s;
    const len = Math.hypot(nx, nz) || 1;
    nx /= len;
    nz /= len;
    const nl = Math.hypot(1, slope);
    for (const ring of [bot, top]) {
      positions.push(ring.rx * c, ring.y, ring.rz * s);
      normals.push(nx / nl, slope / nl, nz / nl);
      pushUv(a * rMid, ring.y + h / 2, mainScale, mainSwap);
    }
  }
  for (let i = 0; i < n; i++) {
    const a = 2 * i; // bas i
    const b = 2 * (i + 1); // bas i + 1
    const c = b + 1; // haut i + 1
    const d = a + 1; // haut i
    indices.push(a, c, b, a, d, c);
  }
  groups.push({ start: 0, count: indices.length, materialIndex: MATERIAL_MAIN });

  // Bouts : un éventail par extrémité.
  const capStart = indices.length;
  for (const [ring, sign] of [[top, 1], [bot, -1]] as const) {
    const center = positions.length / 3;
    positions.push(0, ring.y, 0);
    normals.push(0, sign, 0);
    pushUv(top.rx, top.rz, edgeScale, edgeSwap);
    for (let i = 0; i <= n; i++) {
      const a = (2 * Math.PI * i) / n;
      const x = ring.rx * Math.cos(a);
      const z = ring.rz * Math.sin(a);
      positions.push(x, ring.y, z);
      normals.push(0, sign, 0);
      pushUv(x + top.rx, z + top.rz, edgeScale, edgeSwap);
    }
    for (let i = 0; i < n; i++) {
      const p = center + 1 + i;
      if (sign > 0) indices.push(center, p + 1, p);
      else indices.push(center, p, p + 1);
    }
  }
  groups.push({ start: capStart, count: indices.length - capStart, materialIndex: MATERIAL_EDGE });

  return { positions, normals, uvs, indices, groups, faceAxes: [] };
}
