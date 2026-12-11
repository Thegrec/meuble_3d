/**
 * Planches liées (pur, testé).
 * Des planches liées partagent le même `groupId` : sélectionner l'une sélectionne tout le groupe,
 * qui se déplace et pivote alors comme un seul élément. Un groupe a toujours au moins 2 planches.
 * Contient aussi le choix des axes des flèches (déplacement fin).
 */
import type { Axis, Board, Vec3 } from './model';

/**
 * Étend une liste d'identifiants à leurs groupes complets. L'ordre est conservé et le dernier
 * identifiant (planche principale, qui porte le gizmo) reste le dernier.
 */
export function expandToGroups(boards: readonly Board[], ids: readonly string[]): string[] {
  if (ids.length === 0) return [];
  const byId = new Map(boards.map((b) => [b.id, b]));
  const members = new Map<string, string[]>();
  for (const b of boards) {
    if (!b.groupId) continue;
    const list = members.get(b.groupId) ?? [];
    list.push(b.id);
    members.set(b.groupId, list);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (id: string) => {
    if (!seen.has(id) && byId.has(id)) { seen.add(id); out.push(id); }
  };
  const last = ids[ids.length - 1];
  for (const id of ids) {
    const g = byId.get(id)?.groupId;
    for (const m of g ? members.get(g) ?? [id] : [id]) if (m !== last) push(m);
  }
  push(last);
  return out;
}

/** Les identifiants donnés couvrent-ils plusieurs éléments (planches seules ou groupes) ? */
export function elementCount(boards: readonly Board[], ids: readonly string[]): number {
  const set = new Set(ids);
  const keys = new Set<string>();
  for (const b of boards) if (set.has(b.id)) keys.add(b.groupId ? `g:${b.groupId}` : `b:${b.id}`);
  return keys.size;
}

/**
 * Lie les planches données (et les groupes auxquels elles appartiennent déjà) en un seul groupe.
 * Renvoie le nombre de planches du groupe obtenu (0 si moins de 2 planches : rien n'est fait).
 */
export function linkBoards(boards: Board[], ids: readonly string[], groupId: string): number {
  const all = new Set(expandToGroups(boards, ids));
  if (all.size < 2) return 0;
  for (const b of boards) if (all.has(b.id)) b.groupId = groupId;
  return all.size;
}

/** Délie entièrement les groupes des planches données. Renvoie le nombre de planches déliées. */
export function unlinkBoards(boards: Board[], ids: readonly string[]): number {
  const set = new Set(ids);
  const groups = new Set<string>();
  for (const b of boards) if (set.has(b.id) && b.groupId) groups.add(b.groupId);
  let n = 0;
  for (const b of boards) {
    if (b.groupId && groups.has(b.groupId)) { delete b.groupId; n++; }
  }
  return n;
}

/** Retire le groupe des planches restées seules (après une suppression, par exemple). */
export function cleanupGroups(boards: Board[]): void {
  const count = new Map<string, number>();
  for (const b of boards) if (b.groupId) count.set(b.groupId, (count.get(b.groupId) ?? 0) + 1);
  for (const b of boards) if (b.groupId && (count.get(b.groupId) ?? 0) < 2) delete b.groupId;
}

/** Copies : chaque groupe d'origine reçoit un nouvel identifiant (les copies forment leur propre groupe). */
export function regroupCopies(copies: Board[], newId: () => string): void {
  const map = new Map<string, string>();
  for (const c of copies) {
    if (!c.groupId) continue;
    let g = map.get(c.groupId);
    if (!g) { g = newId(); map.set(c.groupId, g); }
    c.groupId = g;
  }
  cleanupGroups(copies);
}

export interface NudgeAxes {
  /** ← / → */
  horizontal: { axis: Axis; sign: 1 | -1 };
  /** ↑ / ↓ */
  vertical: { axis: Axis; sign: 1 | -1 };
  /** Page↑ / Page↓ : l'axe restant, sens positif vers le haut. */
  depth: { axis: Axis; sign: 1 };
}

/**
 * Axes du monde déplacés par les flèches, d'après les vecteurs « droite » et « haut » de la caméra :
 * → suit l'axe le plus proche de la droite de l'écran, ↑ l'axe restant le plus proche du haut.
 */
export function nudgeAxes(right: Vec3, up: Vec3): NudgeAxes {
  const dominant = (v: Vec3, exclude: Axis | null): Axis => {
    let best: Axis = exclude === 0 ? 1 : 0;
    for (const a of [0, 1, 2] as Axis[]) if (a !== exclude && Math.abs(v[a]) > Math.abs(v[best])) best = a;
    return best;
  };
  const h = dominant(right, null);
  const v = dominant(up, h);
  const d = ([0, 1, 2] as Axis[]).find((a) => a !== h && a !== v)!;
  return {
    horizontal: { axis: h, sign: right[h] < 0 ? -1 : 1 },
    vertical: { axis: v, sign: up[v] < 0 ? -1 : 1 },
    depth: { axis: d, sign: 1 },
  };
}

/** Pas du déplacement aux flèches (mm) : 1 ; Maj = 10 ; Alt = 0,1. */
export function nudgeStep(e: { shiftKey: boolean; altKey: boolean }): number {
  if (e.altKey) return 0.1;
  return e.shiftKey ? 10 : 1;
}
