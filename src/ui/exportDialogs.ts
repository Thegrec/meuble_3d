/**
 * Boîtes de dialogue de l'étape 3 : avertissements, aperçu de la liste de découpe, options de
 * l'export PNG, aide des raccourcis clavier.
 */
import { formatAreaFr, formatNumberFr, type CutList } from '../core/cutlist';
import { exportSize, MAX_EXPORT_SIZE, type SizeMode } from '../core/exportSize';
import { h, parseNumber } from './dom';

/** Ouvre un <dialog> modal ; `close` le ferme et le retire du document. */
function modal(className: string, build: (close: () => void) => Node[], onCancel?: () => void): { dialog: HTMLDialogElement; close: () => void } {
  const dialog = h('dialog', { className });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    dialog.close();
    dialog.remove();
  };
  dialog.append(...build(close));
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); onCancel?.(); });
  // Les raccourcis de l'éditeur ne doivent pas réagir pendant le dialogue.
  dialog.addEventListener('keydown', (e) => e.stopPropagation());
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, close };
}

/** Message d'information (liste d'avertissements, etc.) avec un seul bouton. */
export function infoDialog(title: string, intro: string, items: string[] = []): Promise<void> {
  return new Promise((resolve) => {
    const { dialog } = modal('confirm-dialog info-dialog', (close) => {
      const ok = h('button', { type: 'button', className: 'primary' }, 'OK');
      ok.addEventListener('click', () => { close(); resolve(); });
      return [
        h('h3', {}, title),
        h('div', { className: 'message' },
          h('p', {}, intro),
          items.length ? h('ul', { className: 'warn-list' }, ...items.map((t) => h('li', {}, t))) : null),
        h('div', { className: 'actions' }, ok),
      ];
    }, resolve);
    dialog.querySelector<HTMLButtonElement>('button.primary')?.focus();
  });
}

/** Aperçu de la liste de découpe ; renvoie true si l'utilisateur clique « Exporter CSV ». */
/** `hardware` : lignes de quincaillerie d'assemblage (« 16 tourillons Ø8 »…). */
export function cutListDialog(list: CutList, projectName: string, hardware: string[] = []): Promise<boolean> {
  return new Promise((resolve) => {
    const { dialog } = modal('cutlist-dialog', (close) => {
      const cancel = h('button', { type: 'button' }, 'Fermer');
      const ok = h('button', { type: 'button', className: 'primary', id: 'btn-cutlist-export' }, 'Exporter CSV');
      cancel.addEventListener('click', () => { close(); resolve(false); });
      ok.addEventListener('click', () => { close(); resolve(true); });
      ok.disabled = list.rows.length === 0;
      const pieces = list.rows.reduce((n, r) => n + r.quantity, 0);
      const head = h('tr', {}, ...['Nom', 'Longueur', 'Largeur', 'Épaisseur', 'Matériau', 'Chants', 'Sens du fil', 'Qté']
        .map((t, i) => h('th', { className: i >= 1 && i <= 3 || i === 7 ? 'num' : '' }, t)));
      const body = h('tbody', {}, ...list.rows.map((r) => h('tr', {},
        h('td', { className: 'name' }, r.names.join(', ')),
        h('td', { className: 'num' }, formatNumberFr(r.length)),
        h('td', { className: 'num' }, formatNumberFr(r.width)),
        h('td', { className: 'num' }, formatNumberFr(r.thickness)),
        h('td', {}, r.material),
        h('td', { className: 'muted' }, r.edges),
        h('td', { className: 'muted' }, r.grain),
        h('td', { className: 'num qty' }, String(r.quantity)),
      )));
      const totals = h('table', { className: 'cut-table totals' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Matériau'), h('th', { className: 'num' }, 'Surface (m²)'), h('th', { className: 'num' }, 'Pièces'))),
        h('tbody', {}, ...list.totals.map((t) => h('tr', {},
          h('td', {}, t.material), h('td', { className: 'num' }, formatAreaFr(t.areaM2)), h('td', { className: 'num' }, String(t.pieces))))));
      return [
        h('h3', {}, `Liste de découpe — ${projectName}`),
        h('p', { className: 'cut-summary' }, list.rows.length
          ? `${pieces} pièce(s), ${list.rows.length} ligne(s). Dimensions en mm ; longueur = sens du fil. Planches identiques regroupées.`
          : 'Aucune planche dans le meuble.'),
        h('div', { className: 'cut-scroll' },
          h('table', { className: 'cut-table', id: 'cutlist-table' }, h('thead', {}, head), body),
          list.totals.length ? h('h4', {}, 'Surface par matériau') : null,
          list.totals.length ? totals : null,
          hardware.length ? h('h4', {}, 'Quincaillerie d\'assemblage') : null,
          hardware.length ? h('ul', { className: 'hardware', id: 'cutlist-hardware' }, ...hardware.map((t) => h('li', {}, t))) : null),
        h('div', { className: 'actions' }, cancel, ok),
      ];
    }, () => resolve(false));
    dialog.querySelector<HTMLButtonElement>('#btn-cutlist-export')?.focus();
  });
}

export interface PngOptions {
  width: number;
  height: number;
  transparent: boolean;
  ground: boolean;
}

let lastPng: { mode: SizeMode; custom: number; transparent: boolean; ground: boolean } = { mode: 2, custom: 3840, transparent: false, ground: true };

/** Options de l'export PNG ; renvoie null si annulé. */
export function pngDialog(base: { width: number; height: number }, gpuMax: number): Promise<PngOptions | null> {
  return new Promise((resolve) => {
    const max = Math.min(MAX_EXPORT_SIZE, gpuMax);
    const { dialog } = modal('png-dialog', (close) => {
      const radios = ([1, 2, 4, 'custom'] as SizeMode[]).map((mode) => {
        const r = h('input', { type: 'radio', name: 'png-size', value: String(mode), checked: lastPng.mode === mode, id: `png-size-${mode}` });
        return r;
      });
      const custom = h('input', { type: 'text', inputMode: 'numeric', id: 'png-custom-width', value: String(lastPng.custom) });
      const transparent = h('input', { type: 'checkbox', id: 'png-transparent', checked: lastPng.transparent });
      const ground = h('input', { type: 'checkbox', id: 'png-ground', checked: lastPng.ground });
      const info = h('div', { className: 'png-info', id: 'png-info' });
      const err = h('div', { className: 'error' });
      const ok = h('button', { type: 'button', className: 'primary', id: 'btn-png-export' }, 'Exporter PNG');
      const cancel = h('button', { type: 'button' }, 'Annuler');
      const mode = (): SizeMode => {
        const v = radios.find((r) => r.checked)?.value ?? '2';
        return v === 'custom' ? 'custom' : (Number(v) as 1 | 2 | 4);
      };
      let lastError = '';
      const compute = () => {
        try {
          lastError = '';
          return exportSize(base, mode(), parseNumber(custom.value), max);
        } catch (e) {
          lastError = e instanceof Error ? e.message : String(e);
          return null;
        }
      };
      const update = () => {
        custom.disabled = mode() !== 'custom';
        const s = compute();
        err.textContent = s ? '' : lastError || 'Largeur personnalisée invalide.';
        info.textContent = s ? `Image : ${s.width} × ${s.height} px${s.clamped ? ` (réduite à la limite de ${max} px)` : ''}` : '';
        ok.disabled = !s;
      };
      for (const r of radios) r.addEventListener('change', update);
      custom.addEventListener('input', update);
      cancel.addEventListener('click', () => { close(); resolve(null); });
      ok.addEventListener('click', () => {
        const s = compute();
        if (!s) return;
        lastPng = { mode: mode(), custom: parseNumber(custom.value) || lastPng.custom, transparent: transparent.checked, ground: ground.checked };
        close();
        resolve({ width: s.width, height: s.height, transparent: transparent.checked, ground: ground.checked });
      });
      const labels: Record<string, string> = { 1: `1× (${base.width} × ${base.height})`, 2: '2×', 4: '4×', custom: 'Largeur :' };
      queueMicrotask(update);
      return [
        h('h3', {}, 'Exporter une image PNG'),
        h('p', { className: 'muted' }, 'Rendu de la vue actuelle, sans gizmo, grille ni contour de sélection.'),
        h('fieldset', { className: 'png-sizes' }, h('legend', {}, 'Résolution'),
          ...radios.map((r) => h('label', { className: 'radio', htmlFor: r.id }, r, labels[r.value],
            r.value === 'custom' ? h('span', { className: 'custom' }, custom, ` px (≤ ${max})`) : null))),
        h('label', { className: 'check', htmlFor: 'png-transparent' }, transparent, 'Fond transparent'),
        h('label', { className: 'check', htmlFor: 'png-ground' }, ground, 'Inclure le sol et les ombres'),
        info, err,
        h('div', { className: 'actions' }, cancel, ok),
      ];
    }, () => resolve(null));
    dialog.querySelector<HTMLButtonElement>('#btn-png-export')?.focus();
  });
}

export const SHORTCUTS: [string, string][] = [
  ['Ctrl+N', 'Nouveau projet (application de bureau)'],
  ['Ctrl+O', 'Ouvrir un projet…'],
  ['Ctrl+S', 'Enregistrer'],
  ['Ctrl+Maj+S', 'Enregistrer sous…'],
  ['Ctrl+Z', 'Annuler'],
  ['Ctrl+Y / Ctrl+Maj+Z', 'Rétablir'],
  ['Ctrl+D', 'Dupliquer la sélection'],
  ['Ctrl+A', 'Tout sélectionner'],
  ['Suppr / Retour arrière', 'Supprimer la sélection'],
  ['P', 'Profil d\'arête : quart de rond, chanfrein 45° ou feuillure (tenon) sur les arêtes cliquées'],
  ['T', 'Percer : trou rond ou carré au point cliqué sur une face'],
  ['U', 'Rainurer : rainure d\'un bout à l\'autre d\'une face, parallèle au bord le plus proche'],
  ['A', 'Assembler : tourillons ou lamellos sur les jonctions des planches sélectionnées'],
  ['Échap', 'Terminer Percer, Rainurer ou Profil d\'arête / annuler Joindre / fermer la Charnière, sinon désélectionner'],
  ['Ctrl+L / Ctrl+Maj+L', 'Lier / délier la sélection'],
  ['J', 'Joindre : arête de la pièce fixe, puis arête de la pièce à déplacer (collées puis liées) ; ensuite, panneau Charnière pour la faire pivoter autour de l\'arête'],
  ['Alt+clic', 'Sélectionner une seule planche d\'un groupe lié'],
  ['Clic molette glissé', 'Sur une planche : la déplacer avec son groupe lié ou la sélection (Alt : seule ; Maj : à l\'horizontale)'],
  ['← → ↑ ↓', 'Outil Déplacer : ajuster la position de 1 mm (Maj : 10 mm, Alt : 0,1 mm)'],
  ['Page↑ / Page↓', 'Outil Déplacer : ajuster sur le troisième axe'],
  ['G', 'Outil Déplacer'],
  ['R', 'Outil Pivoter'],
  ['F', 'Cadrer tout'],
  ['Maj+clic', 'Ajouter / retirer de la sélection'],
  ['Double-clic (liste)', 'Renommer une planche'],
  ['? ou F1', 'Afficher cette aide'],
];

export function shortcutsDialog(): void {
  const { dialog } = modal('shortcuts-dialog', (close) => {
    const ok = h('button', { type: 'button', className: 'primary' }, 'Fermer');
    ok.addEventListener('click', close);
    return [
      h('h3', {}, 'Raccourcis clavier'),
      h('table', { className: 'shortcuts' }, h('tbody', {}, ...SHORTCUTS.map(([k, d]) => h('tr', {},
        h('td', {}, ...k.split(' / ').flatMap((part, i) => [i ? ' / ' : '', h('kbd', {}, part)])), h('td', {}, d))))),
      h('p', { className: 'muted' }, 'Vue 3D : clic gauche pour tourner, clic droit pour déplacer, molette pour zoomer. Sur macOS, Cmd remplace Ctrl.'),
      h('div', { className: 'actions' }, ok),
    ];
  });
  dialog.querySelector<HTMLButtonElement>('button.primary')?.focus();
}
