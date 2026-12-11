/** Taille d'une image exportée (pure, testée). */

export const MAX_EXPORT_SIZE = 8192;

export type SizeMode = 1 | 2 | 4 | 'custom';

/**
 * Taille en pixels de l'export PNG. `base` = taille actuelle de la vue (pixels du canvas).
 * Les multiplicateurs (1×, 2×, 4×) et la largeur personnalisée conservent le rapport largeur/hauteur.
 * Aucune dimension ne dépasse `max` (8192 par défaut, ou la limite du GPU si plus petite) :
 * l'image est réduite proportionnellement et `clamped` vaut true.
 */
export function exportSize(base: { width: number; height: number }, mode: SizeMode, customWidth?: number, max = MAX_EXPORT_SIZE): { width: number; height: number; clamped: boolean } {
  // Valeurs non finies (NaN, ±Infinity) : erreur claire plutôt qu'une image NaN × NaN.
  if (!Number.isFinite(base.width) || !Number.isFinite(base.height)) throw new RangeError('Taille de la vue invalide.');
  if (Number.isNaN(max)) throw new RangeError('Limite de taille du rendu invalide.');
  const bw = Math.max(1, Math.round(base.width));
  const bh = Math.max(1, Math.round(base.height));
  let w: number;
  if (mode === 'custom') {
    const c = Number(customWidth);
    if (!Number.isFinite(c) || c < 1) throw new RangeError('Largeur personnalisée invalide.');
    w = Math.round(c);
  } else {
    w = bw * mode;
  }
  let h = (w * bh) / bw;
  let clamped = false;
  const limit = Math.max(1, Math.floor(Math.min(max, MAX_EXPORT_SIZE)));
  if (w > limit || h > limit) {
    const k = Math.min(limit / w, limit / h);
    w *= k;
    h *= k;
    clamped = true;
  }
  return { width: Math.max(1, Math.min(limit, Math.round(w))), height: Math.max(1, Math.min(limit, Math.round(h))), clamped };
}
