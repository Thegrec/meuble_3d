/**
 * Trous dans les planches (pur, testé) : rond (Ø) ou carré / rectangulaire, traversant ou borgne,
 * percé perpendiculairement à une face de la planche (axe local `axis`, entrée côté `side`).
 * La géométrie est construite par buildProfiledGeometryData (src/core/profile.ts).
 */
import { AXIS_NAMES, type Axis, type Vec3 } from './model';

export type HoleShape = 'round' | 'square';
export type HoleJoint = 'dowel' | 'biscuit' | 'hinge' | 'plate' | 'handle';
const JOINTS: readonly string[] = ['dowel', 'biscuit', 'hinge', 'plate', 'handle'];

export interface BoardHole {
  shape: HoleShape;
  /** Axe local traversé par le trou (perpendiculaire à la face percée). */
  axis: Axis;
  /** Face d'entrée : +1 ou −1 le long de l'axe (utile pour un trou borgne). */
  side: 1 | -1;
  /** Centre, en mm depuis le bord minimum de la planche, le long des deux autres axes (ordre croissant). */
  center: [number, number];
  /** Rond : [Ø, Ø] ; carré / rectangle : côtés le long des deux autres axes. */
  size: [number, number];
  /** Profondeur en mm ; null = traversant. */
  depth: number | null;
  /**
   * Perçage de quincaillerie : tourillon ou rainure de lamello (src/core/joinery.ts), boîtier de
   * charnière Ø35 ou embase de charnière (src/core/doors.ts).
   */
  joint?: HoleJoint;
}

export const HOLE_SEGMENTS = 48;
export const MAX_HOLES = 64;
/** Matière minimale gardée entre un trou et le bord de la face, ou entre deux trous (mm). */
export const HOLE_MARGIN = 0.5;

/** Les deux axes du plan de la face percée (ordre croissant). */
export function holePlaneAxes(axis: Axis): [Axis, Axis] {
  return ([0, 1, 2] as Axis[]).filter((a) => a !== axis) as [Axis, Axis];
}

/** Un trou est-il traversant (profondeur absente ou ≥ l'épaisseur traversée) ? */
export function isThrough(h: BoardHole, size: Vec3): boolean {
  return h.depth === null || h.depth >= size[h.axis] - 1e-9;
}

/** Contour du trou dans le plan (o1, o2), coordonnées centrées sur la planche, sens direct. */
export function holeContour(h: BoardHole, size: Vec3, segments = HOLE_SEGMENTS): [number, number][] {
  const [o1, o2] = holePlaneAxes(h.axis);
  const c1 = h.center[0] - size[o1] / 2;
  const c2 = h.center[1] - size[o2] / 2;
  const r1 = h.size[0] / 2;
  const r2 = h.size[1] / 2;
  if (h.shape === 'square') return [[c1 - r1, c2 - r2], [c1 + r1, c2 - r2], [c1 + r1, c2 + r2], [c1 - r1, c2 + r2]];
  const pts: [number, number][] = [];
  for (let k = 0; k < segments; k++) {
    const t = (k / segments) * Math.PI * 2;
    pts.push([c1 + r1 * Math.cos(t), c2 + r2 * Math.sin(t)]);
  }
  return pts;
}

const fin = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** Liste de trous valide (formes, axes, tailles > 0 ; profondeur ≥ épaisseur → traversant). */
export function normalizeHoles(raw: unknown, size?: Vec3): BoardHole[] {
  if (!Array.isArray(raw)) return [];
  const out: BoardHole[] = [];
  for (const x of raw.slice(0, MAX_HOLES)) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    if (o.shape !== 'round' && o.shape !== 'square') continue;
    if (o.axis !== 0 && o.axis !== 1 && o.axis !== 2) continue;
    const c = o.center as unknown[];
    const s = o.size as unknown[];
    if (!Array.isArray(c) || !fin(c[0]) || !fin(c[1])) continue;
    if (!Array.isArray(s) || !fin(s[0]) || !fin(s[1]) || s[0] <= 0 || s[1] <= 0) continue;
    let depth: number | null = null;
    if (o.depth !== null && o.depth !== undefined) {
      if (!fin(o.depth) || o.depth <= 0) continue;
      depth = r3(o.depth);
    }
    const hole: BoardHole = {
      shape: o.shape,
      axis: o.axis,
      side: o.side === -1 ? -1 : 1,
      center: [r3(c[0]), r3(c[1])],
      size: o.shape === 'round' ? [r3(s[0]), r3(s[0])] : [r3(s[0]), r3(s[1])],
      depth,
    };
    if (typeof o.joint === 'string' && JOINTS.includes(o.joint)) hole.joint = o.joint as HoleJoint;
    if (size && isThrough(hole, size)) hole.depth = null;
    out.push(hole);
  }
  return out;
}

/** Texte court : « rond Ø35, prof. 13 mm » / « carré 40 × 40, traversant ». */
export function describeHole(h: BoardHole): string {
  const n = (x: number) => String(x).replace('.', ',');
  const shape = h.joint === 'hinge' ? `boîtier de charnière Ø${n(h.size[0])}`
    : h.joint === 'plate' ? `embase de charnière Ø${n(h.size[0])}`
    : h.joint === 'handle' ? `vis de poignée Ø${n(h.size[0])}`
    : h.joint === 'dowel' ? `tourillon Ø${n(h.size[0])}`
    : h.joint === 'biscuit' ? `lamello ${n(Math.max(h.size[0], h.size[1]))} × ${n(Math.min(h.size[0], h.size[1]))}`
    : h.shape === 'round' ? `rond Ø${n(h.size[0])}` : `carré ${n(h.size[0])} × ${n(h.size[1])}`;
  return `${shape}, ${h.depth === null ? 'traversant' : `prof. ${n(h.depth)} mm`}`;
}

/** Nom de la face percée : « face +Y », « face −X ». */
export function holeFaceName(h: BoardHole): string {
  return `face ${h.side > 0 ? '+' : '−'}${AXIS_NAMES[h.axis]}`;
}

/** Point strictement à l'intérieur d'un polygone convexe (2D, n'importe quel sens), avec marge. */
export function insideConvex(p: [number, number], poly: [number, number][], margin = 0): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const l = Math.hypot(ex, ey);
    if (l < 1e-9) continue;
    const c = (ex * (p[1] - a[1]) - ey * (p[0] - a[0])) / l;
    if (Math.abs(c) <= margin) return false;
    const s = Math.sign(c);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/** Boîte 3D (coordonnées centrées) occupée par un trou. */
export function holeBox(h: BoardHole, size: Vec3): { min: Vec3; max: Vec3 } {
  const [o1, o2] = holePlaneAxes(h.axis);
  const min: Vec3 = [0, 0, 0];
  const max: Vec3 = [0, 0, 0];
  for (const [k, ax] of [[0, o1], [1, o2]] as const) {
    const c = h.center[k] - size[ax] / 2;
    min[ax] = c - h.size[k] / 2;
    max[ax] = c + h.size[k] / 2;
  }
  const half = size[h.axis] / 2;
  if (isThrough(h, size)) { min[h.axis] = -half; max[h.axis] = half; }
  else if (h.side > 0) { min[h.axis] = half - (h.depth as number); max[h.axis] = half; }
  else { min[h.axis] = -half; max[h.axis] = -half + (h.depth as number); }
  return { min, max };
}

/** Deux trous se touchent-ils ou se recouvrent-ils (boîtes 3D, marge comprise) ? */
export function holesOverlap(a: BoardHole, b: BoardHole, size: Vec3): boolean {
  const A = holeBox(a, size);
  const B = holeBox(b, size);
  return [0, 1, 2].every((i) => A.min[i] < B.max[i] + HOLE_MARGIN && B.min[i] < A.max[i] + HOLE_MARGIN);
}
