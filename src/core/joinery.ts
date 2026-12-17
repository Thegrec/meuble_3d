/**
 * Assemblages (pur, testé) : tourillons et lamellos entre planches qui se touchent.
 *
 * Deux planches sont jointives quand une face de l'une est posée contre une face de l'autre
 * (boîtes englobantes au contact sur un axe, recouvrement d'au moins quelques mm sur les deux
 * autres). La zone de contact est un rectangle : les perçages sont alignés sur son milieu, le long
 * de son grand côté, en nombre choisi selon la longueur (`jointPositions`). Chaque tourillon ou
 * lamello donne un trou borgne dans chacune des deux planches (`BoardHole.joint`), qui se font face.
 *
 * Profondeurs : dans le chant ou le bout d'une planche (bois de bout), le perçage est profond ;
 * dans la face d'un panneau, il s'arrête avant de la traverser (au moins 5 mm de matière pour un
 * tourillon, 4 mm pour un lamello). Une jonction impossible (planche trop mince, contact trop
 * étroit) est ignorée et signalée. Les panneaux minces (< MIN_JOINERY_THICKNESS : fonds,
 * panneaux de tiroir) ne sont jamais assemblés ainsi, sans avertissement : ils sont cloués,
 * collés ou pris en rainure.
 *
 * Planches tournées : seules les rotations par quarts de tour sont gérées (faces alignées sur les
 * axes du monde) ; les autres et les pieds cylindriques sont ignorés.
 */
import { thicknessAxis, isCylinder, type Axis, type Board, type Vec3 } from './model';
import { boardAabb, rotationMatrix, type AABB } from './snap';
import { holePlaneAxes, type BoardHole } from './holes';
import { holeFits } from './profile';

export type JointKind = 'dowel' | 'biscuit';

export const JOINT_LABEL: Record<JointKind, string> = { dowel: 'tourillons', biscuit: 'lamellos' };

/** Épaisseur minimale d'une planche assemblée par tourillons ou lamellos (mm). */
export const MIN_JOINERY_THICKNESS = 10;

/** Taille de lamello : biscuit (longueur × largeur × 4 mm) et rainure fraisée correspondante. */
export interface BiscuitSize {
  name: string;
  /** Longueur de la rainure en surface (mm). */
  slot: number;
  /** Profondeur de la rainure de chaque côté (mm) : moitié de la largeur du biscuit + jeu. */
  depth: number;
}

export const BISCUITS: Record<string, BiscuitSize> = {
  '0': { name: 'n°0 (47 × 15)', slot: 53, depth: 8.5 },
  '10': { name: 'n°10 (53 × 19)', slot: 59, depth: 10.5 },
  '20': { name: 'n°20 (56 × 23)', slot: 62, depth: 12.5 },
};
/** Épaisseur de la fraise à lamelles (largeur de la rainure). */
export const BISCUIT_WIDTH = 4;

export interface JointOptions {
  /** Diamètre des tourillons (mm). */
  dowelDiameter: number;
  /** Longueur des tourillons (mm). */
  dowelLength: number;
  /** Taille de lamello (clé de BISCUITS). */
  biscuit: string;
}

export const DEFAULT_JOINT_OPTIONS: JointOptions = { dowelDiameter: 8, dowelLength: 35, biscuit: '20' };

/** Jeu laissé au fond des deux perçages d'un tourillon (colle), en mm au total. */
const DOWEL_CLEARANCE = 2;
/** Tolérance de contact entre deux faces (mm). */
const CONTACT_TOL = 0.5;
/** Matière gardée sous un perçage dans la face d'un panneau (mm). */
const FACE_KEEP_DOWEL = 5;
const FACE_KEEP_BISCUIT = 4;
/** Profondeur maximale d'un tourillon dans la face d'un panneau (mm). */
const FACE_DEPTH_DOWEL = 13;

/**
 * Positions des perçages (mm depuis le début) sur une longueur de jonction `L`.
 * Tourillons : à ~32 mm des bouts, écartement d'au plus 150 mm, au moins 2 (1 si L < 40 mm).
 * Lamellos : centres à 50 mm des bouts, écartement d'au plus 200 mm, 1 seul en dessous de 160 mm.
 */
export function jointPositions(kind: JointKind, L: number, opts: JointOptions = DEFAULT_JOINT_OPTIONS): number[] {
  if (!(L > 0)) return [];
  const spread = (inset: number, maxGap: number, min: number) => {
    const usable = L - 2 * inset;
    const n = Math.max(min, Math.ceil(usable / maxGap - 1e-9) + 1);
    return Array.from({ length: n }, (_, i) => inset + (usable * i) / (n - 1));
  };
  if (kind === 'dowel') {
    const d = opts.dowelDiameter;
    if (L < d + 4) return [];
    if (L < 40) return [L / 2];
    return spread(Math.min(32, L / 4), 150, 2);
  }
  const slot = (BISCUITS[opts.biscuit] ?? BISCUITS['20']).slot;
  if (L < slot + 6) return [];
  if (L < 160) return [L / 2];
  return spread(50, 200, 2);
}

/** Contact entre deux planches : la face +k de `a` contre la face −k de `b`, rectangle commun. */
export interface Contact {
  a: Board;
  b: Board;
  /** Axe du monde perpendiculaire au contact. */
  axis: Axis;
  /** Coordonnée du plan de contact sur cet axe. */
  plane: number;
  /** Rectangle de contact (coordonnées monde ; sur `axis`, min = max = plane). */
  min: Vec3;
  max: Vec3;
}

/** Matrice de rotation si la planche n'est tournée que par quarts de tour (sinon null). */
export function axisAlignedMatrix(b: Board): number[] | null {
  const m = rotationMatrix(b.rotation).map((v) => (Math.abs(v) < 1e-6 ? 0 : Math.abs(Math.abs(v) - 1) < 1e-6 ? Math.sign(v) : NaN));
  return m.some((v) => Number.isNaN(v)) ? null : m;
}

/** Axe local d'une planche porté par l'axe du monde `k`, et son sens (+1 / −1). */
export function localAxisOf(m: number[], k: Axis): { axis: Axis; sign: 1 | -1 } {
  for (const a of [0, 1, 2] as Axis[]) if (m[k * 3 + a] !== 0) return { axis: a, sign: m[k * 3 + a] > 0 ? 1 : -1 };
  return { axis: k, sign: 1 };
}

export function toLocal(b: Pick<Board, 'position'>, m: number[], p: Vec3): Vec3 {
  const d = [p[0] - b.position[0], p[1] - b.position[1], p[2] - b.position[2]];
  // Inverse d'une rotation = transposée.
  return [0, 1, 2].map((c) => m[c] * d[0] + m[3 + c] * d[1] + m[6 + c] * d[2]) as Vec3;
}

export function toWorld(b: Pick<Board, 'position'>, m: number[], l: Vec3): Vec3 {
  return [0, 1, 2].map((r) => m[r * 3] * l[0] + m[r * 3 + 1] * l[1] + m[r * 3 + 2] * l[2] + b.position[r]) as Vec3;
}

/** Contacts plan contre plan entre deux planches (au plus un par paire). */
export function findContact(p: Board, q: Board, minOverlap = 8): Contact | null {
  if (isCylinder(p) || isCylinder(q)) return null;
  const A = boardAabb(p);
  const B = boardAabb(q);
  for (const k of [0, 1, 2] as Axis[]) {
    let a: Board, b: Board, ba: AABB, bb: AABB;
    if (Math.abs(A.max[k] - B.min[k]) <= CONTACT_TOL) { a = p; b = q; ba = A; bb = B; }
    else if (Math.abs(B.max[k] - A.min[k]) <= CONTACT_TOL) { a = q; b = p; ba = B; bb = A; }
    else continue;
    const min: Vec3 = [0, 0, 0];
    const max: Vec3 = [0, 0, 0];
    let ok = true;
    for (const o of [0, 1, 2] as Axis[]) {
      if (o === k) continue;
      min[o] = Math.max(ba.min[o], bb.min[o]);
      max[o] = Math.min(ba.max[o], bb.max[o]);
      if (max[o] - min[o] < minOverlap) ok = false;
    }
    if (!ok) continue;
    const plane = (ba.max[k] + bb.min[k]) / 2;
    min[k] = plane;
    max[k] = plane;
    return { a, b, axis: k, plane, min, max };
  }
  return null;
}

/** Le perçage d'un assemblage débouche-t-il sur ce contact (centre d'entrée dans le rectangle) ? */
function holeOnContact(board: Board, m: number[], h: BoardHole, c: Contact): boolean {
  const [o1, o2] = holePlaneAxes(h.axis);
  const local: Vec3 = [0, 0, 0];
  local[o1] = h.center[0] - board.size[o1] / 2;
  local[o2] = h.center[1] - board.size[o2] / 2;
  local[h.axis] = (h.side * board.size[h.axis]) / 2;
  const w = toWorld(board, m, local);
  return [0, 1, 2].every((i) => w[i] >= c.min[i] - CONTACT_TOL && w[i] <= c.max[i] + CONTACT_TOL);
}

export interface JoineryResult {
  /** Nouvelles listes de trous des planches modifiées. */
  holes: Map<string, BoardHole[]>;
  /** Jonctions assemblées (ou nettoyées, pour un retrait). */
  joints: number;
  /** Tourillons ou lamellos posés. */
  pieces: number;
  /** Jonctions ignorées, avec la raison. */
  skipped: string[];
}

/**
 * Assemble (ou, avec `kind` = null, désassemble) les jonctions des planches visées :
 * avec deux planches ou plus, les jonctions entre elles ; avec une seule, ses jonctions avec
 * toutes les autres. Les perçages d'assemblage déjà présents sur ces jonctions sont remplacés.
 * Ne modifie pas `boards` : renvoie les nouvelles listes de trous.
 */
export function planJoinery(
  boards: Board[], targetIds: readonly string[], kind: JointKind | null, opts: JointOptions = DEFAULT_JOINT_OPTIONS,
): JoineryResult {
  const target = new Set(targetIds);
  const holes = new Map<string, BoardHole[]>();
  const result: JoineryResult = { holes, joints: 0, pieces: 0, skipped: [] };
  const current = (b: Board) => holes.get(b.id) ?? b.holes ?? [];
  const pairs: [Board, Board][] = [];
  // Ni pieds, ni panneaux minces, ni portes (elles pivotent), ni quincaillerie (coulisses).
  const list = boards.filter((b) => !isCylinder(b) && !b.door && !b.hardware && b.size[thicknessAxis(b.size)] >= MIN_JOINERY_THICKNESS);
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const inI = target.has(list[i].id);
      const inJ = target.has(list[j].id);
      if (target.size >= 2 ? inI && inJ : inI || inJ) pairs.push([list[i], list[j]]);
    }
  }
  for (const [p, q] of pairs) {
    const c = findContact(p, q);
    if (!c) continue;
    const ma = axisAlignedMatrix(c.a);
    const mb = axisAlignedMatrix(c.b);
    const pairName = `« ${c.a.name} » / « ${c.b.name} »`;
    if (!ma || !mb) { result.skipped.push(`${pairName} : planche tournée d'un angle quelconque`); continue; }
    // Retire les perçages d'assemblage existants sur cette jonction.
    const isJoint = (h: BoardHole) => h.joint === 'dowel' || h.joint === 'biscuit';
    const keepA = current(c.a).filter((h) => !(isJoint(h) && holeOnContact(c.a, ma, h, c)));
    const keepB = current(c.b).filter((h) => !(isJoint(h) && holeOnContact(c.b, mb, h, c)));
    const removed = keepA.length !== current(c.a).length || keepB.length !== current(c.b).length;
    if (kind === null) {
      if (removed) { holes.set(c.a.id, keepA); holes.set(c.b.id, keepB); result.joints++; }
      continue;
    }
    const planned = planContact(c, ma, mb, kind, opts);
    if (typeof planned === 'string') {
      result.skipped.push(`${pairName} : ${planned}`);
      if (removed) { holes.set(c.a.id, keepA); holes.set(c.b.id, keepB); }
      continue;
    }
    const okA = [...keepA];
    const okB = [...keepB];
    let n = 0;
    // Pour chaque position : la position prévue, sinon un décalage le long de la jonction (un
    // perçage d'une autre jonction, dans un angle, occupe souvent la même place).
    for (const candidates of planned) {
      const pair = candidates.find(([ha, hb]) => holeFits(c.a.size, c.a.profiles, ha, okA) && holeFits(c.b.size, c.b.profiles, hb, okB));
      if (!pair) continue;
      okA.push(pair[0]);
      okB.push(pair[1]);
      n++;
    }
    if (n === 0) {
      result.skipped.push(`${pairName} : aucun perçage ne tient (bord, profil ou autre trou trop proche)`);
      if (removed) { holes.set(c.a.id, keepA); holes.set(c.b.id, keepB); }
      continue;
    }
    holes.set(c.a.id, okA);
    holes.set(c.b.id, okB);
    result.joints++;
    result.pieces += n;
  }
  return result;
}

/**
 * Perçages d'une jonction, ou la raison de l'impossibilité : pour chaque position, les paires
 * (planche a, planche b) candidates, la position prévue d'abord puis des décalages le long de la
 * jonction (±2 Ø puis ±4 Ø pour un tourillon, ± ⅔ de rainure pour un lamello), restant sur le contact.
 */
function planContact(c: Contact, ma: number[], mb: number[], kind: JointKind, opts: JointOptions): [BoardHole, BoardHole][][] | string {
  const k = c.axis;
  const [u, v] = holePlaneAxes(k);
  const long = c.max[u] - c.min[u] >= c.max[v] - c.min[v] ? u : v;
  const short = long === u ? v : u;
  const shortLen = c.max[short] - c.min[short];
  const biscuit = BISCUITS[opts.biscuit] ?? BISCUITS['20'];
  const across = kind === 'dowel' ? opts.dowelDiameter : BISCUIT_WIDTH;
  if (shortLen < across + 2 * (kind === 'dowel' ? 3 : 4)) return `contact trop étroit (${Math.round(shortLen * 10) / 10} mm)`;
  const positions = jointPositions(kind, c.max[long] - c.min[long], opts);
  if (positions.length === 0) return 'contact trop court';

  // Profondeurs : bois de bout / chant (profond) ou face d'un panneau (limitée par son épaisseur).
  const la = localAxisOf(ma, k);
  const lb = localAxisOf(mb, k);
  const isFace = (b: Board, ax: Axis) => ax === thicknessAxis(b.size);
  const faceA = isFace(c.a, la.axis);
  const faceB = isFace(c.b, lb.axis);
  const maxDepth = (b: Board, ax: Axis, face: boolean) =>
    face ? b.size[ax] - (kind === 'dowel' ? FACE_KEEP_DOWEL : FACE_KEEP_BISCUIT) : b.size[ax] - 2;
  const capA = maxDepth(c.a, la.axis, faceA);
  const capB = maxDepth(c.b, lb.axis, faceB);
  let da: number;
  let db: number;
  if (kind === 'dowel') {
    const total = opts.dowelLength + DOWEL_CLEARANCE;
    if (faceA !== faceB) {
      const faceDepth = Math.min(FACE_DEPTH_DOWEL, faceA ? capA : capB);
      const endDepth = Math.min(total - faceDepth, faceA ? capB : capA);
      da = faceA ? faceDepth : endDepth;
      db = faceA ? endDepth : faceDepth;
    } else {
      da = Math.min(total / 2, capA);
      db = Math.min(total / 2, capB);
    }
    if (Math.min(da, db) < 6) return 'planche trop mince pour des tourillons';
  } else {
    da = Math.min(biscuit.depth, capA);
    db = Math.min(biscuit.depth, capB);
    if (Math.min(da, db) < biscuit.depth - 2.5) return 'planche trop mince pour ces lamellos';
  }

  const mid = (c.min[short] + c.max[short]) / 2;
  const make = (b: Board, m: number[], l: { axis: Axis; sign: 1 | -1 }, towardPlus: boolean, depth: number, at: Vec3): BoardHole => {
    const local = toLocal(b, m, at);
    const [o1, o2] = holePlaneAxes(l.axis);
    // Face d'entrée : celle tournée vers l'autre planche.
    const side: 1 | -1 = (towardPlus ? l.sign : -l.sign) as 1 | -1;
    const r = (x: number) => Math.round(x * 1000) / 1000;
    let size: [number, number];
    if (kind === 'dowel') size = [opts.dowelDiameter, opts.dowelDiameter];
    else {
      const longLocal = localAxisOf(m, long).axis;
      size = longLocal === o1 ? [biscuit.slot, BISCUIT_WIDTH] : [BISCUIT_WIDTH, biscuit.slot];
    }
    return {
      shape: kind === 'dowel' ? 'round' : 'square',
      axis: l.axis,
      side,
      center: [r(local[o1] + b.size[o1] / 2), r(local[o2] + b.size[o2] / 2)],
      size,
      depth: r(depth),
      joint: kind,
    };
  };
  const L = c.max[long] - c.min[long];
  const along = kind === 'dowel' ? opts.dowelDiameter : biscuit.slot;
  const step = kind === 'dowel' ? 2 * opts.dowelDiameter : Math.round((biscuit.slot * 2) / 3);
  const shifts = kind === 'dowel' ? [0, step, -step, 2 * step, -2 * step] : [0, step, -step];
  return positions.map((t) => shifts
    .map((d) => t + d)
    .filter((x) => x - along / 2 >= 0 && x + along / 2 <= L)
    .map((x) => {
      const at: Vec3 = [0, 0, 0];
      at[k] = c.plane;
      at[long] = c.min[long] + x;
      at[short] = mid;
      return [make(c.a, ma, la, true, da, at), make(c.b, mb, lb, false, db, at)] as [BoardHole, BoardHole];
    }));
}

/** Nombre de tourillons et de lamellos d'un projet (deux perçages par pièce). */
export function countJoinery(boards: Board[]): { dowels: Map<string, number>; biscuits: Map<string, number> } {
  const dowels = new Map<string, number>();
  const biscuits = new Map<string, number>();
  for (const b of boards) {
    for (const h of b.holes ?? []) {
      if (h.joint === 'dowel') {
        const key = `${h.size[0]}`;
        dowels.set(key, (dowels.get(key) ?? 0) + 0.5);
      } else if (h.joint === 'biscuit') {
        const slot = Math.max(h.size[0], h.size[1]);
        const key = Object.keys(BISCUITS).find((x) => BISCUITS[x].slot === slot) ?? `${slot}`;
        biscuits.set(key, (biscuits.get(key) ?? 0) + 0.5);
      }
    }
  }
  for (const m of [dowels, biscuits]) for (const [key, n] of m) m.set(key, Math.ceil(n));
  return { dowels, biscuits };
}
