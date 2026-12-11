/**
 * Section « Matériau » du panneau de propriétés (une planche) : matériau principal, matériau de
 * chant, sens du fil, échelle (vide = celle du matériau), décalage U/V en mm.
 */
import type { Board, LibraryMaterial } from '../core/model';
import { round } from '../core/model';
import { h, parseNumber } from './dom';
import type { BoardPatch } from './properties';

/** Bornes de l'échelle par planche (identiques à celles de la bibliothèque, clampScale). */
export const SCALE_MIN_MM = 1;
export const SCALE_MAX_MM = 100000;
/** Décalage maximal (au-delà : perte de précision des UV en flottants 32 bits). */
export const OFFSET_MAX_MM = 1000000;

export interface MaterialSectionHandlers {
  apply(patch: BoardPatch): void;
  error(message: string): void;
}

export class MaterialSection {
  private board: Board | null = null;
  private signature = '';
  private readonly mainSel = h('select', { id: 'prop-material' });
  private readonly edgeSel = h('select', { id: 'prop-edge-material' });
  private readonly grainSel = h('select', { id: 'prop-grain' });
  private readonly scaleInput = h('input', { type: 'text', inputMode: 'decimal', id: 'prop-scale' });
  private readonly offU = h('input', { type: 'text', inputMode: 'decimal', id: 'prop-offset-u' });
  private readonly offV = h('input', { type: 'text', inputMode: 'decimal', id: 'prop-offset-v' });
  private readonly info = h('div', { className: 'info small' });

  constructor(private readonly handlers: MaterialSectionHandlers) {
    this.grainSel.append(
      h('option', { value: '0' }, 'Le long (0°)'),
      h('option', { value: '90' }, 'En travers (90°)'),
    );
    this.mainSel.addEventListener('change', () => this.handlers.apply({ materialId: this.mainSel.value || null }));
    this.edgeSel.addEventListener('change', () => this.handlers.apply({ edgeMaterialId: this.edgeSel.value || null }));
    this.grainSel.addEventListener('change', () => this.handlers.apply({ grain: this.grainSel.value === '90' ? 90 : 0 }));
    for (const input of [this.scaleInput, this.offU, this.offV]) {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') input.blur();
        e.stopPropagation();
      });
    }
    this.scaleInput.addEventListener('change', () => this.commitScale());
    this.offU.addEventListener('change', () => this.commitOffset(0, this.offU));
    this.offV.addEventListener('change', () => this.commitOffset(1, this.offV));
  }

  build(): HTMLElement {
    const row = (label: string, el: HTMLElement, unit = '') =>
      h('div', { className: 'row wide' }, h('label', {}, label), el, h('span', { className: 'unit' }, unit));
    return h('fieldset', { className: 'material-section' },
      h('legend', {}, 'Matériau'),
      row('Faces', this.mainSel),
      row('Chants', this.edgeSel),
      row('Sens du fil', this.grainSel),
      row('Échelle', this.scaleInput, 'mm'),
      row('Décal. U', this.offU, 'mm'),
      row('Décal. V', this.offV, 'mm'),
      this.info,
    );
  }

  render(b: Board, materials: LibraryMaterial[]): void {
    this.board = b;
    const sig = materials.map((m) => `${m.id}:${m.name}:${m.scaleMm}`).join('|');
    if (sig !== this.signature) {
      this.signature = sig;
      const opts = (first: string) => [
        h('option', { value: '' }, first),
        ...materials.map((m) => h('option', { value: m.id }, m.name)),
      ];
      this.mainSel.replaceChildren(...opts('Aucun (bois clair)'));
      this.edgeSel.replaceChildren(...opts('Identique aux faces'));
    }
    const known = (id: string | null) => (id && materials.some((m) => m.id === id) ? id : '');
    this.mainSel.value = known(b.materialId);
    this.edgeSel.value = known(b.edgeMaterialId);
    this.grainSel.value = String(b.grain);
    const mat = materials.find((m) => m.id === b.materialId);
    const set = (input: HTMLInputElement, v: string) => { if (document.activeElement !== input) input.value = v; };
    set(this.scaleInput, b.texScaleMm === null ? '' : String(round(b.texScaleMm, 2)));
    this.scaleInput.placeholder = `${mat ? round(mat.scaleMm, 1) : 1000} (matériau)`;
    set(this.offU, String(round(b.texOffset[0], 2)));
    set(this.offV, String(round(b.texOffset[1], 2)));
    this.info.textContent = b.materialId && !mat
      ? 'Matériau introuvable dans la bibliothèque : bois clair affiché.'
      : 'Échelle : mm couverts par une répétition de la texture (vide = valeur du matériau).';
  }

  private commitScale(): void {
    const b = this.board;
    if (!b) return;
    const raw = this.scaleInput.value.trim();
    if (raw === '') {
      if (b.texScaleMm !== null) this.handlers.apply({ texScaleMm: null });
      return;
    }
    const v = parseNumber(raw);
    if (!Number.isFinite(v) || v < SCALE_MIN_MM || v > SCALE_MAX_MM) {
      this.handlers.error(`Échelle invalide : saisissez un nombre entre ${SCALE_MIN_MM} et ${SCALE_MAX_MM.toLocaleString('fr-FR')} mm, ou laissez vide pour reprendre celle du matériau.`);
      this.scaleInput.value = b.texScaleMm === null ? '' : String(round(b.texScaleMm, 2));
      return;
    }
    if (v !== b.texScaleMm) this.handlers.apply({ texScaleMm: v });
  }

  private commitOffset(axis: 0 | 1, input: HTMLInputElement): void {
    const b = this.board;
    if (!b) return;
    const v = parseNumber(input.value);
    if (!Number.isFinite(v) || Math.abs(v) > OFFSET_MAX_MM) {
      this.handlers.error(`Décalage invalide : saisissez un nombre entre -${OFFSET_MAX_MM.toLocaleString('fr-FR')} et ${OFFSET_MAX_MM.toLocaleString('fr-FR')} mm.`);
      input.value = String(round(b.texOffset[axis], 2));
      return;
    }
    const next: [number, number] = [b.texOffset[0], b.texOffset[1]];
    if (next[axis] === v) return;
    next[axis] = v;
    this.handlers.apply({ texOffset: next });
  }
}
