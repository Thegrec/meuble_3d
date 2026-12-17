/** Boîte de dialogue des gabarits : saisie des dimensions puis génération des planches. */
import type { Board } from '../core/model';
import {
  caisson, etagere, pieds, tiroir, DEFAULT_CAISSON, DEFAULT_ETAGERE, DEFAULT_PIEDS, DEFAULT_TIROIR, TemplateError,
  type Footprint,
} from '../core/templates';
import { DEFAULT_JOINT_OPTIONS, planJoinery, type JointKind } from '../core/joinery';
import { DEFAULT_DOOR, fitDoors, type DoorParams } from '../core/doors';
import type { BoardHole } from '../core/holes';
import { h, parseNumber } from './dom';

export type TemplateKind = 'caisson' | 'etagere' | 'tiroir' | 'pieds' | 'porte';

/** Contexte des gabarits posés sur un meuble existant (pieds). */
export interface TemplateContext {
  /** Emprise du meuble visé. */
  footprint: Footprint;
  /** Dessous du meuble visé (mm). Les pieds vont du sol jusque-là, ou plus haut si le meuble doit être surélevé. */
  bottomY: number;
  /** Texte d'explication affiché dans le dialogue. */
  note?: string;
  /** Porte : planches du caisson visé. */
  carcass?: Board[];
  /** Porte : nouvelles listes de trous des planches du caisson (embases), remplies par le gabarit. */
  patches?: Map<string, BoardHole[]>;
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
  type?: 'number' | 'checkbox' | 'select';
  /** Choix d'une liste déroulante (valeur, libellé). */
  options?: [string, string][];
  /** Champ actif seulement si ce test sur les listes déroulantes est vrai (sinon grisé, ignoré). */
  enabledIf?: (v: Values) => boolean;
}

type Values = Record<string, number | boolean | string>;

/** Choix d'assemblage des gabarits : perçages posés sur toutes les jonctions des planches générées. */
const JOINERY_FIELD: FieldDef = {
  key: 'assemblage',
  label: 'Assemblage',
  type: 'select',
  options: [
    ['dowel', `Tourillons Ø${DEFAULT_JOINT_OPTIONS.dowelDiameter}`],
    ['biscuit', 'Lamellos n°20'],
    ['none', 'Aucun'],
  ],
};

/** Perce les jonctions des planches d'un gabarit (tourillons ou lamellos ; « none » : rien). */
export function withJoinery(boards: Board[], kind: unknown): Board[] {
  if (kind !== 'dowel' && kind !== 'biscuit') return boards;
  const res = planJoinery(boards, boards.map((b) => b.id), kind as JointKind);
  for (const b of boards) {
    const holes = res.holes.get(b.id);
    if (holes?.length) b.holes = holes;
  }
  return boards;
}

interface TemplateDef { title: string; fields: FieldDef[]; defaults: Values; build: (v: Values, ctx: TemplateContext) => Board[] }

/** Porte(s) ou abattant ajustés sur le caisson sélectionné (src/core/doors.ts). */
const PORTE_DEF: TemplateDef = {
  title: 'Porte',
  fields: [
    { key: 'type', label: 'Type', type: 'select', options: [['hinged', 'Porte à charnières'], ['flap', 'Abattant à vérins']] },
    { key: 'pose', label: 'Pose', type: 'select', options: [['applique', 'En applique'], ['encastree', 'Encastrée']] },
    { key: 'nombre', label: 'Portes', type: 'select', options: [['1', 'Une porte'], ['2', 'Deux portes']], enabledIf: (v) => v.type === 'hinged' },
    { key: 'cote', label: 'Charnières', type: 'select', options: [['gauche', 'À gauche'], ['droite', 'À droite']], enabledIf: (v) => v.type === 'hinged' && v.nombre === '1' },
    { key: 'verins', label: 'Vérins à gaz', type: 'select', options: [['2', 'Deux'], ['1', 'Un']], enabledIf: (v) => v.type === 'flap' },
    { key: 'poignee', label: 'Poignée', type: 'select', options: [['oui', 'Oui'], ['non', 'Non']] },
    { key: 'epaisseur', label: 'Épaisseur de la porte', unit: 'mm' },
    { key: 'jeu', label: 'Jeu autour de la porte', unit: 'mm' },
  ],
  defaults: { ...DEFAULT_DOOR, nombre: '1', verins: '2', poignee: 'oui' },
  build: (v, ctx) => {
    const params: DoorParams = {
      type: v.type === 'flap' ? 'flap' : 'hinged',
      pose: v.pose === 'encastree' ? 'encastree' : 'applique',
      nombre: v.nombre === '2' ? 2 : 1,
      cote: v.cote === 'droite' ? 'droite' : 'gauche',
      verins: v.verins === '1' ? 1 : 2,
      poignee: v.poignee !== 'non',
      epaisseur: Number(v.epaisseur),
      jeu: Number(v.jeu),
    };
    const fit = fitDoors(ctx.carcass ?? [], params);
    ctx.patches = fit.holes;
    return fit.boards;
  },
};

const DEFS: Record<TemplateKind, TemplateDef> = {
  porte: PORTE_DEF,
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
      JOINERY_FIELD,
    ],
    defaults: { ...DEFAULT_CAISSON, assemblage: 'dowel' },
    build: (v) => withJoinery(caisson(v as never), v.assemblage),
  },
  etagere: {
    title: 'Étagère',
    fields: [
      { key: 'largeur', label: 'Largeur (L)', unit: 'mm' },
      { key: 'hauteur', label: 'Hauteur (H)', unit: 'mm' },
      { key: 'profondeur', label: 'Profondeur (P)', unit: 'mm' },
      { key: 'epaisseur', label: 'Épaisseur', unit: 'mm' },
      { key: 'tablettes', label: 'Nombre de tablettes' },
      JOINERY_FIELD,
    ],
    defaults: { ...DEFAULT_ETAGERE, assemblage: 'dowel' },
    build: (v) => withJoinery(etagere(v as never), v.assemblage),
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
      { key: 'epaisseurCoulisse', label: 'Épaisseur des coulisses (0 = sans)', unit: 'mm' },
    ],
    defaults: { ...DEFAULT_TIROIR, epaisseurCoulisse: 12.5 },
    build: (v) => tiroir(v as never),
  },
};

/** Dernières valeurs saisies, par gabarit (pratique pour enchaîner). */
const lastValues: Partial<Record<TemplateKind, Values>> = {};

/** Ouvre la boîte de dialogue ; renvoie les planches générées ou null si annulé. */
export function openTemplateDialog(kind: TemplateKind, ctx: TemplateContext = DEFAULT_CONTEXT): Promise<Board[] | null> {
  const def = DEFS[kind];
  const values = { ...(lastValues[kind] ?? def.defaults) };
  return new Promise((resolve) => {
    const dialog = h('dialog', { className: 'template-dialog' });
    const form = h('form', { method: 'dialog' });
    const grid = h('div', { className: 'grid' });
    const inputs = new Map<string, HTMLInputElement>();
    const selects = new Map<string, HTMLSelectElement>();
    for (const f of def.fields) {
      if (f.type === 'select') {
        const sel = h('select', { id: `tpl-${f.key}` }, ...(f.options ?? []).map(([value, label]) => h('option', { value }, label)));
        sel.value = String(values[f.key] ?? f.options?.[0]?.[0] ?? '');
        selects.set(f.key, sel);
        grid.append(h('label', { htmlFor: `tpl-${f.key}` }, f.label), sel, h('span', { className: 'unit' }));
      } else if (f.type === 'checkbox') {
        const input = h('input', { type: 'checkbox', checked: Boolean(values[f.key]), id: `tpl-${f.key}` });
        inputs.set(f.key, input);
        grid.append(h('label', { className: 'check' }, input, f.label));
      } else {
        const input = h('input', { type: 'text', inputMode: 'decimal', value: String(values[f.key]), id: `tpl-${f.key}` });
        inputs.set(f.key, input);
        grid.append(h('label', { htmlFor: `tpl-${f.key}` }, f.label), input, h('span', { className: 'unit' }, f.unit ?? ''));
      }
    }
    const current = (): Values => {
      const v: Values = { ...values };
      for (const [key, sel] of selects) v[key] = sel.value;
      return v;
    };
    const syncEnabled = () => {
      const v = current();
      for (const f of def.fields) {
        if (!f.enabledIf) continue;
        const el = selects.get(f.key) ?? inputs.get(f.key);
        if (el) el.disabled = !f.enabledIf(v);
      }
    };
    for (const sel of selects.values()) sel.addEventListener('change', syncEnabled);
    syncEnabled();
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
      const v: Values = {};
      for (const f of def.fields) {
        if (f.type === 'select') { v[f.key] = selects.get(f.key)!.value; continue; }
        if (f.enabledIf && !f.enabledIf(current())) { v[f.key] = values[f.key] ?? def.defaults[f.key]; continue; }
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
