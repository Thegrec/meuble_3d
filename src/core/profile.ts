/**
 * Profils d'arêtes (pur, testé) : quart de rond ou chanfrein à 45° sur n'importe laquelle des
 * 12 arêtes d'une planche (index de `boardEdges`, src/core/edges.ts).
 *
 * Géométrie : la planche profilée est le pavé coupé par des plans parallèles à chaque arête
 * profilée (1 plan pour un chanfrein, PROFILE_SEGMENTS facettes pour un quart de rond). Le pavé et
 * les coupes étant convexes, il suffit de découper le polyèdre convexe plan par plan.
 * Les faces d'origine gardent le mapping UV du pavé ; les coupes prennent le matériau de chant.
 */
import { ShapeUtils, Vector2 } from 'three';
import type { Axis, Vec3 } from './model';
import {
  HOLE_MARGIN, holeContour, holePlaneAxes, holesOverlap, insideConvex, isThrough, normalizeHoles, type BoardHole,
} from './holes';
import { grooveBox, grooveFits, normalizeGrooves, type BoardGroove } from './grooves';
import { csgSubtract, featureLines, type CsgPolygon, type CsgVertex } from './csg';
import { faceUvAxes, FACE_ORDER, isMainFace, MATERIAL_EDGE, MATERIAL_MAIN, type BoxGeometryData, type UvOptions } from './uv';

export type EdgeProfileType = 'round' | 'chamfer' | 'rabbet';

export interface EdgeProfile {
  /** Index de l'arête (0–11, ordre de boardEdges). */
  edge: number;
  type: EdgeProfileType;
  /**
   * Rayon du quart de rond, retrait du chanfrein sur chaque face, ou profondeur de la feuillure
   * (entaille en angle droit), mesurée dans le sens le plus mince des deux faces de l'arête.
   */
  size: number;
  /** Feuillure : largeur de l'entaille, dans l'autre sens (longueur du tenon). */
  width?: number;
}

export const PROFILE_SEGMENTS = 12;
export const PROFILE_TYPE_LABEL: Record<EdgeProfileType, string> = {
  round: 'quart de rond', chamfer: 'chanfrein 45°', rabbet: 'feuillure',
};

/**
 * Feuillure : axe de la profondeur (le plus mince des deux axes perpendiculaires à l'arête,
 * l'épaisseur sur une arête de face) et axe de la largeur (l'autre).
 */
export function rabbetAxes(size: Vec3, edge: number): { depthAxis: Axis; widthAxis: Axis } {
  const { o1, o2 } = edgeAxisInfo(edge);
  return size[o1] <= size[o2] ? { depthAxis: o1, widthAxis: o2 } : { depthAxis: o2, widthAxis: o1 };
}

/** Axe de l'arête, deux autres axes et signes du coin (même ordre que boardEdges). */
export function edgeAxisInfo(edge: number): { axis: Axis; o1: Axis; o2: Axis; s1: 1 | -1; s2: 1 | -1 } {
  const axis = Math.floor(edge / 4) as Axis;
  const [o1, o2] = ([0, 1, 2] as Axis[]).filter((a) => a !== axis) as [Axis, Axis];
  const [s1, s2] = ([[-1, -1], [1, -1], [-1, 1], [1, 1]] as const)[edge % 4];
  return { axis, o1, o2, s1, s2 };
}

/** Taille maximale d'un profil sur cette arête : la plus petite des deux faces qu'elle sépare. */
export function maxProfileSize(size: Vec3, edge: number): number {
  const { o1, o2 } = edgeAxisInfo(edge);
  return Math.min(size[o1], size[o2]);
}

/**
 * Liste de profils valide : arêtes entières 0–11, une seule entrée par arête (la dernière l'emporte),
 * tailles > 0 (bornées à maxProfileSize si `size` est donné), triée par arête.
 */
export function normalizeProfiles(raw: unknown, size?: Vec3): EdgeProfile[] {
  if (!Array.isArray(raw)) return [];
  const byEdge = new Map<number, EdgeProfile>();
  for (const p of raw.slice(0, 64)) {
    if (!p || typeof p !== 'object') continue;
    const { edge, type, size: s, width: w } = p as Record<string, unknown>;
    if (typeof edge !== 'number' || !Number.isInteger(edge) || edge < 0 || edge > 11) continue;
    if (type !== 'round' && type !== 'chamfer' && type !== 'rabbet') continue;
    if (typeof s !== 'number' || !Number.isFinite(s) || s <= 0) continue;
    const r3 = (x: number) => Math.round(x * 1000) / 1000;
    if (type === 'rabbet') {
      if (typeof w !== 'number' || !Number.isFinite(w) || w <= 0) continue;
      const ax = size ? rabbetAxes(size, edge) : null;
      byEdge.set(edge, {
        edge, type,
        size: r3(ax && size ? Math.min(s, size[ax.depthAxis]) : s),
        width: r3(ax && size ? Math.min(w, size[ax.widthAxis]) : w),
      });
      continue;
    }
    const clamped = size ? Math.min(s, maxProfileSize(size, edge)) : s;
    if (clamped <= 0) continue;
    byEdge.set(edge, { edge, type, size: r3(clamped) });
  }
  return [...byEdge.values()].sort((a, b) => a.edge - b.edge);
}

/** Pose ou retire le profil d'une arête (liste renvoyée, normalisée). `type` null = retirer. */
export function setProfile(
  list: EdgeProfile[] | undefined, edge: number, type: EdgeProfileType | null, size: number, width?: number,
): EdgeProfile[] {
  const rest = (list ?? []).filter((p) => p.edge !== edge);
  const entry: EdgeProfile | null = type ? (type === 'rabbet' ? { edge, type, size, width } : { edge, type, size }) : null;
  return normalizeProfiles(entry ? [...rest, entry] : rest);
}

/** Libellé d'un profil : « quart de rond 6 mm », « feuillure 6 × 30 mm ». */
export function profileLabel(p: Pick<EdgeProfile, 'type' | 'size' | 'width'>): string {
  const n = (x: number) => String(x).replace('.', ',');
  return p.type === 'rabbet'
    ? `${PROFILE_TYPE_LABEL.rabbet} ${n(p.size)} × ${n(p.width ?? 0)} mm`
    : `${PROFILE_TYPE_LABEL[p.type]} ${n(p.size)} mm`;
}

/** Texte court : « 2 arêtes : quart de rond 6 mm ×1, chanfrein 45° 3 mm ×1 ». */
export function describeProfiles(list: EdgeProfile[] | undefined): string {
  const ps = list ?? [];
  if (ps.length === 0) return 'aucune arête profilée';
  const counts = new Map<string, number>();
  for (const p of ps) {
    const k = profileLabel(p);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return `${ps.length} arête${ps.length > 1 ? 's' : ''} : ${[...counts].map(([k, n]) => `${k} ×${n}`).join(', ')}`;
}

// ------------------------------------------------------------------ géométrie

type Tag =
  | { kind: 'box'; face: number }
  | { kind: 'chamfer'; n: Vec3 }
  | { kind: 'round'; n: Vec3; o1: Axis; o2: Axis; c1: number; c2: number };

interface Face {
  pts: Vec3[];
  tag: Tag;
}

interface Cut {
  n: Vec3;
  d: number;
  tag: Tag;
}

const EPS = 1e-7;
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};

/** Plans de coupe (côté gardé : n·x ≤ d) d'un profil, en coordonnées locales. */
function cutsOf(size: Vec3, p: EdgeProfile, segments: number): Cut[] {
  const { o1, o2, s1, s2 } = edgeAxisInfo(p.edge);
  const h1 = size[o1] / 2;
  const h2 = size[o2] / 2;
  const r = Math.min(p.size, maxProfileSize(size, p.edge));
  const vec = (a: number, b: number): Vec3 => {
    const v: Vec3 = [0, 0, 0];
    v[o1] = a;
    v[o2] = b;
    return v;
  };
  if (p.type === 'chamfer') {
    const n = norm(vec(s1, s2));
    return [{ n, d: dot(n, vec(s1 * (h1 - r), s2 * h2)), tag: { kind: 'chamfer', n } }];
  }
  const c1 = s1 * (h1 - r);
  const c2 = s2 * (h2 - r);
  const cuts: Cut[] = [];
  for (let k = 0; k < segments; k++) {
    const tm = ((k + 0.5) / segments) * (Math.PI / 2);
    const t0 = (k / segments) * (Math.PI / 2);
    const n = vec(s1 * Math.cos(tm), s2 * Math.sin(tm));
    const p0 = vec(c1 + s1 * r * Math.cos(t0), c2 + s2 * r * Math.sin(t0));
    cuts.push({ n, d: dot(n, p0), tag: { kind: 'round', n, o1, o2, c1, c2 } });
  }
  return cuts;
}

/** Découpe un polyèdre convexe (liste de faces) par un plan ; ajoute la face de coupe. */
function clip(faces: Face[], cut: Cut): Face[] {
  const out: Face[] = [];
  const onPlane: Vec3[] = [];
  let cutSomething = false;
  for (const f of faces) {
    const pts: Vec3[] = [];
    const n = f.pts.length;
    for (let i = 0; i < n; i++) {
      const a = f.pts[i];
      const b = f.pts[(i + 1) % n];
      const da = dot(cut.n, a) - cut.d;
      const db = dot(cut.n, b) - cut.d;
      if (da <= EPS) pts.push(a);
      else cutSomething = true;
      if (Math.abs(da) <= EPS) onPlane.push(a);
      if ((da < -EPS && db > EPS) || (da > EPS && db < -EPS)) {
        const t = da / (da - db);
        const q: Vec3 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
        pts.push(q);
        onPlane.push(q);
      }
    }
    const clean = dedupe(pts);
    if (clean.length >= 3) out.push({ pts: clean, tag: f.tag });
  }
  if (!cutSomething) return faces;
  const cap = dedupe(onPlane);
  if (cap.length >= 3) out.push({ pts: orderAround(cap, cut.n), tag: cut.tag });
  return out;
}

function dedupe(pts: Vec3[]): Vec3[] {
  const res: Vec3[] = [];
  for (const p of pts) {
    if (!res.some((q) => Math.abs(q[0] - p[0]) < 1e-6 && Math.abs(q[1] - p[1]) < 1e-6 && Math.abs(q[2] - p[2]) < 1e-6)) res.push(p);
  }
  // Premier et dernier identiques (polygone fermé) : déjà filtré ci-dessus.
  return res;
}

/** Ordonne des points coplanaires (polygone convexe) autour de leur centre, sens direct selon n. */
function orderAround(pts: Vec3[], n: Vec3): Vec3[] {
  const c: Vec3 = [0, 0, 0];
  for (const p of pts) { c[0] += p[0] / pts.length; c[1] += p[1] / pts.length; c[2] += p[2] / pts.length; }
  const ref = Math.abs(n[0]) < 0.9 ? [1, 0, 0] as Vec3 : [0, 1, 0] as Vec3;
  const e1 = norm(cross(n, ref));
  const e2 = cross(n, e1);
  return [...pts].sort((a, b) => {
    const da = sub(a, c);
    const db = sub(b, c);
    return Math.atan2(dot(da, e2), dot(da, e1)) - Math.atan2(dot(db, e2), dot(db, e1));
  });
}

/** Faces du pavé profilé (polyèdre convexe), en coordonnées locales centrées. */
function convexFaces(size: Vec3, profiles: EdgeProfile[], segments: number): Face[] {
  const half: Vec3 = [size[0] / 2, size[1] / 2, size[2] / 2];
  let faces: Face[] = FACE_ORDER.map(([axis, sign], face) => {
    const [a, b] = ([0, 1, 2] as Axis[]).filter((x) => x !== axis);
    const pts = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([ca, cb]) => {
      const p: Vec3 = [0, 0, 0];
      p[axis] = sign * half[axis];
      p[a] = ca * half[a];
      p[b] = cb * half[b];
      return p;
    });
    return { pts, tag: { kind: 'box', face } as Tag };
  });
  for (const p of normalizeProfiles(profiles, size)) {
    if (p.type === 'rabbet') continue; // entaille non convexe : soustraite ensuite (csgSubtract)
    for (const c of cutsOf(size, p, segments)) faces = clip(faces, c);
  }
  return faces;
}

/** Polygone 2D (axes du plan) de la face d'origine normale à `axis`, côté `side` (null si coupée entièrement). */
function facePolygon2D(faces: Face[], axis: Axis, side: 1 | -1): [number, number][] | null {
  const idx = FACE_ORDER.findIndex(([a, s]) => a === axis && s === side);
  const f = faces.find((x) => x.tag.kind === 'box' && x.tag.face === idx);
  if (!f) return null;
  const [o1, o2] = holePlaneAxes(axis);
  return f.pts.map((p) => [p[o1], p[o2]] as [number, number]);
}

function fitsIn(faces: Face[], size: Vec3, hole: BoardHole, others: BoardHole[]): boolean {
  const contour = holeContour(hole, size);
  // Le trou doit tomber dans la face plane de chaque côté (planche convexe : tout le perçage est dans la matière).
  for (const side of [1, -1] as const) {
    const poly = facePolygon2D(faces, hole.axis, side);
    if (!poly || !contour.every((p) => insideConvex(p, poly, HOLE_MARGIN))) return false;
  }
  return !others.some((o) => holesOverlap(o, hole, size));
}

/**
 * Le trou tient-il dans la planche (faces planes, profils compris) sans chevaucher les `others` ?
 * Un trou qui ne tient pas est ignoré par la géométrie.
 */
export function holeFits(size: Vec3, profiles: EdgeProfile[] | undefined, hole: BoardHole, others: BoardHole[] = []): boolean {
  return fitsIn(convexFaces(size, profiles ?? [], PROFILE_SEGMENTS), size, hole, others);
}

/** Trous retenus, dans l'ordre : chacun doit tenir dans la planche sans chevaucher un trou retenu avant lui. */
export function acceptedHoles(size: Vec3, profiles: EdgeProfile[] | undefined, holes: BoardHole[] | undefined): BoardHole[] {
  const faces = convexFaces(size, profiles ?? [], PROFILE_SEGMENTS);
  const ok: BoardHole[] = [];
  for (const h of normalizeHoles(holes, size)) if (fitsIn(faces, size, h, ok)) ok.push(h);
  return ok;
}

/**
 * Géométrie d'un pavé aux arêtes profilées et percé. Mêmes conventions que buildBoxGeometryData
 * (UV en mm, groupe 0 = faces principales, groupe 1 = chants, coupes et intérieur des trous).
 * Sans profil ni trou : le pavé simple.
 */
export function buildProfiledGeometryData(
  size: Vec3, profiles: EdgeProfile[], opts: UvOptions = {}, segments = PROFILE_SEGMENTS, holes: BoardHole[] = [],
  grooves: BoardGroove[] = [],
): BoxGeometryData {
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

  const faces = convexFaces(size, profiles, segments);
  const kept = (() => {
    const ok: BoardHole[] = [];
    for (const h of normalizeHoles(holes, size)) if (fitsIn(faces, size, h, ok)) ok.push(h);
    return ok;
  })();

  const faceAxes = FACE_ORDER.map(([axis]) => faceUvAxes(size, grain, axis));
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const mainIdx: number[] = [];
  const edgeIdx: number[] = [];

  /** UV plane : projection sur le plan normal à `uvAxis` (réglages des faces ou des chants). */
  const planarUv = (p: Vec3, uvAxis: Axis, main: boolean): [number, number] => {
    const { u, v } = faceUvAxes(size, grain, uvAxis);
    const scale = main ? mainScale : edgeScale;
    const tu = (p[u] + half[u] + ou) / scale;
    const tv = (p[v] + half[v] + ov) / scale;
    return (main ? mainRot : edgeRot) === 90 ? [tv, tu] : [tu, tv];
  };

  /** Ajoute des sommets et des triangles, chaque triangle orienté selon `faceN`. */
  const emit = (pts: Vec3[], tris: number[][], faceN: Vec3, main: boolean, normalOf: (p: Vec3, i: number) => Vec3, uvOf: (p: Vec3, i: number) => [number, number]) => {
    const base = positions.length / 3;
    pts.forEach((p, i) => {
      positions.push(p[0], p[1], p[2]);
      const n = normalOf(p, i);
      normals.push(n[0], n[1], n[2]);
      uvs.push(...uvOf(p, i));
    });
    const target = main ? mainIdx : edgeIdx;
    for (const [a, b, c] of tris) {
      const tn = cross(sub(pts[b], pts[a]), sub(pts[c], pts[a]));
      if (dot(tn, faceN) >= 0) target.push(base + a, base + b, base + c);
      else target.push(base + a, base + c, base + b);
    }
  };
  const fan = (n: number) => Array.from({ length: Math.max(0, n - 2) }, (_, i) => [0, i + 1, i + 2]);

  for (const f of faces) {
    let faceN: Vec3;
    let uvAxis: Axis;
    let main = false;
    if (f.tag.kind === 'box') {
      const [axis, sign] = FACE_ORDER[f.tag.face];
      faceN = [0, 0, 0];
      faceN[axis] = sign;
      uvAxis = axis;
      main = isMainFace(size, axis);
      // Face percée : triangulation du polygone avec les contours des trous qui y débouchent.
      const opening = kept.filter((h) => h.axis === axis && (isThrough(h, size) || h.side === sign));
      if (opening.length) {
        const [o1, o2] = holePlaneAxes(axis);
        const outer = f.pts.map((p) => new Vector2(p[o1], p[o2]));
        const inner = opening.map((h) => holeContour(h, size).map(([x, y]) => new Vector2(x, y)));
        const tris = ShapeUtils.triangulateShape(outer, inner);
        const flat = [...outer, ...inner.flat()];
        const pts = flat.map((q) => {
          const p: Vec3 = [0, 0, 0];
          p[axis] = sign * half[axis];
          p[o1] = q.x;
          p[o2] = q.y;
          return p;
        });
        const n = faceN;
        emit(pts, tris, n, main, () => n, (p) => planarUv(p, axis, main));
        continue;
      }
    } else {
      faceN = f.tag.n;
      // Projection UV sur le plan de l'axe dominant de la normale (à égalité : celui qui n'est pas l'épaisseur).
      const order = ([0, 1, 2] as Axis[]).sort((a, b) => Math.abs(faceN[b]) - Math.abs(faceN[a]));
      uvAxis = Math.abs(Math.abs(faceN[order[0]]) - Math.abs(faceN[order[1]])) < 1e-6 && isMainFace(size, order[0]) ? order[1] : order[0];
    }
    const tag = f.tag;
    const n = faceN;
    const ax = uvAxis;
    const isMain = main;
    emit(f.pts, fan(f.pts.length), n, isMain, (p) => {
      if (tag.kind !== 'round') return n;
      const r: Vec3 = [0, 0, 0];
      r[tag.o1] = p[tag.o1] - tag.c1;
      r[tag.o2] = p[tag.o2] - tag.c2;
      const vn = norm(r);
      return dot(vn, n) < 0.5 ? n : vn;
    }, (p) => planarUv(p, ax, isMain));
  }

  // Intérieur des trous : parois (et fond d'un trou borgne), matériau de chant.
  for (const h of kept) {
    const A = h.axis;
    const [o1, o2] = holePlaneAxes(A);
    const contour = holeContour(h, size);
    const cx = h.center[0] - half[o1];
    const cy = h.center[1] - half[o2];
    const through = isThrough(h, size);
    const z0 = through ? -half[A] : h.side * (half[A] - (h.depth as number));
    const z1 = through ? half[A] : h.side * half[A];
    const at = (q: [number, number], z: number): Vec3 => {
      const p: Vec3 = [0, 0, 0];
      p[A] = z;
      p[o1] = q[0];
      p[o2] = q[1];
      return p;
    };
    const inward = (q: [number, number]): Vec3 => {
      const v: Vec3 = [0, 0, 0];
      v[o1] = cx - q[0];
      v[o2] = cy - q[1];
      return norm(v);
    };
    let arc = 0;
    for (let i = 0; i < contour.length; i++) {
      const a = contour[i];
      const b = contour[(i + 1) % contour.length];
      const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      // Normale de la paroi : perpendiculaire au segment, vers le centre du trou.
      const perp: Vec3 = [0, 0, 0];
      perp[o1] = b[1] - a[1];
      perp[o2] = -(b[0] - a[0]);
      const toC = inward(mid);
      const wallN = norm(dot(perp, toC) >= 0 ? perp : [-perp[0], -perp[1], -perp[2]]);
      const pts = [at(a, z0), at(b, z0), at(b, z1), at(a, z1)];
      const us = [arc, arc + segLen, arc + segLen, arc];
      arc += segLen;
      if (h.shape === 'round') {
        const na = inward(a);
        const nb = inward(b);
        const rot = edgeRot === 90;
        emit(pts, [[0, 1, 2], [0, 2, 3]], wallN, false, (_p, i) => (i === 0 || i === 3 ? na : nb), (p, i) => {
          const tu = (us[i] + ou) / edgeScale;
          const tv = (p[A] + half[A] + ov) / edgeScale;
          return rot ? [tv, tu] : [tu, tv];
        });
      } else {
        const wallAxis = (Math.abs(wallN[o1]) >= Math.abs(wallN[o2]) ? o1 : o2) as Axis;
        emit(pts, [[0, 1, 2], [0, 2, 3]], wallN, false, () => wallN, (p) => planarUv(p, wallAxis, false));
      }
    }
    if (!through) {
      const bottomN: Vec3 = [0, 0, 0];
      bottomN[A] = h.side;
      const pts = contour.map((q) => at(q, z0));
      emit(pts, fan(pts.length), bottomN, false, () => bottomN, (p) => planarUv(p, A, false));
    }
  }

  const boxes = [
    ...normalizeProfiles(profiles, size).filter((p) => p.type === 'rabbet').map((r) => rabbetBounds(size, r)),
    ...normalizeGrooves(grooves).filter((g) => grooveFits(size, g)).map((g) => grooveBox(size, g)),
  ];
  if (boxes.length) {
    // Feuillures et rainures : soustraction de boîtes (BSP) du solide déjà profilé et percé.
    const vert = (i: number): CsgVertex => ({
      p: [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]],
      n: [normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]],
      uv: [uvs[i * 2], uvs[i * 2 + 1]],
    });
    let solid: CsgPolygon[] = [];
    for (const [list, mat] of [[mainIdx, MATERIAL_MAIN], [edgeIdx, MATERIAL_EDGE]] as const) {
      for (let t = 0; t < list.length; t += 3) solid.push({ verts: [vert(list[t]), vert(list[t + 1]), vert(list[t + 2])], mat });
    }
    for (const box of boxes) solid = csgSubtract(solid, boxPolygons(box, planarUv));
    return fromPolygons(solid, faceAxes);
  }

  const indices = [...mainIdx, ...edgeIdx];
  const groups = [];
  if (mainIdx.length) groups.push({ start: 0, count: mainIdx.length, materialIndex: MATERIAL_MAIN });
  if (edgeIdx.length) groups.push({ start: mainIdx.length, count: edgeIdx.length, materialIndex: MATERIAL_EDGE });
  return { positions, normals, uvs, indices, groups, faceAxes };
}

/** Boîte retirée par une feuillure (dépasse de 1 mm à l'extérieur pour éviter les faces confondues). */
function rabbetBounds(size: Vec3, r: EdgeProfile): { min: Vec3; max: Vec3 } {
  const { axis, o1, o2, s1, s2 } = edgeAxisInfo(r.edge);
  const { depthAxis } = rabbetAxes(size, r.edge);
  const half: Vec3 = [size[0] / 2, size[1] / 2, size[2] / 2];
  const cut = (ax: Axis) => (ax === depthAxis ? r.size : r.width ?? 0);
  const min: Vec3 = [0, 0, 0];
  const max: Vec3 = [0, 0, 0];
  min[axis] = -half[axis] - 1;
  max[axis] = half[axis] + 1;
  for (const [ax, s] of [[o1, s1], [o2, s2]] as const) {
    const inner = s * (half[ax] - cut(ax));
    const outer = s * (half[ax] + 1);
    min[ax] = Math.min(inner, outer);
    max[ax] = Math.max(inner, outer);
  }
  return { min, max };
}

/** Polygones d'une boîte (normales extérieures), en matériau de chant, UV planes. */
function boxPolygons(
  { min, max }: { min: Vec3; max: Vec3 }, planarUv: (p: Vec3, axis: Axis, main: boolean) => [number, number],
): CsgPolygon[] {
  const polys: CsgPolygon[] = [];
  for (const [ax, sign] of FACE_ORDER) {
    const [a, b] = ([0, 1, 2] as Axis[]).filter((x) => x !== ax);
    const n: Vec3 = [0, 0, 0];
    n[ax] = sign;
    const pts = ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).map(([ca, cb]) => {
      const p: Vec3 = [0, 0, 0];
      p[ax] = sign > 0 ? max[ax] : min[ax];
      p[a] = ca ? max[a] : min[a];
      p[b] = cb ? max[b] : min[b];
      return p;
    });
    // Sens direct vu de l'extérieur.
    const e1 = sub(pts[1], pts[0]);
    const e2 = sub(pts[2], pts[0]);
    const ordered = dot(cross(e1, e2), n) > 0 ? pts : [...pts].reverse();
    polys.push({ verts: ordered.map((p) => ({ p, n, uv: planarUv(p, ax, false) })), mat: MATERIAL_EDGE });
  }
  return polys;
}

/** Données de géométrie depuis des polygones convexes (éventail), groupées par matériau, avec leurs traits. */
function fromPolygons(polys: CsgPolygon[], faceAxes: BoxGeometryData['faceAxes']): BoxGeometryData {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const byMat: [number[], number[]] = [[], []];
  for (const poly of polys) {
    const base = positions.length / 3;
    for (const v of poly.verts) {
      positions.push(...v.p);
      const l = Math.hypot(v.n[0], v.n[1], v.n[2]) || 1;
      normals.push(v.n[0] / l, v.n[1] / l, v.n[2] / l);
      uvs.push(v.uv[0], v.uv[1]);
    }
    const target = byMat[poly.mat === MATERIAL_MAIN ? 0 : 1];
    for (let i = 1; i + 1 < poly.verts.length; i++) target.push(base, base + i, base + i + 1);
  }
  const indices = [...byMat[0], ...byMat[1]];
  const groups = [];
  if (byMat[0].length) groups.push({ start: 0, count: byMat[0].length, materialIndex: MATERIAL_MAIN });
  if (byMat[1].length) groups.push({ start: byMat[0].length, count: byMat[1].length, materialIndex: MATERIAL_EDGE });
  return { positions, normals, uvs, indices, groups, faceAxes, lines: featureLines(polys) };
}
