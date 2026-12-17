/**
 * Panneau de propriétés : nom, dimensions, sens du fil, position (centre), rotation (degrés), puis la section
 * « Matériau » (src/ui/materialSection.ts). Les valeurs sont appliquées à la validation (Entrée ou
 * sortie du champ). Une saisie invalide est signalée puis le champ reprend la valeur du modèle.
 */
import type { Board, LibraryMaterial, Vec3 } from '../core/model';
import { AXIS_NAMES, grainAxis, isCylinder, normalizeTaper, round, TAPER_MIN, thickness, thicknessAxis } from '../core/model';
import { h, parseNumber } from './dom';
import { MaterialSection } from './materialSection';
import { acceptedHoles, describeProfiles, holeFits } from '../core/profile';
import { describeGroove, grooveCrossAxis, grooveFits, type BoardGroove } from '../core/grooves';
import { DOOR_MAX_ANGLE } from '../core/doors';
import { describeHole, holeFaceName, holePlaneAxes, isThrough, normalizeHoles, type BoardHole } from '../core/holes';

export type BoardPatch = Partial<Omit<Board, 'id'>>;

export interface PropertiesHandlers {
  /** Applique une modification à la planche (une entrée d'historique). */
  apply(id: string, patch: BoardPatch): void;
  /** Signale une saisie invalide. */
  error(message: string): void;
  /** Matériaux de la bibliothèque (pour la section Matériau). */
  materials(): LibraryMaterial[];
  /** Ouvre le mode « Profil d'arête » (choix des arêtes dans la vue). */
  profileEdges(): void;
  /** Ouvre le mode « Percer » (clic sur une face). */
  drill(): void;
  /** Ouvre le mode « Rainurer » (clic sur une face). */
  groove(): void;
  /** Ouvre une porte à l'angle donné (degrés, 0 = fermée). */
  doorAngle(id: string, angle: number): void;
  /** La porte a-t-elle une poignée ? */
  hasHandle(id: string): boolean;
  /** Pose (true) ou retire (false) la poignée d'une porte. */
  doorHandle(id: string, on: boolean): void;
}

type VecField = 'size' | 'position' | 'rotation';

export class PropertiesPanel {
  private board: Board | null = null;
  private boardId: string | null = null;
  private inputs = new Map<string, HTMLInputElement>();
  private thickEl: HTMLElement | null = null;
  private grainSel: HTMLSelectElement | null = null;
  private doorInput: HTMLInputElement | null = null;
  private handleBtn: HTMLButtonElement | null = null;
  private grainInfo: HTMLElement | null = null;
  private builtCylinder = false;
  private profileInfo: HTMLElement | null = null;
  private profileClear: HTMLButtonElement | null = null;
  private holesBox: HTMLElement | null = null;
  private holesSig = '';
  private groovesBox: HTMLElement | null = null;
  private groovesSig = '';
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
      // Portes de la sélection (souvent un caisson lié) : ouvrables sans les sélectionner seules.
      const doors = selection.filter((b) => b.door).slice(0, 4);
      this.root.replaceChildren(
        h('div', { className: 'props' },
          ...doors.map((d) => this.doorFieldset(d, true).el),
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

    this.doorInput = null;
    this.handleBtn = null;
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
        ...(cyl ? [] : [this.buildGrain()]),
        vecSet('Position (centre)', 'position', ['X', 'Y', 'Z'], 'mm'),
        vecSet('Rotation', 'rotation', ['X', 'Y', 'Z'], '°'),
        ...(b.door ? [this.buildDoor(b)] : []),
        ...(cyl ? [] : [this.buildProfiles(), this.buildHoles(), this.buildGrooves()]),
        this.material.build(),
      ),
    );
  }

  /**
   * Section « Sens du fil » : axe du fil de cette planche (le long de l'une des deux dimensions
   * qui ne sont pas l'épaisseur). Il oriente la texture et donne la longueur de la liste de découpe.
   */
  private buildGrain(): HTMLElement {
    const sel = h('select', { id: 'prop-grain', title: 'Direction des fibres du bois sur cette planche' },
      h('option', { value: '0' }), h('option', { value: '90' }));
    sel.addEventListener('change', () => {
      if (this.boardId) this.handlers.apply(this.boardId, { grain: sel.value === '90' ? 90 : 0 });
    });
    sel.addEventListener('keydown', (e) => e.stopPropagation());
    const turn = h('button', { type: 'button', id: 'prop-grain-turn', title: 'Faire tourner le fil de 90° sur cette planche' }, '⇄ Tourner de 90°');
    turn.addEventListener('click', () => {
      if (this.boardId && this.board) this.handlers.apply(this.boardId, { grain: this.board.grain === 90 ? 0 : 90 });
    });
    this.grainSel = sel;
    this.grainInfo = h('p', { className: 'info small' });
    return h('fieldset', {}, h('legend', {}, 'Sens du fil'),
      h('div', { className: 'row wide' }, h('label', {}, 'Fil'), sel, h('span')),
      h('div', { className: 'button-row' }, turn),
      this.grainInfo);
  }

  private buildDoor(b: Board): HTMLElement {
    const { el, input, handle } = this.doorFieldset(b, false);
    this.doorInput = input;
    this.handleBtn = handle;
    return el;
  }

  /**
   * Section « Ouverture » d'une porte : angle (0 = fermée) et boutons Fermer / Ouvrir.
   * `compact` : dans une sélection de plusieurs planches (nom de la porte en titre).
   */
  private doorFieldset(b: Board, compact: boolean): { el: HTMLElement; input: HTMLInputElement; handle: HTMLButtonElement } {
    const id = b.id;
    const max = DOOR_MAX_ANGLE[b.door!.kind];
    const input = h('input', { type: 'text', inputMode: 'decimal', className: 'door-angle', value: String(round(b.door!.angle, 1)).replace('.', ',') });
    input.addEventListener('change', () => {
      const v = parseNumber(input.value);
      if (Number.isFinite(v) && v >= 0 && v <= max) this.handlers.doorAngle(id, v);
      else {
        this.handlers.error(`Angle d'ouverture invalide : de 0 (fermée) à ${max}°.`);
        input.value = String(round(b.door!.angle, 1)).replace('.', ',');
      }
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') input.blur();
      e.stopPropagation();
    });
    const close = h('button', { type: 'button', title: 'Refermer la porte (0°)' }, 'Fermer');
    close.addEventListener('click', () => this.handlers.doorAngle(id, 0));
    const open = h('button', { type: 'button', title: `Ouvrir à 90° (au plus ${max}°)` }, 'Ouvrir à 90°');
    open.addEventListener('click', () => this.handlers.doorAngle(id, 90));
    const handle = h('button', { type: 'button', className: 'door-handle' });
    this.labelHandle(handle, id);
    handle.addEventListener('click', () => this.handlers.doorHandle(id, !this.handlers.hasHandle(id)));
    const kind = b.door!.kind === 'flap' ? 'Abattant relevable (charnières en haut, vérins)' : 'Porte à charnières';
    const el = h('fieldset', { className: 'door-section' },
      h('legend', {}, compact ? `Ouverture — ${b.name}` : 'Ouverture'),
      h('div', { className: 'row' }, h('label', {}, 'Angle'), input, h('span', { className: 'unit' }, '°')),
      h('div', { className: 'button-row' }, close, open),
      h('div', { className: 'button-row' }, handle),
      h('p', { className: 'info small' }, `${kind} : de 0 (fermée) à ${max}°.`));
    return { el, input, handle };
  }

  private labelHandle(btn: HTMLButtonElement, id: string): void {
    const on = this.handlers.hasHandle(id);
    btn.textContent = on ? 'Retirer la poignée' : 'Ajouter une poignée';
    btn.title = on ? 'Retirer la poignée et ses trous de vis' : 'Poignée barre, à 40 mm du chant qui s\'ouvre, vissée au travers de la porte (2 × Ø5)';
  }

  /** Section « Arêtes » : résumé des profils, accès au mode de choix, retrait de tous les profils. */
  private buildProfiles(): HTMLElement {
    this.profileInfo = h('p', { className: 'info' });
    const pick = h('button', { type: 'button', title: 'Choisir dans la vue les arêtes à arrondir ou chanfreiner (P)' }, 'Profiler les arêtes…');
    pick.addEventListener('click', () => this.handlers.profileEdges());
    const clear = h('button', { type: 'button' }, 'Tout retirer');
    clear.addEventListener('click', () => { if (this.boardId) this.handlers.apply(this.boardId, { profiles: [] }); });
    this.profileClear = clear;
    return h('fieldset', {}, h('legend', {}, 'Arêtes'), this.profileInfo, h('div', { className: 'button-row' }, pick, clear));
  }

  /** Section « Trous » : un bloc par trou (position, taille, profondeur, suppression). */
  private buildHoles(): HTMLElement {
    this.holesBox = h('div', {});
    this.holesSig = '';
    const add = h('button', { type: 'button', title: 'Cliquer ensuite sur une face pour y percer un trou (T)' }, 'Percer un trou…');
    add.addEventListener('click', () => this.handlers.drill());
    return h('fieldset', {}, h('legend', {}, 'Trous'), this.holesBox, h('div', { className: 'button-row' }, add));
  }

  private renderHoles(b: Board): void {
    const box = this.holesBox;
    if (!box) return;
    const sig = JSON.stringify(b.holes ?? []) + b.size.join(',') + JSON.stringify(b.profiles ?? []);
    if (sig === this.holesSig || box.contains(document.activeElement)) return;
    this.holesSig = sig;
    const holes = b.holes ?? [];
    if (holes.length === 0) {
      box.replaceChildren(h('p', { className: 'info' }, 'Aucun trou.'));
      return;
    }
    const ok = new Set(acceptedHoles(b.size, b.profiles, holes).map((x) => JSON.stringify(x)));
    box.replaceChildren(...holes.map((hole, i) => this.holeBlock(b, hole, i, ok.has(JSON.stringify(normalizeHoles([hole], b.size)[0])))));
  }

  private holeBlock(b: Board, hole: BoardHole, index: number, fits: boolean): HTMLElement {
    const [o1, o2] = holePlaneAxes(hole.axis);
    const del = h('button', { type: 'button', title: 'Supprimer ce trou' }, '✕');
    del.addEventListener('click', () => this.applyHoles(b, (b.holes ?? []).filter((_, i) => i !== index)));
    const field = (label: string, value: string, title: string, commit: (v: number | null) => BoardHole | null, allowEmpty = false) => {
      const input = h('input', { type: 'text', inputMode: 'decimal', title });
      input.value = value;
      input.placeholder = allowEmpty ? 'traversant' : '';
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') input.blur();
        e.stopPropagation();
      });
      input.addEventListener('change', () => {
        const t = input.value.trim();
        const v = parseNumber(t);
        const empty = t === '' || (allowEmpty && v === 0);
        if ((!empty && !Number.isFinite(v)) || (empty && !allowEmpty)) {
          this.handlers.error('Valeur invalide : saisissez un nombre en mm.');
          input.value = value;
          return;
        }
        const next = commit(empty ? null : v);
        if (!next) { input.value = value; return; }
        const list = (b.holes ?? []).map((x, i) => (i === index ? next : x));
        const others = list.filter((_, i) => i !== index);
        if (!holeFits(b.size, b.profiles, next, others)) {
          this.handlers.error('Le trou ne tient pas : il dépasse de la face (ou d\'un profil d\'arête) ou touche un autre trou.');
          input.value = value;
          return;
        }
        this.applyHoles(b, list);
      });
      return h('div', { className: 'row' }, h('label', { title }, label), input, h('span', { className: 'unit' }, 'mm'));
    };
    const n = (x: number) => String(round(x, 2));
    const positive = (v: number | null) => v !== null && v > 0;
    const rows = [
      field(`Centre ${AXIS_NAMES[o1]}`, n(hole.center[0]), `Distance du centre au bord ${AXIS_NAMES[o1]} minimum`, (v) => ({ ...hole, center: [v!, hole.center[1]] })),
      field(`Centre ${AXIS_NAMES[o2]}`, n(hole.center[1]), `Distance du centre au bord ${AXIS_NAMES[o2]} minimum`, (v) => ({ ...hole, center: [hole.center[0], v!] })),
    ];
    if (hole.shape === 'round') {
      rows.push(field('Ø', n(hole.size[0]), 'Diamètre', (v) => (positive(v) ? { ...hole, size: [v!, v!] } : this.bad())));
    } else {
      rows.push(field(`Côté ${AXIS_NAMES[o1]}`, n(hole.size[0]), `Côté le long de ${AXIS_NAMES[o1]}`, (v) => (positive(v) ? { ...hole, size: [v!, hole.size[1]] } : this.bad())));
      rows.push(field(`Côté ${AXIS_NAMES[o2]}`, n(hole.size[1]), `Côté le long de ${AXIS_NAMES[o2]}`, (v) => (positive(v) ? { ...hole, size: [hole.size[0], v!] } : this.bad())));
    }
    rows.push(field('Profond.', isThrough(hole, b.size) ? '' : n(hole.depth!), 'Profondeur ; vide = traversant',
      (v) => (v === null || v > 0 ? { ...hole, depth: v === null || v >= b.size[hole.axis] ? null : v } : this.bad()), true));
    return h('div', { className: 'hole' },
      h('div', { className: 'hole-head' }, h('span', {}, `${index + 1}. ${describeHole(hole)} (${holeFaceName(hole)})`), del),
      ...(fits ? [] : [h('p', { className: 'info' }, '⚠ Ne tient plus dans la planche (dimensions ou profils modifiés) : ignoré.')]),
      ...rows);
  }

  /** Section « Rainures » : un bloc par rainure (centre, largeur, profondeur, suppression). */
  private buildGrooves(): HTMLElement {
    this.groovesBox = h('div', {});
    this.groovesSig = '';
    const add = h('button', { type: 'button', title: 'Cliquer ensuite sur une face, près du bord auquel la rainure sera parallèle (U)' }, 'Rainurer…');
    add.addEventListener('click', () => this.handlers.groove());
    return h('fieldset', {}, h('legend', {}, 'Rainures'), this.groovesBox, h('div', { className: 'button-row' }, add));
  }

  private renderGrooves(b: Board): void {
    const box = this.groovesBox;
    if (!box) return;
    const sig = JSON.stringify(b.grooves ?? []) + b.size.join(',');
    if (sig === this.groovesSig || box.contains(document.activeElement)) return;
    this.groovesSig = sig;
    const list = b.grooves ?? [];
    if (list.length === 0) {
      box.replaceChildren(h('p', { className: 'info' }, 'Aucune rainure.'));
      return;
    }
    box.replaceChildren(...list.map((g, i) => this.grooveBlock(b, g, i)));
  }

  private grooveBlock(b: Board, g: BoardGroove, index: number): HTMLElement {
    const c = grooveCrossAxis(g);
    const del = h('button', { type: 'button', title: 'Supprimer cette rainure' }, '✕');
    del.addEventListener('click', () => this.applyGrooves(b, (b.grooves ?? []).filter((_, i) => i !== index)));
    const field = (label: string, value: number, title: string, make: (v: number) => BoardGroove) => {
      const input = h('input', { type: 'text', inputMode: 'decimal', title });
      input.value = String(round(value, 2));
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') input.blur();
        e.stopPropagation();
      });
      input.addEventListener('change', () => {
        const v = parseNumber(input.value);
        if (!Number.isFinite(v) || v <= 0) {
          this.handlers.error('Valeur invalide : saisissez un nombre positif en mm.');
          input.value = String(round(value, 2));
          return;
        }
        const next = make(v);
        if (!grooveFits(b.size, next)) {
          this.handlers.error(next.depth >= b.size[next.axis]
            ? 'Rainure trop profonde : elle traverserait la planche.'
            : 'La rainure sortirait de la face : réduisez la largeur ou rapprochez-la du centre.');
          input.value = String(round(value, 2));
          return;
        }
        this.applyGrooves(b, (b.grooves ?? []).map((x, i) => (i === index ? next : x)));
      });
      return h('div', { className: 'row' }, h('label', { title }, label), input, h('span', { className: 'unit' }, 'mm'));
    };
    const fits = grooveFits(b.size, g);
    return h('div', { className: 'hole' },
      h('div', { className: 'hole-head' }, h('span', {}, `${index + 1}. ${describeGroove(g)} (face ${g.side > 0 ? '+' : '−'}${AXIS_NAMES[g.axis]})`), del),
      ...(fits ? [] : [h('p', { className: 'info' }, '⚠ Ne tient plus dans la planche (dimensions modifiées) : ignorée.')]),
      field(`Centre ${AXIS_NAMES[c]}`, g.center, `Distance du milieu de la rainure au bord ${AXIS_NAMES[c]} minimum`, (v) => ({ ...g, center: v })),
      field('Largeur', g.width, `Largeur de la rainure (le long de ${AXIS_NAMES[c]})`, (v) => ({ ...g, width: v })),
      field('Profond.', g.depth, `Profondeur (le long de ${AXIS_NAMES[g.axis]})`, (v) => ({ ...g, depth: v })),
    );
  }

  private applyGrooves(b: Board, list: BoardGroove[]): void {
    this.groovesSig = '';
    this.handlers.apply(b.id, { grooves: list });
  }

  private bad(): null {
    this.handlers.error('Valeur invalide : saisissez un nombre positif en mm.');
    return null;
  }

  private applyHoles(b: Board, list: BoardHole[]): void {
    this.holesSig = '';
    this.handlers.apply(b.id, { holes: list });
  }

  private fill(b: Board): void {
    this.renderHoles(b);
    this.renderGrooves(b);
    if (this.profileInfo) {
      const text = describeProfiles(b.profiles);
      this.profileInfo.textContent = text.charAt(0).toUpperCase() + text.slice(1) + '.';
    }
    if (this.profileClear) this.profileClear.disabled = !b.profiles?.length;
    const set = (key: string, v: string) => {
      const input = this.inputs.get(key);
      if (input && document.activeElement !== input) input.value = v;
    };
    set('name', b.name);
    if (this.doorInput && b.door && document.activeElement !== this.doorInput) this.doorInput.value = String(round(b.door.angle, 1)).replace('.', ',');
    if (this.handleBtn && b.door) this.labelHandle(this.handleBtn, b.id);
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
      this.fillGrain(b);
    }
  }

  private fillGrain(b: Board): void {
    const sel = this.grainSel;
    if (!sel || !this.grainInfo) return;
    const along = (g: 0 | 90) => grainAxis(b.size, g);
    const label = (g: 0 | 90) => `Le long de ${AXIS_NAMES[along(g)]} (${round(b.size[along(g)], 2)} mm)`;
    sel.options[0].textContent = label(0);
    sel.options[1].textContent = label(90);
    sel.value = String(b.grain);
    const g = along(b.grain);
    const other = ([0, 1, 2] as const).find((a) => a !== g && a !== thicknessAxis(b.size))!;
    this.grainInfo.textContent = `Liste de découpe : longueur ${round(b.size[g], 2)} mm (sens du fil) × largeur ${round(b.size[other], 2)} mm.`
      + (b.materialId ? '' : ' Appliquez un matériau bois pour voir le fil dans la vue.');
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
