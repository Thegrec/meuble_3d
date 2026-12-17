/**
 * Portes, abattants et quincaillerie (pur, testé).
 *
 * - `fitDoors` : porte(s) à charnières ou abattant relevable à vérins, ajustés sur un caisson
 *   (planches sélectionnées), en applique (recouvrant le caisson) ou encastrés (dans l'ouverture).
 *   Charnières à boîtier Ø35 (perçage dans la porte à 22,5 mm du chant, 13 mm de profondeur) et
 *   leurs embases (2 × Ø5, à 37 mm de l'avant, dans la planche du caisson qui les reçoit).
 * - Ouverture : la porte pivote autour de son arête-charnière (`DoorMotion`), les vérins suivent
 *   (`setDoorAngle`) : corps fixé au caisson, tige à un point de la porte, longueur variable.
 * - `handleFor` : poignée (barre sur deux pieds, vissée au travers de la porte), qui pivote avec elle.
 * - `hardwareList` : quincaillerie à prévoir (tourillons, lamellos, charnières, coulisses, vérins, poignées).
 *
 * Charnières : 2 jusqu'à 900 mm, 3 jusqu'à 1 600, 4 jusqu'à 2 000, 5 au-delà, à 100 mm des bouts.
 */
import { createBoard, isCylinder, type Axis, type Board, type DoorKind, type DoorMotion, type PistonLink, type Vec3 } from './model';
import { boardAabb, rotationMatrix, unionAabb, type AABB } from './snap';
import { boardEdges, eulerFromMatrix, axisAngleMatrix, rotateAboutLine } from './edges';
import { holePlaneAxes, type BoardHole } from './holes';
import { holeFits } from './profile';
import { axisAlignedMatrix, BISCUITS, countJoinery, localAxisOf, toLocal } from './joinery';
import { TemplateError } from './templates';

export interface DoorParams {
  type: DoorKind;
  /** Applique : la porte recouvre le caisson ; encastrée : elle se loge dans l'ouverture. */
  pose: 'applique' | 'encastree';
  /** Porte(s) à charnières : 1 ou 2 (deux vantaux). */
  nombre: 1 | 2;
  /** Porte seule : côté des charnières. */
  cote: 'gauche' | 'droite';
  epaisseur: number;
  /** Jeu autour de la porte (et entre deux vantaux), en mm. */
  jeu: number;
  /** Abattant : nombre de vérins (1 ou 2). */
  verins: 1 | 2;
  /** Poignée sur chaque porte. */
  poignee?: boolean;
}

export const DEFAULT_DOOR: DoorParams = { type: 'hinged', pose: 'applique', nombre: 1, cote: 'gauche', epaisseur: 18, jeu: 2, verins: 2 };

export const DOOR_MAX_ANGLE: Record<DoorKind, number> = { hinged: 110, flap: 100 };
export const CUP_DIAMETER = 35;
/** Distance du centre du boîtier au chant de la porte (boîtier à 5 mm du chant). */
export const CUP_EDGE = 22.5;
export const CUP_DEPTH = 13;
/** Recul des embases depuis l'avant du caisson (système 32). */
export const PLATE_SETBACK = 37;
export const PISTON_DIAMETER = 15;
const PLATE_HOLE = 5;
/** Poignée : section de la barre et des pieds, saillie (hauteur des pieds), recul depuis le chant libre. */
export const HANDLE_SECTION = 12;
export const HANDLE_STANDOFF = 20;
export const HANDLE_INSET = 40;
const HANDLE_SCREW = 5;
const PLATE_DEPTH = 10;
/** Masse volumique du panneau pour estimer le poids d'un abattant (kg/m³). */
const PANEL_DENSITY = 700;

/** Nombre de charnières selon la longueur de l'arête-charnière (mm). */
export function hingeCount(length: number): number {
  return length <= 900 ? 2 : length <= 1600 ? 3 : length <= 2000 ? 4 : 5;
}

/** Positions des charnières le long de l'arête (mm depuis le bout) : à 100 mm des bouts, régulières. */
export function hingePositions(length: number): number[] {
  const n = hingeCount(length);
  const inset = Math.min(100, length / 4);
  return Array.from({ length: n }, (_, i) => inset + ((length - 2 * inset) * i) / (n - 1));
}

/** Index boardEdges de l'arête d'axe local `axis` aux signes (s1, s2) des deux autres axes croissants. */
function edgeIndex(axis: Axis, s1: 1 | -1, s2: 1 | -1): number {
  const order = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
  return axis * 4 + order.findIndex(([a, b]) => a === s1 && b === s2);
}

/**
 * Perçage dans une planche (alignée par quarts de tour) au point monde `p` de sa face dont la
 * normale extérieure est `normal` (axe du monde, sens ±1). Null si la face n'est pas là.
 */
function holeAt(b: Board, p: Vec3, axis: Axis, outward: 1 | -1, hole: Omit<BoardHole, 'axis' | 'side' | 'center'>): BoardHole | null {
  const m = axisAlignedMatrix(b);
  if (!m) return null;
  const l = localAxisOf(m, axis);
  const local = toLocal(b, m, p);
  const side = (outward * l.sign) as 1 | -1;
  if (Math.abs(local[l.axis] - (side * b.size[l.axis]) / 2) > 0.5) return null;
  const [o1, o2] = holePlaneAxes(l.axis);
  const r = (x: number) => Math.round(x * 1000) / 1000;
  return { ...hole, axis: l.axis, side, center: [r(local[o1] + b.size[o1] / 2), r(local[o2] + b.size[o2] / 2)] };
}

/** Planche dont la face (normale `axis`/`outward`) passe par `p` et contient ce point. */
function boardWithFaceAt(boards: Board[], p: Vec3, axis: Axis, outward: 1 | -1): Board | null {
  for (const b of boards) {
    const a = boardAabb(b);
    const face = outward > 0 ? a.max[axis] : a.min[axis];
    if (Math.abs(face - p[axis]) > 0.5) continue;
    if ([0, 1, 2].every((i) => i === axis || (p[i] > a.min[i] + 1 && p[i] < a.max[i] - 1))) return b;
  }
  return null;
}

/** Épaisseurs des côtés, du dessous et du dessus d'un caisson (0 si la planche n'est pas trouvée). */
function carcassFrame(boards: Board[], U: AABB): { left: number; right: number; bottom: number; top: number } {
  const W = U.max[0] - U.min[0];
  const H = U.max[1] - U.min[1];
  const boxes = boards.map(boardAabb);
  const find = (axis: Axis, atMin: boolean, span: Axis, spanMin: number): number => {
    for (const a of boxes) {
      const t = a.max[axis] - a.min[axis];
      const at = atMin ? Math.abs(a.min[axis] - U.min[axis]) < 1 : Math.abs(a.max[axis] - U.max[axis]) < 1;
      if (at && t < 0.25 * (U.max[axis] - U.min[axis]) && a.max[span] - a.min[span] >= spanMin) return t;
    }
    return 0;
  };
  return { left: find(0, true, 1, 0.5 * H), right: find(0, false, 1, 0.5 * H), bottom: find(1, true, 0, 0.5 * W), top: find(1, false, 0, 0.5 * W) };
}

/** Pose d'un vérin (cylindre d'axe Y local) entre deux points du monde. */
export function pistonPose(a: Vec3, b: Vec3): { position: Vec3; rotation: Vec3; length: number } {
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const length = Math.hypot(...d);
  const u = d.map((x) => x / (length || 1)) as Vec3;
  // Rotation qui amène Y sur u : axe Y × u, angle acos(u.y).
  const axis: Vec3 = [u[2], 0, -u[0]];
  const angle = (Math.acos(Math.max(-1, Math.min(1, u[1]))) * 180) / Math.PI;
  const rotation = Math.hypot(...axis) < 1e-9 ? (u[1] > 0 ? [0, 0, 0] as Vec3 : [180, 0, 0] as Vec3) : eulerFromMatrix(axisAngleMatrix(axis, angle));
  const r = (x: number) => Math.round(x * 1000) / 1000;
  return { position: [r((a[0] + b[0]) / 2), r((a[1] + b[1]) / 2), r((a[2] + b[2]) / 2)], rotation, length: r(length) };
}

/** Point du monde d'un point local (repère centré) d'une planche. */
function worldPoint(b: Pick<Board, 'position' | 'rotation'>, l: Vec3): Vec3 {
  const m = rotationMatrix(b.rotation);
  return [0, 1, 2].map((r) => b.position[r] + m[r * 3] * l[0] + m[r * 3 + 1] * l[1] + m[r * 3 + 2] * l[2]) as Vec3;
}

/** Extrémité « corps » (fixée au caisson) d'un vérin : bas de son axe Y local. */
function pistonBase(p: Board): Vec3 {
  return worldPoint(p, [0, -p.size[1] / 2, 0]);
}

export interface DoorFit {
  /** Nouvelles planches : porte(s), vérins. */
  boards: Board[];
  /** Nouvelles listes de trous des planches du caisson (embases). */
  holes: Map<string, BoardHole[]>;
}

/**
 * Porte(s) ou abattant ajustés sur les planches `carcass` (leur boîte englobante ; côtés, dessus et
 * dessous reconnus à leur position pour l'encastrement et les embases). Façade vers +Z.
 */
export function fitDoors(carcass: Board[], p: DoorParams, prefix = 'Porte'): DoorFit {
  const parts = carcass.filter((b) => !b.door && !b.hardware && !isCylinder(b));
  const U = unionAabb(parts.map(boardAabb));
  if (!U) throw new TemplateError('Sélectionnez d\'abord le caisson qui recevra la porte.');
  const t = p.epaisseur;
  const gap = p.jeu;
  if (!Number.isFinite(t) || t < 15 || t > 40) throw new TemplateError('L\'épaisseur de la porte doit être comprise entre 15 et 40 mm (charnières à boîtier).');
  if (!Number.isFinite(gap) || gap < 0 || gap > 10) throw new TemplateError('Le jeu doit être compris entre 0 et 10 mm.');
  const fr = carcassFrame(parts, U);
  const inset = p.pose === 'encastree';
  const x0 = (inset ? U.min[0] + fr.left : U.min[0]) + gap / (inset ? 1 : 2);
  const x1 = (inset ? U.max[0] - fr.right : U.max[0]) - gap / (inset ? 1 : 2);
  const y0 = (inset ? U.min[1] + fr.bottom : U.min[1]) + gap / (inset ? 1 : 2);
  const y1 = (inset ? U.max[1] - fr.top : U.max[1]) - gap / (inset ? 1 : 2);
  const zf = U.max[2];
  const zc = inset ? zf - t / 2 : zf + t / 2;
  const depth = U.max[2] - U.min[2];
  if (x1 - x0 < 80 || y1 - y0 < 80) throw new TemplateError('Ouverture trop petite pour une porte.');
  const plateZ = zf - (inset ? t : 0) - PLATE_SETBACK;
  const holes = new Map<string, BoardHole[]>();
  const addHole = (b: Board, h: BoardHole | null) => {
    if (!h) return;
    const list = holes.get(b.id) ?? [...(b.holes ?? [])];
    if (holeFits(b.size, b.profiles, h, list)) { list.push(h); holes.set(b.id, list); }
  };
  const cupDepth = Math.min(CUP_DEPTH, t - 3);
  const out: Board[] = [];

  const makeDoor = (name: string, xa: number, xb: number, kind: DoorKind, hingeSide: 'gauche' | 'droite' | 'haut'): Board => {
    const w = xb - xa;
    const h = y1 - y0;
    const door = createBoard({ name, size: [w, h, t], position: [(xa + xb) / 2, (y0 + y1) / 2, zc] });
    // Arête-charnière : verticale à gauche / droite, ou horizontale en haut ; au dos de la porte en
    // applique (elle pivote devant le caisson), à l'avant d'une porte encastrée (sinon son coin avant
    // entrerait dans le caisson).
    const zs: 1 | -1 = inset ? 1 : -1;
    const edge = hingeSide === 'haut' ? edgeIndex(0, 1, zs) : edgeIndex(1, hingeSide === 'gauche' ? -1 : 1, zs);
    // Sens d'ouverture : le centre de la porte doit venir vers l'avant (+Z).
    const e = boardEdges(door)[edge];
    const dir: Vec3 = [e.b[0] - e.a[0], e.b[1] - e.a[1], e.b[2] - e.a[2]];
    const sign: 1 | -1 = rotateAboutLine(door, e.a, dir, 10).position[2] > door.position[2] ? 1 : -1;
    door.door = { kind, edge, sign, angle: 0 };
    // Boîtiers Ø35 au dos de la porte (face −Z locale), à 22,5 mm du chant-charnière.
    const cups: BoardHole[] = [];
    const along = hingeSide === 'haut' ? w : h;
    for (const s of hingePositions(along)) {
      const center: [number, number] = hingeSide === 'haut' ? [s, h - CUP_EDGE] : [hingeSide === 'gauche' ? CUP_EDGE : w - CUP_EDGE, s];
      cups.push({ shape: 'round', axis: 2, side: -1, center, size: [CUP_DIAMETER, CUP_DIAMETER], depth: cupDepth, joint: 'hinge' });
      // Embases : 2 × Ø5 dans la planche du caisson en face, à 37 mm de l'avant, ±16 mm autour du boîtier.
      if (hingeSide === 'haut') {
        const x = xa + s;
        const yFace = inset ? U.max[1] - fr.top : U.max[1] - fr.top;
        for (const dx of [-16, 16]) {
          const pt: Vec3 = [x + dx, yFace, plateZ];
          const target = fr.top > 0 ? boardWithFaceAt(parts, pt, 1, -1) : null;
          if (target) addHole(target, holeAt(target, pt, 1, -1, { shape: 'round', size: [PLATE_HOLE, PLATE_HOLE], depth: Math.min(PLATE_DEPTH, fr.top - 3), joint: 'plate' }));
        }
      } else {
        const y = y0 + s;
        const left = hingeSide === 'gauche';
        const xFace = left ? U.min[0] + fr.left : U.max[0] - fr.right;
        const thick = left ? fr.left : fr.right;
        for (const dy of [-16, 16]) {
          const pt: Vec3 = [xFace, y + dy, plateZ];
          const target = thick > 0 ? boardWithFaceAt(parts, pt, 0, left ? 1 : -1) : null;
          if (target) addHole(target, holeAt(target, pt, 0, left ? 1 : -1, { shape: 'round', size: [PLATE_HOLE, PLATE_HOLE], depth: Math.min(PLATE_DEPTH, thick - 3), joint: 'plate' }));
        }
      }
    }
    door.holes = cups;
    return door;
  };

  const withHandle = (door: Board) => {
    if (!p.poignee) return;
    const hd = handleFor(door);
    if (!hd) return;
    door.holes = [...(door.holes ?? []), ...hd.holes];
    out.push(...hd.parts);
  };

  if (p.type === 'hinged') {
    if (p.nombre === 2) {
      const mid = (x0 + x1) / 2;
      out.push(makeDoor(`${prefix} gauche`, x0, mid - gap / 2, 'hinged', 'gauche'));
      out.push(makeDoor(`${prefix} droite`, mid + gap / 2, x1, 'hinged', 'droite'));
    } else {
      out.push(makeDoor(prefix, x0, x1, 'hinged', p.cote));
    }
    for (const d of out.slice()) withHandle(d);
    return { boards: out, holes };
  }

  // Abattant relevable : charnières en haut, vérins de chaque côté (corps sur le caisson).
  const flap = makeDoor(prefix === 'Porte' ? 'Abattant' : prefix, x0, x1, 'flap', 'haut');
  out.push(flap);
  withHandle(flap);
  const h = y1 - y0;
  const yHinge = y1;
  const r = Math.min(0.3 * h, 150);
  const a = 0.7 * h;
  const c = Math.min(0.45 * depth, 200);
  const sides: ('gauche' | 'droite')[] = p.verins === 1 ? ['gauche'] : ['gauche', 'droite'];
  for (const side of sides) {
    const left = side === 'gauche';
    const xIn = left ? Math.max(U.min[0] + fr.left, x0) : Math.min(U.max[0] - fr.right, x1);
    const x = xIn + (left ? 1 : -1) * (PISTON_DIAMETER / 2 + 6);
    const base: Vec3 = [x, Math.max(yHinge - a, U.min[1] + fr.bottom + 20), zf - (inset ? t : 0) - c];
    // Tige : sur le dos de la porte, à r sous l'arête-charnière.
    const anchor: Vec3 = [x - flap.position[0], h / 2 - r, -t / 2];
    const tip = worldPoint(flap, anchor);
    const pose = pistonPose(base, tip);
    const piston = createBoard({
      name: `Vérin ${left ? 'gauche' : 'droit'}`, shape: 'cylinder', size: [PISTON_DIAMETER, pose.length, PISTON_DIAMETER], position: pose.position, rotation: pose.rotation,
    });
    piston.hardware = 'piston';
    piston.piston = { door: flap.id, anchor } satisfies PistonLink;
    out.push(piston);
  }
  return { boards: out, holes };
}

/** Entraxe des vis de poignée (mm) selon la longueur disponible le long de la porte. */
export function handleSpacing(length: number): number | null {
  for (const e of [128, 96, 64]) if (length >= e + 2 * HANDLE_SECTION + 40) return e;
  return null;
}

/**
 * Poignée d'une porte : barre parallèle à l'arête-charnière, à HANDLE_INSET du chant opposé (côté
 * qui s'ouvre), centrée le long de la porte, posée sur deux pieds devant la face avant (+Z locale).
 * Pièces orientées comme la porte (même ouverte) ; deux trous de vis Ø5 traversants dans la porte.
 * Null si la porte est trop petite ou si les trous ne tiennent pas (charnière, profil, autre trou).
 */
export function handleFor(door: Board): { parts: Board[]; holes: BoardHole[] } | null {
  const m = door.door;
  if (!m) return null;
  const a = Math.floor(m.edge / 4) as Axis;
  if (a === 2) return null;
  const k: Axis = a === 0 ? 1 : 0;
  // Signe, sur l'axe k, de l'arête-charnière (premier des deux autres axes croissants si k < 2).
  const order = [[-1, -1], [1, -1], [-1, 1], [1, 1]][m.edge % 4];
  const hingeSign = order[0];
  const e = handleSpacing(door.size[a]);
  if (e === null || door.size[k] < 2 * HANDLE_INSET) return null;
  const s = HANDLE_SECTION;
  const t = door.size[2];
  const across = -hingeSign * (door.size[k] / 2 - HANDLE_INSET);
  const holes: BoardHole[] = [];
  const [o1, o2] = holePlaneAxes(2);
  for (const d of [-e / 2, e / 2]) {
    const local: Vec3 = [0, 0, 0];
    local[a] = d;
    local[k] = across;
    const h: BoardHole = { shape: 'round', axis: 2, side: 1, center: [local[o1] + door.size[o1] / 2, local[o2] + door.size[o2] / 2], size: [HANDLE_SCREW, HANDLE_SCREW], depth: null, joint: 'handle' };
    if (!holeFits(door.size, door.profiles, h, [...(door.holes ?? []), ...holes])) return null;
    holes.push(h);
  }
  const part = (name: string, size: Vec3, local: Vec3): Board => {
    const b = createBoard({ name, size, position: worldPoint(door, local), rotation: [...door.rotation] as Vec3 });
    b.hardware = 'handle';
    b.fixedTo = door.id;
    return b;
  };
  const barSize: Vec3 = [0, 0, s];
  barSize[a] = e + 2 * s;
  barSize[k] = s;
  const barAt: Vec3 = [0, 0, t / 2 + HANDLE_STANDOFF + s / 2];
  barAt[k] = across;
  const parts = [part(`Poignée — ${door.name}`, barSize, barAt)];
  for (const d of [-e / 2, e / 2]) {
    const at: Vec3 = [0, 0, t / 2 + HANDLE_STANDOFF / 2];
    at[a] = d;
    at[k] = across;
    parts.push(part(`Poignée — ${door.name} (pied)`, [s, s, HANDLE_STANDOFF], at));
  }
  return { parts, holes };
}

/**
 * Ouvre une porte de `angle` degrés (0 = fermée, borné à DOOR_MAX_ANGLE) : rotation autour de son
 * arête-charnière, puis les vérins qui lui sont reliés suivent. Modifie les planches en place ;
 * renvoie false si `doorId` n'est pas une porte.
 */
export function setDoorAngle(boards: Board[], doorId: string, angle: number): boolean {
  const door = boards.find((b) => b.id === doorId);
  const m: DoorMotion | undefined = door?.door;
  if (!door || !m || !Number.isFinite(angle)) return false;
  const target = Math.max(0, Math.min(DOOR_MAX_ANGLE[m.kind], angle));
  const delta = target - m.angle;
  if (Math.abs(delta) > 1e-9) {
    const e = boardEdges(door)[m.edge];
    const dir: Vec3 = [e.b[0] - e.a[0], e.b[1] - e.a[1], e.b[2] - e.a[2]];
    for (const b of boards) {
      if (b !== door && b.fixedTo !== doorId) continue;
      const pose = rotateAboutLine(b, e.a, dir, delta * m.sign);
      b.position = pose.position;
      b.rotation = pose.rotation;
    }
  }
  m.angle = Math.round(target * 1000) / 1000;
  for (const p of boards) {
    if (p.piston?.door !== doorId) continue;
    const pose = pistonPose(pistonBase(p), worldPoint(door, p.piston.anchor));
    p.position = pose.position;
    p.rotation = pose.rotation;
    p.size = [p.size[0], pose.length, p.size[2]];
  }
  return true;
}

/** Lecture d'un fichier : ouverture valide ou absente. */
export function normalizeDoor(raw: unknown): DoorMotion | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  if (o.kind !== 'hinged' && o.kind !== 'flap') return undefined;
  if (!Number.isInteger(o.edge) || (o.edge as number) < 0 || (o.edge as number) > 11) return undefined;
  const angle = typeof o.angle === 'number' && Number.isFinite(o.angle) ? Math.max(0, Math.min(DOOR_MAX_ANGLE[o.kind], o.angle)) : 0;
  return { kind: o.kind, edge: o.edge as number, sign: o.sign === -1 ? -1 : 1, angle };
}

export function normalizePiston(raw: unknown): PistonLink | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  const a = o.anchor as unknown[];
  if (typeof o.door !== 'string' || !o.door || !Array.isArray(a) || a.length !== 3) return undefined;
  if (!a.every((x) => typeof x === 'number' && Number.isFinite(x))) return undefined;
  return { door: o.door, anchor: [a[0], a[1], a[2]] as Vec3 };
}

/** Quincaillerie à prévoir, une ligne par article. */
export function hardwareList(boards: Board[]): string[] {
  const n = (x: number) => String(Math.round(x * 10) / 10).replace('.', ',');
  const plural = (k: number, word: string) => `${k} ${word}${k > 1 ? 's' : ''}`;
  const lines: string[] = [];
  const { dowels, biscuits } = countJoinery(boards);
  for (const [d, k] of dowels) lines.push(`${plural(k, 'tourillon')} Ø${n(Number(d))}`);
  for (const [key, k] of biscuits) lines.push(`${plural(k, 'lamello')} ${BISCUITS[key]?.name ?? `(rainure ${key} mm)`}`);
  const hinges = boards.reduce((s, b) => s + (b.holes ?? []).filter((h) => h.joint === 'hinge').length, 0);
  if (hinges) lines.push(`${plural(hinges, 'charnière')} à boîtier Ø${CUP_DIAMETER} (avec embases)`);
  const slides = new Map<string, number>();
  for (const b of boards) {
    if (b.hardware !== 'slide') continue;
    const key = `${n(b.size[2])} mm, ép. ${n(b.size[0])} mm`;
    slides.set(key, (slides.get(key) ?? 0) + 1);
  }
  for (const [key, k] of slides) lines.push(`${plural(Math.ceil(k / 2), 'paire')} de coulisses ${key}`);
  const handles = new Map<number, number>();
  for (const b of boards) {
    if (b.hardware !== 'handle' || Math.max(...b.size) <= HANDLE_STANDOFF + 1) continue;
    const e = Math.max(...b.size) - 2 * HANDLE_SECTION;
    handles.set(e, (handles.get(e) ?? 0) + 1);
  }
  for (const [e, k] of handles) lines.push(`${plural(k, 'poignée')} entraxe ${n(e)} mm`);
  for (const door of boards.filter((b) => b.door?.kind === 'flap')) {
    const k = boards.filter((b) => b.piston?.door === door.id).length;
    if (!k) continue;
    const kg = (door.size[0] * door.size[1] * door.size[2] * 1e-9) * PANEL_DENSITY;
    lines.push(`${plural(k, 'vérin')} à gaz pour « ${door.name} » ${n(door.size[0])} × ${n(door.size[1])} mm (≈ ${n(kg)} kg)`);
  }
  return lines;
}
