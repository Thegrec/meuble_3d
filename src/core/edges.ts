/**
 * Arêtes des planches et jonction arête contre arête (pur, testé).
 * Une planche a 12 arêtes (celles de son pavé, rotation comprise ; pour un cylindre, celles de sa
 * boîte). Joindre deux arêtes = translater la pièce mobile pour que son arête vienne se coller sur
 * l'arête fixe.
 */
import type { Board, Vec3 } from './model';
import { rotationMatrix } from './snap';

export interface Edge {
  a: Vec3;
  b: Vec3;
}

const EPS = 1e-6;
const sub = (p: Vec3, q: Vec3): Vec3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const add = (p: Vec3, q: Vec3): Vec3 => [p[0] + q[0], p[1] + q[1], p[2] + q[2]];
const scale = (p: Vec3, s: number): Vec3 => [p[0] * s, p[1] * s, p[2] * s];
const dot = (p: Vec3, q: Vec3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const len = (p: Vec3) => Math.hypot(p[0], p[1], p[2]);

/**
 * Les 12 arêtes d'une planche en coordonnées du monde (mm). Ordre stable : 4 arêtes parallèles à X
 * local, puis 4 à Y, puis 4 à Z ; dans chaque série, signes (−,−) (+,−) (−,+) (+,+) des deux autres axes.
 */
export function boardEdges(b: Pick<Board, 'size' | 'position' | 'rotation'>): Edge[] {
  const m = rotationMatrix(b.rotation);
  const h: Vec3 = [b.size[0] / 2, b.size[1] / 2, b.size[2] / 2];
  const world = (l: Vec3): Vec3 => [
    b.position[0] + m[0] * l[0] + m[1] * l[1] + m[2] * l[2],
    b.position[1] + m[3] * l[0] + m[4] * l[1] + m[5] * l[2],
    b.position[2] + m[6] * l[0] + m[7] * l[1] + m[8] * l[2],
  ];
  const edges: Edge[] = [];
  for (const axis of [0, 1, 2]) {
    const [o1, o2] = [0, 1, 2].filter((a) => a !== axis);
    for (const [s1, s2] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const a: Vec3 = [0, 0, 0];
      a[o1] = s1 * h[o1];
      a[o2] = s2 * h[o2];
      const bb: Vec3 = [...a] as Vec3;
      a[axis] = -h[axis];
      bb[axis] = h[axis];
      edges.push({ a: world(a), b: world(bb) });
    }
  }
  return edges;
}

/**
 * Translation de la pièce mobile pour coller `moving` sur `fixed`.
 * - Arêtes parallèles : l'arête mobile est amenée sur la droite de l'arête fixe (déplacement
 *   perpendiculaire) ; si les deux segments se recouvrent déjà le long de cette droite, rien d'autre
 *   ne bouge, sinon la pièce glisse jusqu'à ce que les extrémités les plus proches se touchent.
 * - Arêtes non parallèles : les deux extrémités les plus proches sont mises en coïncidence (coin).
 */
export function edgeJoinDelta(fixed: Edge, moving: Edge): Vec3 {
  const f = sub(fixed.b, fixed.a);
  const lf = len(f);
  const mv = sub(moving.b, moving.a);
  const lm = len(mv);
  if (lf > EPS && lm > EPS) {
    const df = scale(f, 1 / lf);
    const parallel = Math.abs(Math.abs(dot(df, mv) / lm) - 1) < 1e-9;
    if (parallel) {
      const v = sub(fixed.a, moving.a);
      const perp = sub(v, scale(df, dot(v, df)));
      const t1 = dot(sub(add(moving.a, perp), fixed.a), df);
      const t2 = dot(sub(add(moving.b, perp), fixed.a), df);
      const lo = Math.min(t1, t2);
      const hi = Math.max(t1, t2);
      let along = 0;
      if (lo > lf + EPS) along = lf - lo;
      else if (hi < -EPS) along = -hi;
      return clean(add(perp, scale(df, along)));
    }
  }
  let best: Vec3 = [0, 0, 0];
  let bestD = Infinity;
  for (const p of [fixed.a, fixed.b]) {
    for (const q of [moving.a, moving.b]) {
      const d = sub(p, q);
      if (len(d) < bestD - EPS) { bestD = len(d); best = d; }
    }
  }
  return clean(best);
}

/** Arrondi au millième de mm (sans -0). */
function clean(v: Vec3): Vec3 {
  return v.map((x) => {
    const r = Math.round(x * 1000) / 1000;
    return Object.is(r, -0) ? 0 : r;
  }) as Vec3;
}

/** Distance d'un point à un segment, en 2D (pixels écran). */
export function pointSegmentDistance2D(p: [number, number], a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
