/**
 * Panneau de propriétés : nom, dimensions, position (centre), rotation (degrés), puis la section
 * « Matériau » (src/ui/materialSection.ts). Les valeurs sont appliquées à la validation (Entrée ou
 * sortie du champ). Une saisie invalide est signalée puis le champ reprend la valeur du modèle.
 */
import type { Board, LibraryMaterial, Vec3 } from '../core/model';
import { AXIS_NAMES, isCylinder, normalizeTaper, round, TAPER_MIN, thickness, thicknessAxis } from '../core/model';
import { h, parseNumber } from './dom';
import { MaterialSection } from './materialSection';

export type BoardPatch = Partial<Omit<Board, 'id'>>;

export interface PropertiesHandlers {
  /** Applique une modification à la planche (une entrée d'historique). */
  apply(id: string, patch: BoardPatch): void;
  /** Signale une saisie invalide. */
  error(message: string): void;
  /** Matériaux de la bibliothèque (pour la section Matériau). */
  materials(): LibraryMaterial[];
}

type VecField = 'size' | 'position' | 'rotation';

export class PropertiesPanel {
  private board: Board | null = null;
  private boardId: string | null = null;
  private inputs = new Map<string, HTMLInputElement>();
  private thickEl: HTMLElement | null = null;
  private builtCylinder = false;
  private readonly material: MaterialSection;

  constructor(private readonly root: HTMLElement, private readonly handlers: PropertiesHandlers) {
    this.material = new MaterialSection({
      apply: (patch) => { if (this.boardId) handlers.apply(this.boardId, patch); },
      error: (msg) => handlers.error(msg),
    });
  }

  render(selection: Board[]): void {
    if (selection.length !== 1) {
      this.board = null;
      this.boardId = null;
      this.inputs.clear();
      this.root.replaceChildren(
        h('div', { className: 'props' },
          h('p', { className: 'multi' }, selection.length === 0
            ? 'Aucune planche sélectionnée. Cliquez sur une planche dans la vue ou dans la liste.'
            : `${selection.length} planches sélectionnées. Utilisez le gizmo ou les flèches pour les déplacer ensemble, `
              + 'et l\'onglet « Matériaux » pour leur appliquer un matériau.'
              + (selection.some((b) => b.groupId) ? ' Planches liées : Alt+clic pour en modifier une seule.' : ''))),
      );
      return;
    }
    const b = selection[0];
    this.board = b;
    if (this.boardId !== b.id || this.builtCylinder !== isCylinder(b)) this.build(b);
    this.fill(b);
    this.material.render(b, this.handlers.materials());
  }

  private build(b: Board): void {
    this.boardId = b.id;
    const cyl = isCylinder(b);
    this.builtCylinder = cyl;
    this.inputs.clear();
    const shapeSelect = h('select', {},
      h('option', { value: 'box' }, 'Planche (pavé)'),
      h('option', { value: 'cylinder' }, 'Cylindre / cône (pied)'));
    shapeSelect.value = cyl ? 'cylinder' : 'box';
    shapeSelect.addEventListener('change', () => {
      if (this.boardId) this.handlers.apply(this.boardId, { shape: shapeSelect.value === 'cylinder' ? 'cylinder' : 'box' });
    });
    shapeSelect.addEventListener('keydown', (e) => e.stopPropagation());
    const nameInput = h('input', { type: 'text' });
    nameInput.addEventListener('change', () => {
      const v = nameInput.value.trim();
      if (v && this.boardId) this.handlers.apply(this.boardId, { name: v });
      else if (this.board) {
        this.handlers.error('Le nom ne peut pas être vide.');
        nameInput.value = this.board.name;
      }
    });
    this.inputs.set('name', nameInput);

    const vecSet = (legend: string, field: VecField, labels: string[], unit: string) => {
      const fs = h('fieldset', {}, h('legend', {}, legend));
      labels.forEach((label, axis) => {
        const input = h('input', { type: 'text', inputMode: 'decimal' });
        input.addEventListener('change', () => this.commitVec(field, axis, input));
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') input.blur();
          e.stopPropagation();
        });
        this.inputs.set(`${field}${axis}`, input);
        fs.append(h('div', { className: 'row' }, h('label', {}, label), input, h('span', { className: 'unit' }, unit)));
      });
      return fs;
    };
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') nameInput.blur();
      e.stopPropagation();
    });

    this.thickEl = h('div', { className: 'thick info' });
    const dims = cyl
      ? vecSet('Dimensions', 'size', ['Ø haut X', 'Hauteur Y', 'Ø haut Z'], 'mm')
      : vecSet('Dimensions', 'size', ['Largeur X', 'Hauteur Y', 'Profond. Z'], 'mm');
    if (cyl) {
      const bottom = h('input', { type: 'text', inputMode: 'decimal' });
      bottom.addEventListener('change', () => this.commitBottom(bottom));
      bottom.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') bottom.blur();
        e.stopPropagation();
      });
      this.inputs.set('bottom', bottom);
      dims.append(h('div', { className: 'row' }, h('label', { title: 'Diamètre en bas (sens X) ; égal au haut = cylindre droit' }, 'Ø bas'), bottom, h('span', { className: 'unit' }, 'mm')));
    }
    this.root.replaceChildren(
      h('div', { className: 'props' },
        h('fieldset', {}, h('legend', {}, 'Nom'), h('div', { className: 'name-row' }, nameInput)),
        h('fieldset', {}, h('legend', {}, 'Forme'), h('div', { className: 'row wide' }, h('label', {}, 'Forme'), shapeSelect, h('span'))),
        dims,
        this.thickEl,
        vecSet('Position (centre)', 'position', ['X', 'Y', 'Z'], 'mm'),
        vecSet('Rotation', 'rotation', ['X', 'Y', 'Z'], '°'),
        this.material.build(),
      ),
    );
  }

  private fill(b: Board): void {
    const set = (key: string, v: string) => {
      const input = this.inputs.get(key);
      if (input && document.activeElement !== input) input.value = v;
    };
    set('name', b.name);
    for (let i = 0; i < 3; i++) {
      set(`size${i}`, String(round(b.size[i], 2)));
      set(`position${i}`, String(round(b.position[i], 2)));
      set(`rotation${i}`, String(round(b.rotation[i], 2)));
    }
    if (isCylinder(b)) {
      set('bottom', String(round(b.size[0] * normalizeTaper(b.taper), 2)));
      this.thickEl?.replaceChildren(
        'Pourtour : matériau des ', h('strong', {}, 'faces'), ' ; bouts : matériau des ', h('strong', {}, 'chants'),
        '. Pour un pied rond, mettez le même Ø en X et en Z.',
      );
    } else if (this.thickEl) {
      const t = thicknessAxis(b.size);
      this.thickEl.replaceChildren(
        'Épaisseur détectée : ', h('strong', {}, `${round(thickness(b.size), 2)} mm`), ` (axe ${AXIS_NAMES[t]})`,
      );
    }
  }

  private commitVec(field: VecField, axis: number, input: HTMLInputElement): void {
    const b = this.board;
    if (!b || !this.boardId) return;
    const v = parseNumber(input.value);
    if (!Number.isFinite(v) || (field === 'size' && v <= 0)) {
      this.handlers.error(field === 'size' ? 'Dimension invalide : saisissez un nombre positif en mm.' : 'Valeur invalide : saisissez un nombre.');
      // Le champ reprend la valeur du modèle : les autres champs restent utilisables.
      input.value = String(round(b[field][axis], 2));
      return;
    }
    // Les axes non modifiés partent des valeurs exactes du modèle (pas des champs arrondis).
    const next = [...b[field]] as Vec3;
    if (next[axis] === v) return;
    next[axis] = v;
    // Cylindre : changer le Ø du haut (X) garde le Ø du bas en mm (dans la limite du rapport permis).
    if (field === 'size' && axis === 0 && isCylinder(b)) {
      const bottom = b.size[0] * normalizeTaper(b.taper);
      this.handlers.apply(this.boardId, { size: next, taper: normalizeTaper(bottom / v) });
      return;
    }
    this.handlers.apply(this.boardId, { [field]: next });
  }

  private commitBottom(input: HTMLInputElement): void {
    const b = this.board;
    if (!b || !this.boardId) return;
    const top = b.size[0];
    const current = top * normalizeTaper(b.taper);
    const v = parseNumber(input.value);
    if (!Number.isFinite(v) || v <= 0) {
      this.handlers.error('Diamètre invalide : saisissez un nombre positif en mm.');
      input.value = String(round(current, 2));
      return;
    }
    if (v > top + 1e-9 || v < top * TAPER_MIN - 1e-9) {
      this.handlers.error(`Le Ø du bas doit être compris entre ${round(top * TAPER_MIN, 2)} et ${round(top, 2)} mm (Ø du haut). `
        + 'Pour un pied évasé, pivotez-le de 180°.');
      input.value = String(round(current, 2));
      return;
    }
    if (Math.abs(v - current) < 1e-9) return;
    this.handlers.apply(this.boardId, { taper: normalizeTaper(v / top) });
  }
}
