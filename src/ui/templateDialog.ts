/** Boîte de dialogue des gabarits : saisie des dimensions puis génération des planches. */
import type { Board } from '../core/model';
import {
  caisson, etagere, pieds, tiroir, DEFAULT_CAISSON, DEFAULT_ETAGERE, DEFAULT_PIEDS, DEFAULT_TIROIR, TemplateError,
  type Footprint,
} from '../core/templates';
import { h, parseNumber } from './dom';

export type TemplateKind = 'caisson' | 'etagere' | 'tiroir' | 'pieds';

/** Contexte des gabarits posés sur un meuble existant (pieds). */
export interface TemplateContext {
  /** Emprise du meuble visé. */
  footprint: Footprint;
  /** Dessous du meuble visé (mm). Les pieds vont du sol jusque-là, ou plus haut si le meuble doit être surélevé. */
  bottomY: number;
  /** Texte d'explication affiché dans le dialogue. */
  note?: string;
}

/** Emprise par défaut quand il n'y a aucun meuble (celle du caisson par défaut). */
const DEFAULT_CONTEXT: TemplateContext = {
  footprint: { minX: -DEFAULT_CAISSON.largeur / 2, maxX: DEFAULT_CAISSON.largeur / 2, minZ: -DEFAULT_CAISSON.profondeur / 2, maxZ: DEFAULT_CAISSON.profondeur / 2 },
  bottomY: 0,
};

interface FieldDef {
  key: string;
  label: string;
  unit?: string;
  type?: 'number' | 'checkbox';
}

const DEFS: Record<TemplateKind, { title: string; fields: FieldDef[]; defaults: Record<string, number | boolean>; build: (v: Record<string, number | boolean>, ctx: TemplateContext) => Board[] }> = {
  pieds: {
    title: 'Pieds',
    fields: [
      { key: 'hauteur', label: 'Hauteur des pieds', unit: 'mm' },
      { key: 'diametreHaut', label: 'Diamètre en haut', unit: 'mm' },
      { key: 'diametreBas', label: 'Diamètre en bas (= haut : cylindre)', unit: 'mm' },
      { key: 'retrait', label: 'Retrait depuis les bords', unit: 'mm' },
    ],
    defaults: { ...DEFAULT_PIEDS },
    // Haut des pieds sous le meuble ; s'il repose trop bas, l'éditeur le surélève jusque-là.
    build: (v, ctx) => pieds(v as never, ctx.footprint, Math.max(ctx.bottomY, v.hauteur as number)),
  },
  caisson: {
    title: 'Caisson',
    fields: [
      { key: 'largeur', label: 'Largeur (L)', unit: 'mm' },
      { key: 'hauteur', label: 'Hauteur (H)', unit: 'mm' },
      { key: 'profondeur', label: 'Profondeur (P)', unit: 'mm' },
      { key: 'epaisseur', label: 'Épaisseur des panneaux', unit: 'mm' },
      { key: 'fond', label: 'Panneau de fond', type: 'checkbox' },
      { key: 'epaisseurFond', label: 'Épaisseur du fond (3–8)', unit: 'mm' },
    ],
    defaults: { ...DEFAULT_CAISSON },
    build: (v) => caisson(v as never),
  },
  etagere: {
    title: 'Étagère',
    fields: [
      { key: 'largeur', label: 'Largeur (L)', unit: 'mm' },
      { key: 'hauteur', label: 'Hauteur (H)', unit: 'mm' },
      { key: 'profondeur', label: 'Profondeur (P)', unit: 'mm' },
      { key: 'epaisseur', label: 'Épaisseur', unit: 'mm' },
      { key: 'tablettes', label: 'Nombre de tablettes' },
    ],
    defaults: { ...DEFAULT_ETAGERE },
    build: (v) => etagere(v as never),
  },
  tiroir: {
    title: 'Tiroir simple',
    fields: [
      { key: 'largeur', label: 'Largeur (L)', unit: 'mm' },
      { key: 'hauteur', label: 'Hauteur (H)', unit: 'mm' },
      { key: 'profondeur', label: 'Profondeur (P)', unit: 'mm' },
      { key: 'epaisseurFacade', label: 'Épaisseur façade', unit: 'mm' },
      { key: 'epaisseurCotes', label: 'Épaisseur côtés / arrière', unit: 'mm' },
      { key: 'epaisseurFond', label: 'Épaisseur du fond', unit: 'mm' },
    ],
    defaults: { ...DEFAULT_TIROIR },
    build: (v) => tiroir(v as never),
  },
};

/** Dernières valeurs saisies, par gabarit (pratique pour enchaîner). */
const lastValues: Partial<Record<TemplateKind, Record<string, number | boolean>>> = {};

/** Ouvre la boîte de dialogue ; renvoie les planches générées ou null si annulé. */
export function openTemplateDialog(kind: TemplateKind, ctx: TemplateContext = DEFAULT_CONTEXT): Promise<Board[] | null> {
  const def = DEFS[kind];
  const values = { ...(lastValues[kind] ?? def.defaults) };
  return new Promise((resolve) => {
    const dialog = h('dialog', { className: 'template-dialog' });
    const form = h('form', { method: 'dialog' });
    const grid = h('div', { className: 'grid' });
    const inputs = new Map<string, HTMLInputElement>();
    for (const f of def.fields) {
      if (f.type === 'checkbox') {
        const input = h('input', { type: 'checkbox', checked: Boolean(values[f.key]), id: `tpl-${f.key}` });
        inputs.set(f.key, input);
        grid.append(h('label', { className: 'check' }, input, f.label));
      } else {
        const input = h('input', { type: 'text', inputMode: 'decimal', value: String(values[f.key]), id: `tpl-${f.key}` });
        inputs.set(f.key, input);
        grid.append(h('label', { htmlFor: `tpl-${f.key}` }, f.label), input, h('span', { className: 'unit' }, f.unit ?? ''));
      }
    }
    const fondToggle = inputs.get('fond');
    const fondInput = inputs.get('epaisseurFond');
    if (kind === 'caisson' && fondToggle && fondInput) {
      const sync = () => { fondInput.disabled = !fondToggle.checked; };
      fondToggle.addEventListener('change', sync);
      sync();
    }
    const error = h('div', { className: 'error' });
    const cancel = h('button', { type: 'button' }, 'Annuler');
    const ok = h('button', { type: 'submit', className: 'primary' }, 'Insérer');
    form.append(h('h3', {}, `Gabarit : ${def.title}`), ...(ctx.note ? [h('p', { className: 'note' }, ctx.note)] : []), grid, error, h('div', { className: 'actions' }, cancel, ok));
    dialog.append(form);
    document.body.append(dialog);

    const close = (result: Board[] | null) => {
      dialog.close();
      dialog.remove();
      resolve(result);
    };
    cancel.addEventListener('click', () => close(null));
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(null); });
    dialog.addEventListener('keydown', (e) => e.stopPropagation());
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v: Record<string, number | boolean> = {};
      for (const f of def.fields) {
        const input = inputs.get(f.key)!;
        if (f.type === 'checkbox') v[f.key] = input.checked;
        else if (input.disabled) {
          // Champ désactivé (ex. épaisseur du fond sans fond) : ignoré, valeur par défaut conservée.
          v[f.key] = (lastValues[kind] ?? def.defaults)[f.key] ?? def.defaults[f.key];
        } else {
          const n = parseNumber(input.value);
          if (!Number.isFinite(n)) {
            error.textContent = input.value.trim() === '' ? `« ${f.label} » : champ vide.` : `« ${f.label} » : nombre invalide.`;
            input.focus();
            return;
          }
          v[f.key] = n;
        }
      }
      try {
        const boards = def.build(v, ctx);
        lastValues[kind] = v;
        close(boards);
      } catch (err) {
        error.textContent = err instanceof TemplateError ? err.message : `Erreur : ${String(err)}`;
      }
    });
    dialog.showModal();
    (grid.querySelector('input[type=text]') as HTMLInputElement | null)?.select();
  });
}

/** Génère les planches d'un gabarit avec ses valeurs par défaut (sans dialogue). */
export function buildDefaultTemplate(kind: TemplateKind): Board[] {
  return DEFS[kind].build({ ...DEFS[kind].defaults }, DEFAULT_CONTEXT);
}
