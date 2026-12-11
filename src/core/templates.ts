/**
 * Gabarits de meubles (purs). Chaque fonction renvoie des planches assemblées sans chevauchement.
 * Repère commun : meuble centré en X et en Z, posé sur le sol (Y = 0), façade vers +Z.
 * Toutes les cotes sont en mm et désignent l'encombrement hors tout.
 */
import { createBoard, TAPER_MIN, type Board, type Vec3 } from './model';

export interface CaissonParams {
  largeur: number;
  hauteur: number;
  profondeur: number;
  epaisseur: number;
  /** Panneau de fond rapporté à l'arrière (inclus dans la profondeur). */
  fond: boolean;
  /** Épaisseur du fond (3 à 8 mm). */
  epaisseurFond: number;
}

export interface EtagereParams {
  largeur: number;
  hauteur: number;
  profondeur: number;
  epaisseur: number;
  /** Nombre de tablettes intermédiaires (hors dessus et dessous). */
  tablettes: number;
}

export interface TiroirParams {
  largeur: number;
  hauteur: number;
  profondeur: number;
  epaisseurFacade: number;
  epaisseurCotes: number;
  epaisseurFond: number;
}

export const DEFAULT_CAISSON: CaissonParams = {
  largeur: 600, hauteur: 720, profondeur: 560, epaisseur: 18, fond: true, epaisseurFond: 5,
};
export const DEFAULT_ETAGERE: EtagereParams = {
  largeur: 800, hauteur: 1800, profondeur: 300, epaisseur: 18, tablettes: 4,
};
export const DEFAULT_TIROIR: TiroirParams = {
  largeur: 500, hauteur: 160, profondeur: 450, epaisseurFacade: 18, epaisseurCotes: 12, epaisseurFond: 5,
};

export interface PiedsParams {
  hauteur: number;
  /** Diamètre en haut (contre le meuble). */
  diametreHaut: number;
  /** Diamètre en bas (au sol) ; égal au haut = cylindre droit. */
  diametreBas: number;
  /** Distance entre le bord du meuble et le bord du pied (en haut), en X et en Z. */
  retrait: number;
}

export const DEFAULT_PIEDS: PiedsParams = { hauteur: 150, diametreHaut: 50, diametreBas: 30, retrait: 30 };

/** Emprise au sol (en mm) sous laquelle poser les pieds. */
export interface Footprint {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export class TemplateError extends Error {}

function positive(label: string, v: number): void {
  if (!Number.isFinite(v) || v <= 0) throw new TemplateError(`${label} doit être un nombre strictement positif.`);
}

function board(name: string, size: Vec3, position: Vec3): Board {
  return createBoard({ name, size, position });
}

/**
 * Quatre pieds cylindriques ou coniques aux coins de l'emprise, retrait compris, le haut des pieds
 * à `topY` (dessous du meuble). Le haut du pied a le plus grand diamètre (cône qui s'affine vers le sol).
 */
export function pieds(p: PiedsParams, fp: Footprint, topY = p.hauteur, prefix = 'Pied'): Board[] {
  positive('La hauteur', p.hauteur);
  positive('Le diamètre du haut', p.diametreHaut);
  positive('Le diamètre du bas', p.diametreBas);
  if (!Number.isFinite(p.retrait) || p.retrait < 0) throw new TemplateError('Le retrait doit être un nombre positif ou nul.');
  if (p.diametreBas > p.diametreHaut) {
    throw new TemplateError('Le diamètre du bas ne peut pas dépasser celui du haut (pour un pied évasé, pivotez-le ensuite de 180°).');
  }
  const taper = p.diametreBas / p.diametreHaut;
  if (taper < TAPER_MIN) throw new TemplateError(`Le diamètre du bas doit valoir au moins ${TAPER_MIN * 100} % de celui du haut.`);
  const d = p.diametreHaut;
  const off = p.retrait + d / 2;
  if (fp.maxX - fp.minX < 2 * off || fp.maxZ - fp.minZ < 2 * off) {
    throw new TemplateError('Le meuble est trop petit pour ces pieds : réduisez le diamètre ou le retrait.');
  }
  const y = topY - p.hauteur / 2;
  const corners: [string, number, number][] = [
    ['avant gauche', fp.minX + off, fp.maxZ - off],
    ['avant droit', fp.maxX - off, fp.maxZ - off],
    ['arrière gauche', fp.minX + off, fp.minZ + off],
    ['arrière droit', fp.maxX - off, fp.minZ + off],
  ];
  return corners.map(([label, x, z]) => createBoard({
    name: `${prefix} ${label}`, size: [d, p.hauteur, d], position: [x, y, z], shape: 'cylinder', taper,
  }));
}

/** Caisson : 2 côtés pleine hauteur, dessus et dessous entre les côtés, fond optionnel à l'arrière. */
export function caisson(p: CaissonParams, prefix = 'Caisson'): Board[] {
  positive('La largeur', p.largeur);
  positive('La hauteur', p.hauteur);
  positive('La profondeur', p.profondeur);
  positive("L'épaisseur", p.epaisseur);
  const { largeur: L, hauteur: H, profondeur: P, epaisseur: e } = p;
  const ef = p.fond ? p.epaisseurFond : 0;
  if (p.fond && (!Number.isFinite(ef) || ef < 3 || ef > 8)) {
    throw new TemplateError("L'épaisseur du fond doit être comprise entre 3 et 8 mm.");
  }
  if (L <= 2 * e) throw new TemplateError('La largeur doit dépasser deux épaisseurs.');
  if (H <= 2 * e) throw new TemplateError('La hauteur doit dépasser deux épaisseurs.');
  if (P <= ef) throw new TemplateError("La profondeur doit dépasser l'épaisseur du fond.");
  // Sinon l'épaisseur détectée (plus petite dimension) ne serait plus celle des panneaux.
  if (P - ef <= e) throw new TemplateError("L'épaisseur des panneaux doit être inférieure à la profondeur utile (profondeur moins le fond).");
  if (L - 2 * e <= e) throw new TemplateError("L'épaisseur des panneaux doit être inférieure à la largeur utile (largeur moins deux épaisseurs).");
  if (H <= e) throw new TemplateError("L'épaisseur des panneaux doit être inférieure à la hauteur.");
  if (p.fond && (ef >= L || ef >= H)) throw new TemplateError("L'épaisseur du fond doit être inférieure à la largeur et à la hauteur.");

  const Pc = P - ef; // profondeur de la caisse (devant le fond)
  const zc = -P / 2 + ef + Pc / 2; // centre de la caisse en Z
  const xs = L / 2 - e / 2;
  const boards: Board[] = [
    board(`${prefix} — Côté gauche`, [e, H, Pc], [-xs, H / 2, zc]),
    board(`${prefix} — Côté droit`, [e, H, Pc], [xs, H / 2, zc]),
    board(`${prefix} — Dessous`, [L - 2 * e, e, Pc], [0, e / 2, zc]),
    board(`${prefix} — Dessus`, [L - 2 * e, e, Pc], [0, H - e / 2, zc]),
  ];
  if (p.fond) boards.push(board(`${prefix} — Fond`, [L, H, ef], [0, H / 2, -P / 2 + ef / 2]));
  return boards;
}

/** Étagère : 2 montants, dessus, dessous et N tablettes régulièrement espacées. */
export function etagere(p: EtagereParams, prefix = 'Étagère'): Board[] {
  positive('La largeur', p.largeur);
  positive('La hauteur', p.hauteur);
  positive('La profondeur', p.profondeur);
  positive("L'épaisseur", p.epaisseur);
  const n = Math.round(p.tablettes);
  if (!Number.isFinite(n) || n < 0 || n > 50) throw new TemplateError('Le nombre de tablettes doit être compris entre 0 et 50.');
  const { largeur: L, hauteur: H, profondeur: P, epaisseur: e } = p;
  if (L <= 2 * e) throw new TemplateError('La largeur doit dépasser deux épaisseurs.');
  if (P <= e) throw new TemplateError("L'épaisseur doit être inférieure à la profondeur.");
  if (L - 2 * e <= e) throw new TemplateError("L'épaisseur doit être inférieure à la largeur utile (largeur moins deux épaisseurs).");
  if (H <= e) throw new TemplateError("L'épaisseur doit être inférieure à la hauteur.");
  const gap = (H - 2 * e - n * e) / (n + 1);
  if (gap <= 0) throw new TemplateError('La hauteur est insuffisante pour ce nombre de tablettes.');

  const xs = L / 2 - e / 2;
  const boards: Board[] = [
    board(`${prefix} — Montant gauche`, [e, H, P], [-xs, H / 2, 0]),
    board(`${prefix} — Montant droit`, [e, H, P], [xs, H / 2, 0]),
    board(`${prefix} — Dessous`, [L - 2 * e, e, P], [0, e / 2, 0]),
    board(`${prefix} — Dessus`, [L - 2 * e, e, P], [0, H - e / 2, 0]),
  ];
  for (let i = 0; i < n; i++) {
    const y = e + gap * (i + 1) + e * i + e / 2;
    boards.push(board(`${prefix} — Tablette ${i + 1}`, [L - 2 * e, e, P], [0, y, 0]));
  }
  return boards;
}

/**
 * Tiroir simple : façade pleine (L × H) à l'avant ; derrière, un caisson ouvert en haut :
 * fond sous les côtés (pleine largeur), côtés posés sur le fond, arrière entre les côtés
 * (épaisseur des côtés).
 */
export function tiroir(p: TiroirParams, prefix = 'Tiroir'): Board[] {
  positive('La largeur', p.largeur);
  positive('La hauteur', p.hauteur);
  positive('La profondeur', p.profondeur);
  positive("L'épaisseur de façade", p.epaisseurFacade);
  positive("L'épaisseur des côtés", p.epaisseurCotes);
  positive("L'épaisseur du fond", p.epaisseurFond);
  const { largeur: L, hauteur: H, profondeur: P, epaisseurFacade: ea, epaisseurCotes: ec, epaisseurFond: ef } = p;
  const D = P - ea; // profondeur du corps derrière la façade
  if (D <= 2 * ec) throw new TemplateError('La profondeur est insuffisante.');
  if (L <= 2 * ec) throw new TemplateError('La largeur doit dépasser deux épaisseurs de côté.');
  if (H <= ef) throw new TemplateError("La hauteur doit dépasser l'épaisseur du fond.");
  if (L <= ea || H <= ea) throw new TemplateError("L'épaisseur de façade doit être inférieure à la largeur et à la hauteur.");
  if (D <= ec || H - ef <= ec || L - 2 * ec <= ec) {
    throw new TemplateError("L'épaisseur des côtés doit être inférieure à la profondeur, à la hauteur et à la largeur utiles.");
  }
  if (D <= ef || L <= ef) throw new TemplateError("L'épaisseur du fond doit être inférieure à la profondeur utile et à la largeur.");

  const zBody = -P / 2 + D / 2;
  const hs = H - ef; // hauteur des côtés et de l'arrière
  const ys = ef + hs / 2;
  const xs = L / 2 - ec / 2;
  return [
    board(`${prefix} — Façade`, [L, H, ea], [0, H / 2, P / 2 - ea / 2]),
    board(`${prefix} — Fond`, [L, ef, D], [0, ef / 2, zBody]),
    board(`${prefix} — Côté gauche`, [ec, hs, D], [-xs, ys, zBody]),
    board(`${prefix} — Côté droit`, [ec, hs, D], [xs, ys, zBody]),
    board(`${prefix} — Arrière`, [L - 2 * ec, hs, ec], [0, ys, -P / 2 + ec / 2]),
  ];
}
