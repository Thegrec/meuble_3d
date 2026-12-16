/**
 * Soustraction de solides par arbres BSP (pur, testé), d'après l'algorithme de csg.js
 * (Evan Wallace, licence MIT). Sert aux entailles non convexes (feuillures / tenons).
 * Les solides sont des listes de polygones convexes fermées et orientées vers l'extérieur ; chaque
 * sommet porte sa normale et ses UV (interpolées aux découpes), chaque polygone son matériau.
 */
import type { Vec3 } from './model';

export interface CsgVertex {
  p: Vec3;
  n: Vec3;
  uv: [number, number];
}

export interface CsgPolygon {
  verts: CsgVertex[];
  mat: number;
}

const EPS = 1e-5;
const COPLANAR = 0, FRONT = 1, BACK = 2, SPANNING = 3;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function interpolate(a: CsgVertex, b: CsgVertex, t: number): CsgVertex {
  return { p: lerp3(a.p, b.p, t), n: lerp3(a.n, b.n, t), uv: [a.uv[0] + (b.uv[0] - a.uv[0]) * t, a.uv[1] + (b.uv[1] - a.uv[1]) * t] };
}

function flipVertex(v: CsgVertex): CsgVertex {
  return { p: v.p, n: [-v.n[0], -v.n[1], -v.n[2]], uv: v.uv };
}

class Plane {
  constructor(public n: Vec3, public w: number) {}

  /** Plan d'un polygone (normale de Newell, robuste aux points alignés) ; null s'il est dégénéré. */
  static of(verts: CsgVertex[]): Plane | null {
    const n: Vec3 = [0, 0, 0];
    for (let i = 0; i < verts.length; i++) {
      const a = verts[i].p;
      const b = verts[(i + 1) % verts.length].p;
      n[0] += (a[1] - b[1]) * (a[2] + b[2]);
      n[1] += (a[2] - b[2]) * (a[0] + b[0]);
      n[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    const l = Math.hypot(n[0], n[1], n[2]);
    if (l < 1e-9) return null;
    const u: Vec3 = [n[0] / l, n[1] / l, n[2] / l];
    return new Plane(u, dot(u, verts[0].p));
  }

  flip(): void {
    this.n = [-this.n[0], -this.n[1], -this.n[2]];
    this.w = -this.w;
  }

  split(poly: Poly, coFront: Poly[], coBack: Poly[], front: Poly[], back: Poly[]): void {
    let type = 0;
    const types: number[] = [];
    for (const v of poly.verts) {
      const t = dot(this.n, v.p) - this.w;
      const k = t < -EPS ? BACK : t > EPS ? FRONT : COPLANAR;
      type |= k;
      types.push(k);
    }
    if (type === COPLANAR) (dot(this.n, poly.plane.n) > 0 ? coFront : coBack).push(poly);
    else if (type === FRONT) front.push(poly);
    else if (type === BACK) back.push(poly);
    else {
      const f: CsgVertex[] = [];
      const b: CsgVertex[] = [];
      const n = poly.verts.length;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const ti = types[i], tj = types[j];
        const vi = poly.verts[i], vj = poly.verts[j];
        if (ti !== BACK) f.push(vi);
        if (ti !== FRONT) b.push(vi);
        if ((ti | tj) === SPANNING) {
          const t = (this.w - dot(this.n, vi.p)) / dot(this.n, sub(vj.p, vi.p));
          const v = interpolate(vi, vj, t);
          f.push(v);
          b.push(v);
        }
      }
      if (f.length >= 3) front.push(new Poly(f, poly.mat, poly.plane));
      if (b.length >= 3) back.push(new Poly(b, poly.mat, poly.plane));
    }
  }
}

class Poly {
  plane: Plane;
  constructor(public verts: CsgVertex[], public mat: number, plane?: Plane) {
    this.plane = plane ? new Plane([...plane.n] as Vec3, plane.w) : Plane.of(verts)!;
  }

  flip(): void {
    this.verts = this.verts.slice().reverse().map(flipVertex);
    this.plane.flip();
  }
}

class Node {
  plane: Plane | null = null;
  front: Node | null = null;
  back: Node | null = null;
  polys: Poly[] = [];

  constructor(polys?: Poly[]) {
    if (polys) this.build(polys);
  }

  invert(): void {
    for (const p of this.polys) p.flip();
    this.plane?.flip();
    this.front?.invert();
    this.back?.invert();
    const t = this.front;
    this.front = this.back;
    this.back = t;
  }

  clipPolygons(polys: Poly[]): Poly[] {
    if (!this.plane) return polys.slice();
    let front: Poly[] = [];
    let back: Poly[] = [];
    for (const p of polys) this.plane.split(p, front, back, front, back);
    if (this.front) front = this.front.clipPolygons(front);
    back = this.back ? this.back.clipPolygons(back) : [];
    return front.concat(back);
  }

  clipTo(bsp: Node): void {
    this.polys = bsp.clipPolygons(this.polys);
    this.front?.clipTo(bsp);
    this.back?.clipTo(bsp);
  }

  allPolygons(): Poly[] {
    const out = this.polys.slice();
    if (this.front) out.push(...this.front.allPolygons());
    if (this.back) out.push(...this.back.allPolygons());
    return out;
  }

  build(polys: Poly[]): void {
    if (!polys.length) return;
    if (!this.plane) this.plane = new Plane([...polys[0].plane.n] as Vec3, polys[0].plane.w);
    const front: Poly[] = [];
    const back: Poly[] = [];
    for (const p of polys) this.plane.split(p, this.polys, this.polys, front, back);
    if (front.length) (this.front ??= new Node()).build(front);
    if (back.length) (this.back ??= new Node()).build(back);
  }
}

function toPolys(list: CsgPolygon[]): Poly[] {
  const out: Poly[] = [];
  for (const p of list) {
    if (p.verts.length < 3 || !Plane.of(p.verts)) continue;
    out.push(new Poly(p.verts.map((v) => ({ p: [...v.p] as Vec3, n: [...v.n] as Vec3, uv: [v.uv[0], v.uv[1]] })), p.mat));
  }
  return out;
}

/** A − B (les faces de B qui restent deviennent les parois de l'entaille, normales retournées). */
export function csgSubtract(a: CsgPolygon[], b: CsgPolygon[]): CsgPolygon[] {
  const A = new Node(toPolys(a));
  const B = new Node(toPolys(b));
  A.invert();
  A.clipTo(B);
  B.clipTo(A);
  B.invert();
  B.clipTo(A);
  B.invert();
  A.build(B.allPolygons());
  A.invert();
  return A.allPolygons().map((p) => ({ verts: p.verts, mat: p.mat }));
}

/** Normale unitaire d'un polygone (null s'il est dégénéré). */
export function polygonNormal(verts: { p: Vec3 }[]): Vec3 | null {
  const pl = Plane.of(verts as CsgVertex[]);
  return pl ? pl.n : null;
}

/**
 * Traits des arêtes vives d'une liste de polygones : un côté de polygone est tracé s'il borde un
 * polygone non coplanaire (angle > `thresholdDeg`), ou rien du tout. Les découpes du BSP créent des
 * jonctions en T : la recherche se fait par recouvrement géométrique des côtés, pas par sommets
 * partagés. Renvoie des segments [x1,y1,z1,x2,y2,z2, …].
 */
export function featureLines(polys: { verts: { p: Vec3 }[] }[], thresholdDeg = 20): number[] {
  const cosT = Math.cos((thresholdDeg * Math.PI) / 180);
  const edges: { a: Vec3; b: Vec3; n: Vec3; poly: number }[] = [];
  polys.forEach((poly, i) => {
    const n = polygonNormal(poly.verts);
    if (!n) return;
    for (let k = 0; k < poly.verts.length; k++) {
      const a = poly.verts[k].p;
      const b = poly.verts[(k + 1) % poly.verts.length].p;
      if (Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) > 1e-6) edges.push({ a, b, n, poly: i });
    }
  });
  const onSegment = (p: Vec3, a: Vec3, b: Vec3) => {
    const ab = sub(b, a);
    const l2 = dot(ab, ab);
    const t = dot(sub(p, a), ab) / l2;
    if (t < -1e-6 || t > 1 + 1e-6) return false;
    const c = cross(sub(p, a), ab);
    return dot(c, c) / l2 < 1e-8;
  };
  const out: number[] = [];
  for (const e of edges) {
    const m: Vec3 = [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2, (e.a[2] + e.b[2]) / 2];
    let sharp = false;
    let neighbour = false;
    for (const o of edges) {
      if (o.poly === e.poly || !onSegment(m, o.a, o.b)) continue;
      neighbour = true;
      if (dot(o.n, e.n) < cosT) { sharp = true; break; }
    }
    if (sharp || !neighbour) out.push(...e.a, ...e.b);
  }
  return out;
}
