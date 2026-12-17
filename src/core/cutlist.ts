/**
 * Liste de découpe (pure, testée).
 * - Longueur = dimension le long du fil (selon `grain`, voir grainAxis), Largeur = l'autre
 *   dimension de la face, Épaisseur = plus petite dimension. La rotation de la planche n'intervient pas.
 * - Planches identiques regroupées : dimensions arrondies au 0,1 mm, mêmes matériaux faces/chants
 *   (par identifiant ; homonymes affichés « Chêne (2) »), même sens du fil. Chant au matériau
 *   introuvable = matériau des faces. Noms concaténés (« Côté gauche, Côté droit »).
 * - Tri par matériau (ordre alphabétique français) puis taille décroissante.
 * - CSV pour Excel FR : séparateur « ; », UTF-8 avec BOM, décimales à virgule, fins de ligne CRLF.
 */
import { grainAxis, isCylinder, thicknessAxis, type Axis, type Board } from './model';

export const DEFAULT_MATERIAL_LABEL = 'Bois par défaut';
/** « Sens du fil » d'une pièce cylindrique ou conique : à tourner dans un carrelet de ces dimensions. */
export const TURNED_LABEL = 'Pièce tournée (carrelet)';
export const SAME_AS_FACES_LABEL = 'Identique aux faces';

export const CSV_HEADER = ['Nom', 'Longueur (mm)', 'Largeur (mm)', 'Épaisseur (mm)', 'Matériau', 'Chants', 'Sens du fil', 'Quantité'] as const;
export const CSV_TOTAL_HEADER = ['Matériau', 'Surface (m²)', 'Pièces'] as const;

export interface CutRow {
  /** Noms des planches regroupées. */
  names: string[];
  length: number;
  width: number;
  thickness: number;
  material: string;
  /** Matériau des chants, ou SAME_AS_FACES_LABEL. */
  edges: string;
  /** Libellé du sens du fil. */
  grain: string;
  quantity: number;
}

export interface MaterialTotal {
  material: string;
  /** Surface des faces (longueur × largeur × quantité), en m². */
  areaM2: number;
  pieces: number;
}

export interface CutList {
  rows: CutRow[];
  totals: MaterialTotal[];
}

/** Nom d'affichage d'un matériau (id → nom) ; null/inconnu → bois par défaut. */
export type MaterialNamer = (id: string | null) => string | undefined;

const collator = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });

/** Arrondi au 0,1 mm (sans -0). */
export function round1(v: number): number {
  const r = Math.round(v * 10) / 10;
  return Object.is(r, -0) ? 0 : r;
}

export function grainLabel(grain: 0 | 90): string {
  return grain === 90 ? 'Travers (90°)' : 'Long';
}

/** Dimensions de découpe d'une planche. */
export function cutDimensions(b: Pick<Board, 'size' | 'grain'> & Pick<Partial<Board>, 'shape'>): { length: number; width: number; thickness: number } {
  if (isCylinder(b)) {
    // Fil toujours dans l'axe du pied : longueur = hauteur, section = diamètres du haut.
    const [dx, h, dz] = b.size;
    return { length: round1(h), width: round1(Math.max(dx, dz)), thickness: round1(Math.min(dx, dz)) };
  }
  const t = thicknessAxis(b.size);
  const g = grainAxis(b.size, b.grain);
  const other = ([0, 1, 2] as Axis[]).find((a) => a !== t && a !== g)!;
  return { length: round1(b.size[g]), width: round1(b.size[other]), thickness: round1(b.size[t]) };
}

export function buildCutList(boards: readonly Board[], nameOf: MaterialNamer = () => undefined): CutList {
  // Regroupement par IDENTIFIANT de matériau (deux matériaux homonymes ne sont pas confondus) ;
  // matériau inconnu ou absent → bois par défaut (id null).
  const known = (id: string | null): string | null => (id && nameOf(id) !== undefined ? id : null);
  // Noms affichés : homonymes distingués par « (2) », « (3) »… dans l'ordre d'apparition.
  const labels = new Map<string | null, string>([[null, DEFAULT_MATERIAL_LABEL]]);
  const seen = new Map<string, number>([[DEFAULT_MATERIAL_LABEL.toLocaleLowerCase('fr'), 1]]);
  const label = (id: string | null): string => {
    let l = labels.get(id);
    if (l === undefined) {
      const base = nameOf(id) ?? DEFAULT_MATERIAL_LABEL;
      const k = base.toLocaleLowerCase('fr');
      const n = (seen.get(k) ?? 0) + 1;
      seen.set(k, n);
      l = n === 1 ? base : `${base} (${n})`;
      labels.set(id, l);
    }
    return l;
  };
  const groups = new Map<string, CutRow & { materialKey: string | null }>();
  // Quincaillerie (coulisses, vérins) : pas des pièces à débiter.
  for (const b of boards.filter((x) => !x.hardware)) {
    const d = cutDimensions(b);
    const faceId = known(b.materialId);
    // Chants : matériau introuvable → celui des faces (comme dans la vue 3D) ; distinct seulement
    // s'il diffère réellement des faces.
    const edgeId = b.edgeMaterialId ? known(b.edgeMaterialId) ?? faceId : faceId;
    const material = label(faceId);
    const edges = edgeId === faceId ? SAME_AS_FACES_LABEL : label(edgeId);
    // Pièce tournée (pied) : les dimensions sont celles du carrelet à débiter.
    const grain = isCylinder(b) ? TURNED_LABEL : grainLabel(b.grain);
    const key = JSON.stringify([d.length, d.width, d.thickness, faceId, edgeId === faceId ? null : edgeId, grain]);
    const g = groups.get(key);
    if (g) {
      g.quantity++;
      g.names.push(b.name);
    } else {
      groups.set(key, { names: [b.name], ...d, material, edges, grain, quantity: 1, materialKey: faceId });
    }
  }
  const sorted = [...groups.values()].sort((a, b) => collator.compare(a.material, b.material)
    || b.thickness - a.thickness
    || b.length * b.width - a.length * a.width
    || b.length - a.length
    || b.width - a.width
    || collator.compare(a.edges, b.edges)
    || collator.compare(a.names[0], b.names[0]));
  const totals = new Map<string | null, MaterialTotal>();
  for (const r of sorted) {
    const t = totals.get(r.materialKey) ?? { material: r.material, areaM2: 0, pieces: 0 };
    t.areaM2 += (r.length * r.width * r.quantity) / 1e6;
    t.pieces += r.quantity;
    totals.set(r.materialKey, t);
  }
  const rows: CutRow[] = sorted.map(({ materialKey: _k, ...r }) => r);
  return { rows, totals: [...totals.values()] };
}

/** Nombre au format français : virgule décimale, `decimals` chiffres au plus (sans zéros inutiles). */
export function formatNumberFr(v: number, decimals = 1): string {
  const f = 10 ** decimals;
  let r = Math.round(v * f) / f;
  if (Object.is(r, -0)) r = 0;
  return String(r).replace('.', ',');
}

/** Surface au format français avec exactement 3 décimales. */
export function formatAreaFr(v: number): string {
  return (Math.round(v * 1000) / 1000).toFixed(3).replace('.', ',');
}

/**
 * Échappe une cellule texte CSV : guillemets si elle contient « ; », « " », un retour à la ligne
 * ou des espaces aux bords ; guillemets doublés.
 * Injection de formules (Excel, LibreOffice) : une apostrophe est ajoutée en tête si la cellule
 * commence par `=`, `+`, `@`, une tabulation ou un retour chariot, ou par `-` SAUF si ce `-` est
 * suivi d'une lettre ou d'une espace et que la cellule ne contient aucun de `( ) | ! = + @`
 * (« -Tablette » ou « - côté » restent lisibles ; « -2+3 », « -(1) », « -cmd|' /C calc'!A0 »
 * sont neutralisés). L'apostrophe reste visible dans Excel : c'est le prix de la sécurité.
 */
export function csvCell(value: string): string {
  let s = value;
  const dash = s.startsWith('-') && !(/^-[\p{L} ]/u.test(s) && !/[()|!=+@]/.test(s));
  if (/^[=+@\t\r]/.test(s) || dash) s = `'${s}`;
  if (/[;"\r\n]/.test(s) || /^\s|\s$/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

const line = (cells: readonly string[]) => cells.join(';');

/** CSV complet (BOM inclus) : en-tête, lignes, ligne vide, section des totaux par matériau. */
export function cutListToCsv(list: CutList): string {
  const lines: string[] = [line(CSV_HEADER.map(csvCell))];
  for (const r of list.rows) {
    lines.push(line([
      csvCell(r.names.join(', ')),
      formatNumberFr(r.length),
      formatNumberFr(r.width),
      formatNumberFr(r.thickness),
      csvCell(r.material),
      csvCell(r.edges),
      csvCell(r.grain),
      String(r.quantity),
    ]));
  }
  lines.push('');
  lines.push(line(CSV_TOTAL_HEADER.map(csvCell)));
  for (const t of list.totals) lines.push(line([csvCell(t.material), formatAreaFr(t.areaM2), String(t.pieces)]));
  return `﻿${lines.join('\r\n')}\r\n`;
}
