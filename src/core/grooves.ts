/**
 * Rainures (pur, testé) : entaille rectangulaire creusée dans une face, d'un bout à l'autre de la
 * planche, parallèle à un de ses bords (fond de caisson, panneau coulissant…). La géométrie est
 * soustraite par csgSubtract dans buildProfiledGeometryData (src/core/profile.ts).
 */
import { AXIS_NAMES, type Axis, type Vec3 } from './model';

export interface BoardGroove {
  /** Axe local normal à la face rainurée. */
  axis: Axis;
  /** Face rainurée : +1 ou −1 le long de `axis`. */
  side: 1 | -1;
  /** Axe le long duquel court la rainure (dans le plan de la face). */
  dir: Axis;
  /** Centre de la rainure, en mm depuis le bord minimum, le long du troisième axe (`crossAxis`). */
  center: number;
  /** Largeur (le long du troisième axe) et profondeur (le long de `axis`), en mm. */
  width: number;
  depth: number;
}

export const MAX_GROOVES = 32;

/** Troisième axe : celui de la largeur de la rainure. */
export function grooveCrossAxis(g: Pick<BoardGroove, 'axis' | 'dir'>): Axis {
  return (3 - g.axis - g.dir) as Axis;
}

const fin = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** Liste de rainures valide (axes distincts, largeur et profondeur > 0). */
export function normalizeGrooves(raw: unknown): BoardGroove[] {
  if (!Array.isArray(raw)) return [];
  const out: BoardGroove[] = [];
  for (const x of raw.slice(0, MAX_GROOVES)) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    if (o.axis !== 0 && o.axis !== 1 && o.axis !== 2) continue;
    if (o.dir !== 0 && o.dir !== 1 && o.dir !== 2) continue;
    if (o.dir === o.axis) continue;
    if (!fin(o.center) || !fin(o.width) || !fin(o.depth) || o.width <= 0 || o.depth <= 0) continue;
    out.push({ axis: o.axis, side: o.side === -1 ? -1 : 1, dir: o.dir, center: r3(o.center), width: r3(o.width), depth: r3(o.depth) });
  }
  return out;
}

/**
 * La rainure tient-elle dans la planche ? Elle doit rester dans la face (elle peut toucher un bord)
 * et ne pas la traverser : profondeur < épaisseur dans ce sens.
 */
export function grooveFits(size: Vec3, g: BoardGroove): boolean {
  const c = grooveCrossAxis(g);
  return g.center - g.width / 2 >= -1e-9 && g.center + g.width / 2 <= size[c] + 1e-9 && g.depth < size[g.axis] - 1e-9;
}

/** Boîte retirée (coordonnées centrées), débordant de 1 mm hors de la planche. */
export function grooveBox(size: Vec3, g: BoardGroove): { min: Vec3; max: Vec3 } {
  const c = grooveCrossAxis(g);
  const half: Vec3 = [size[0] / 2, size[1] / 2, size[2] / 2];
  const min: Vec3 = [0, 0, 0];
  const max: Vec3 = [0, 0, 0];
  min[g.dir] = -half[g.dir] - 1;
  max[g.dir] = half[g.dir] + 1;
  // Bord exactement sur le chant : la boîte déborde aussi de ce côté (pas de paroi de 0 mm).
  const lo = g.center - g.width / 2 - half[c];
  const hi = g.center + g.width / 2 - half[c];
  min[c] = lo <= -half[c] + 1e-9 ? -half[c] - 1 : lo;
  max[c] = hi >= half[c] - 1e-9 ? half[c] + 1 : hi;
  const inner = g.side * (half[g.axis] - g.depth);
  const outer = g.side * (half[g.axis] + 1);
  min[g.axis] = Math.min(inner, outer);
  max[g.axis] = Math.max(inner, outer);
  return { min, max };
}

/** Texte court : « rainure 8 × 10 mm le long de X ». */
export function describeGroove(g: BoardGroove): string {
  const n = (x: number) => String(x).replace('.', ',');
  return `rainure ${n(g.width)} × ${n(g.depth)} mm le long de ${AXIS_NAMES[g.dir]}`;
}

/**
 * Rainure posée au point cliqué d'une face (coordonnées locales centrées) : elle court parallèlement
 * au bord de la face le plus proche du point, centrée sur le point.
 */
export function grooveAt(size: Vec3, axis: Axis, side: 1 | -1, local: Vec3, width: number, depth: number): BoardGroove {
  const [a, b] = ([0, 1, 2] as Axis[]).filter((x) => x !== axis);
  // Distance du point aux bords parallèles à a (mesurée le long de b) et à b (le long de a).
  const distToEdgesAlongA = size[b] / 2 - Math.abs(local[b]);
  const distToEdgesAlongB = size[a] / 2 - Math.abs(local[a]);
  const dir = distToEdgesAlongA <= distToEdgesAlongB ? a : b;
  const cross = dir === a ? b : a;
  let center = local[cross] + size[cross] / 2;
  center = Math.min(Math.max(center, width / 2), size[cross] - width / 2);
  return { axis, side, dir, center: Math.round(center * 10) / 10, width, depth };
}
