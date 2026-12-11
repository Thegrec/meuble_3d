/**
 * Magnétisme (pur, sans DOM ni three) : grille et bord à bord.
 * Les boîtes englobantes sont alignées sur les axes du monde (AABB), en mm.
 */
import type { Board, Vec3 } from './model';

export interface AABB {
  min: Vec3;
  max: Vec3;
}

export interface SnapOptions {
  /** Magnétisme de grille actif. */
  grid: boolean;
  /** Pas de grille en mm. */
  gridStep: number;
  /** Magnétisme bord à bord actif. */
  edges: boolean;
  /** Seuil d'attraction bord à bord en mm. */
  threshold: number;
}

export const DEFAULT_SNAP: SnapOptions = { grid: true, gridStep: 10, edges: true, threshold: 8 };

export interface SnapResult {
  /** Décalage à appliquer à l'objet déplacé (mm). */
  delta: Vec3;
  /** Pour chaque axe : 'edge' si aimanté à une autre planche, 'grid' si aimanté à la grille. */
  kind: [SnapKind, SnapKind, SnapKind];
}
export type SnapKind = 'edge' | 'grid' | null;

/** Arrondit une valeur au pas de grille le plus proche. */
export function snapToGrid(value: number, step: number): number {
  if (!(step > 0)) return value;
  const r = Math.round(value / step) * step;
  return Object.is(r, -0) ? 0 : r;
}

/** Matrice de rotation 3×3 (ligne-major) pour des angles d'Euler XYZ en degrés (convention three.js). */
export function rotationMatrix(rotDeg: Vec3): number[] {
  const [x, y, z] = rotDeg.map((d) => (d * Math.PI) / 180);
  const a = Math.cos(x), b = Math.sin(x);
  const c = Math.cos(y), d = Math.sin(y);
  const e = Math.cos(z), f = Math.sin(z);
  const ae = a * e, af = a * f, be = b * e, bf = b * f;
  // Identique à Matrix4.makeRotationFromEuler pour l'ordre 'XYZ'.
  return [
    c * e, -c * f, d,
    af + be * d, ae - bf * d, -b * c,
    bf - ae * d, be + af * d, a * c,
  ];
}

/** Boîte englobante (monde) d'une planche, en tenant compte de sa rotation. */
export function boardAabb(b: Pick<Board, 'size' | 'position' | 'rotation'>): AABB {
  const h = [b.size[0] / 2, b.size[1] / 2, b.size[2] / 2];
  const noRot = b.rotation[0] === 0 && b.rotation[1] === 0 && b.rotation[2] === 0;
  let ext: Vec3;
  if (noRot) {
    ext = [h[0], h[1], h[2]];
  } else {
    const m = rotationMatrix(b.rotation);
    ext = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      ext[i] = Math.abs(m[i * 3]) * h[0] + Math.abs(m[i * 3 + 1]) * h[1] + Math.abs(m[i * 3 + 2]) * h[2];
    }
  }
  const p = b.position;
  return {
    min: [p[0] - ext[0], p[1] - ext[1], p[2] - ext[2]],
    max: [p[0] + ext[0], p[1] + ext[1], p[2] + ext[2]],
  };
}

export function unionAabb(boxes: AABB[]): AABB | null {
  if (boxes.length === 0) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const bx of boxes) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], bx.min[i]);
      max[i] = Math.max(max[i], bx.max[i]);
    }
  }
  return { min, max };
}

export function translateAabb(b: AABB, d: Vec3): AABB {
  return {
    min: [b.min[0] + d[0], b.min[1] + d[1], b.min[2] + d[2]],
    max: [b.max[0] + d[0], b.max[1] + d[1], b.max[2] + d[2]],
  };
}

/** Les intervalles [aMin,aMax] et [bMin,bMax] se recouvrent-ils (avec une marge) ? */
function overlaps(aMin: number, aMax: number, bMin: number, bMax: number, margin: number): boolean {
  return aMin <= bMax + margin && bMin <= aMax + margin;
}

/**
 * Magnétisme bord à bord sur un axe : cherche le plus petit décalage qui amène une face
 * (min ou max) de `moving` sur une face (min ou max) d'une autre boîte, dans le seuil.
 * Une autre boîte n'est candidate que si elle est voisine sur les deux autres axes
 * (recouvrement avec une marge égale au seuil), pour éviter d'aimanter des planches lointaines.
 */
export function edgeSnapAxis(moving: AABB, others: AABB[], axis: number, threshold: number): number | null {
  const o1 = (axis + 1) % 3;
  const o2 = (axis + 2) % 3;
  let best: number | null = null;
  for (const other of others) {
    if (!overlaps(moving.min[o1], moving.max[o1], other.min[o1], other.max[o1], threshold)) continue;
    if (!overlaps(moving.min[o2], moving.max[o2], other.min[o2], other.max[o2], threshold)) continue;
    for (const mv of [moving.min[axis], moving.max[axis]]) {
      for (const target of [other.min[axis], other.max[axis]]) {
        const d = target - mv;
        if (Math.abs(d) <= threshold && (best === null || Math.abs(d) < Math.abs(best))) best = d;
      }
    }
  }
  return best;
}

/**
 * Calcule le décalage de magnétisme pour une boîte en mouvement.
 * - `axes` : axes autorisés (ceux que l'utilisateur déplace). Les autres restent inchangés.
 * - Bord à bord prioritaire sur la grille.
 * - Grille : c'est le coin minimum de la boîte qui est aligné sur la grille
 *   (plus utile en menuiserie que le centre : une planche de 18 mm posée à 0 reste à 0).
 */
export function computeSnap(
  moving: AABB,
  others: AABB[],
  opts: SnapOptions,
  axes: [boolean, boolean, boolean] = [true, true, true],
): SnapResult {
  const delta: Vec3 = [0, 0, 0];
  const kind: [SnapKind, SnapKind, SnapKind] = [null, null, null];
  for (let axis = 0; axis < 3; axis++) {
    if (!axes[axis]) continue;
    if (opts.edges && opts.threshold > 0) {
      const d = edgeSnapAxis(moving, others, axis, opts.threshold);
      if (d !== null) {
        delta[axis] = d;
        kind[axis] = 'edge';
        continue;
      }
    }
    if (opts.grid && opts.gridStep > 0) {
      const snapped = snapToGrid(moving.min[axis], opts.gridStep);
      delta[axis] = snapped - moving.min[axis];
      kind[axis] = 'grid';
    }
  }
  return { delta, kind };
}
