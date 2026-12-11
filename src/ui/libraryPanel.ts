/**
 * Onglet « Matériaux » : import, grille de vignettes, réglages du matériau actif (nom, échelle
 * réelle, sens du fil de l'image), application aux planches, suppression avec confirmation.
 */
import type { LibraryMaterial } from '../core/model';
import { round } from '../core/model';
import type { LibraryPatch, MaterialLibrary } from '../materials/library';
import { h, parseNumber } from './dom';

export type ApplyTarget = 'primary' | 'selection' | 'all';
export type ApplySlot = 'main' | 'edge';

export const MATERIAL_DRAG_TYPE = 'application/x-meuble3d-material';

export interface LibraryPanelHandlers {
  importFiles(): void;
  importFolder(): void;
  openOnline(): void;
  apply(materialId: string | null, slot: ApplySlot, target: ApplyTarget): void;
  update(id: string, patch: LibraryPatch): void;
  remove(id: string): void;
  error(message: string): void;
  /** Nombre de planches sélectionnées et total. */
  counts(): { selected: number; total: number };
  /** Nombre de planches utilisant un matériau (faces ou chants). */
  usage(id: string): number;
}

export class LibraryPanel {
  private activeId: string | null = null;
  private gridEl = h('div', { className: 'mat-grid', id: 'mat-grid' });
  private detailEl = h('div', { className: 'mat-detail', id: 'mat-detail' });
  private busyEl = h('div', { className: 'mat-busy', hidden: true });
  private signature = '';
  private detailSignature = '';
  private importButtons: HTMLButtonElement[] = [];

  constructor(root: HTMLElement, private readonly library: MaterialLibrary, private readonly handlers: LibraryPanelHandlers) {
    const importBtn = h('button', { id: 'btn-import-material', className: 'primary', title: 'ZIP ambientCG, jeu de cartes (_Color, _NormalGL…) ou image simple (teinte)' }, 'Importer un matériau…');
    const folderBtn = h('button', { id: 'btn-import-folder', title: 'Importer un dossier contenant les cartes d\'un matériau' }, 'Dossier…');
    const onlineBtn = h('button', { id: 'btn-ambientcg', title: 'Rechercher et télécharger des matériaux ambientCG (CC0)' }, 'ambientCG en ligne…');
    importBtn.addEventListener('click', () => handlers.importFiles());
    folderBtn.addEventListener('click', () => handlers.importFolder());
    onlineBtn.addEventListener('click', () => handlers.openOnline());
    this.importButtons = [importBtn, folderBtn];
    root.replaceChildren(
      h('div', { className: 'mat-tools' }, importBtn, folderBtn, onlineBtn),
      this.busyEl,
      this.gridEl,
      this.detailEl,
      h('p', { className: 'hint' }, 'Glissez une vignette sur une planche pour l\'appliquer à ses faces (Maj : à ses chants).'),
    );
  }

  /** Indique une opération longue (import, téléchargement). */
  setBusy(text: string | null): void {
    this.busyEl.hidden = !text;
    this.busyEl.textContent = text ?? '';
    // Pas de second import pendant le premier.
    for (const b of this.importButtons) b.disabled = !!text;
  }

  get active(): string | null {
    return this.activeId;
  }

  setActive(id: string | null): void {
    this.activeId = id;
    this.render();
  }

  render(): void {
    const mats = this.library.materials;
    if (this.activeId && !mats.some((m) => m.id === this.activeId)) this.activeId = null;
    if (!this.activeId && mats.length) this.activeId = mats[mats.length - 1].id;
    const sig = mats.map((m) => `${m.id}:${m.name}`).join('|') + `#${this.activeId}`;
    if (sig !== this.signature) {
      this.signature = sig;
      this.renderGrid(mats);
    }
    this.renderDetail(mats.find((m) => m.id === this.activeId) ?? null);
  }

  private renderGrid(mats: LibraryMaterial[]): void {
    if (mats.length === 0) {
      this.gridEl.replaceChildren(h('p', { className: 'empty' },
        'Bibliothèque vide. Importez un ZIP ambientCG (ex. Wood049_2K-JPG.zip), un dossier de cartes ou une simple image de teinte.'));
      return;
    }
    this.gridEl.replaceChildren(...mats.map((m) => {
      const img = h('img', { alt: '', draggable: false });
      if (m.tint) img.style.background = m.tint;
      void this.library.thumbUrl(m.id).then((url) => { if (url) img.src = url; });
      const tile = h('button', {
        className: `mat-tile${m.id === this.activeId ? ' active' : ''}`, title: m.name, 'data-id': m.id, draggable: true, type: 'button',
      }, img, h('span', { className: 'mat-name' }, m.name));
      tile.addEventListener('click', () => this.setActive(m.id));
      tile.addEventListener('dblclick', () => this.handlers.apply(m.id, 'main', 'selection'));
      tile.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData(MATERIAL_DRAG_TYPE, m.id);
        e.dataTransfer?.setData('text/plain', m.name);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
      });
      return tile;
    }));
  }

  private renderDetail(m: LibraryMaterial | null): void {
    const { selected, total } = this.handlers.counts();
    // Ne reconstruit que si quelque chose d'affiché a changé (ne pas détruire un champ en cours d'édition).
    const sig = JSON.stringify([m, selected, total, m ? this.handlers.usage(m.id) : 0]);
    if (sig === this.detailSignature) return;
    this.detailSignature = sig;
    if (!m) {
      this.detailEl.replaceChildren(
        this.applyBlock(null, selected, total),
      );
      return;
    }
    const name = h('input', { type: 'text', value: m.name, id: 'mat-name' });
    const scale = h('input', { type: 'text', inputMode: 'decimal', value: String(round(m.scaleMm, 2)), id: 'mat-scale' });
    const rot = h('select', { id: 'mat-grain-rotation' },
      h('option', { value: '0' }, 'Vertical (0°)'),
      h('option', { value: '90' }, 'Horizontal (90°)'),
    );
    rot.value = String(m.grainRotation);
    for (const input of [name, scale]) {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') input.blur();
        e.stopPropagation();
      });
    }
    name.addEventListener('change', () => {
      const v = name.value.trim();
      if (!v) { this.handlers.error('Le nom du matériau ne peut pas être vide.'); name.value = m.name; return; }
      this.handlers.update(m.id, { name: v });
    });
    scale.addEventListener('change', () => {
      const v = parseNumber(scale.value);
      if (!Number.isFinite(v) || v <= 0) {
        this.handlers.error('Échelle invalide : saisissez la taille réelle d\'une répétition en mm (ex. 1000).');
        scale.value = String(round(m.scaleMm, 2));
        return;
      }
      this.handlers.update(m.id, { scaleMm: v });
    });
    rot.addEventListener('change', () => this.handlers.update(m.id, { grainRotation: rot.value === '90' ? 90 : 0 }));

    const maps = Object.entries({ Couleur: m.maps.color, Normale: m.maps.normal, Rugosité: m.maps.roughness, AO: m.maps.ao, Métal: m.maps.metalness })
      .filter(([, f]) => f).map(([k]) => k);
    const source = m.source === 'online' ? 'ambientCG (en ligne)' : m.source === 'ambientcg' ? 'ambientCG (fichier)' : 'Image simple (teinte)';
    const del = h('button', { className: 'danger-outline', id: 'btn-delete-material', type: 'button' }, 'Supprimer…');
    del.addEventListener('click', () => this.handlers.remove(m.id));
    const used = this.handlers.usage(m.id);

    this.detailEl.replaceChildren(
      h('div', { className: 'props' },
        h('fieldset', {},
          h('legend', {}, 'Matériau'),
          h('div', { className: 'row wide' }, h('label', {}, 'Nom'), name, h('span')),
          h('div', { className: 'row wide' }, h('label', { title: 'Taille réelle couverte par une répétition de la texture' }, 'Échelle'), scale, h('span', { className: 'unit' }, 'mm')),
          h('div', { className: 'row wide' }, h('label', { title: 'Sens des veines dans l\'image' }, 'Fil image'), rot, h('span')),
          h('div', { className: 'info small' },
            `${source}${m.assetId ? ` · ${m.assetId}` : ''} · Cartes : ${maps.join(', ')}${m.normalDX ? ' (normale DirectX)' : ''}`),
          h('div', { className: 'info small' }, used ? `Utilisé par ${used} planche(s).` : 'Non utilisé.'),
          h('div', { className: 'actions-row' }, del),
        ),
        this.applyBlock(m, selected, total),
      ),
    );
  }

  private applyBlock(m: LibraryMaterial | null, selected: number, total: number): HTMLElement {
    const btn = (label: string, slot: ApplySlot, target: ApplyTarget, enabled: boolean, title: string) => {
      const b = h('button', { type: 'button', disabled: !enabled || !m, title, 'data-apply': `${slot}-${target}` }, label);
      b.addEventListener('click', () => { if (m) this.handlers.apply(m.id, slot, target); });
      return b;
    };
    return h('fieldset', { className: 'apply' },
      h('legend', {}, 'Appliquer'),
      h('div', { className: 'apply-row' }, h('span', { className: 'apply-label' }, 'Faces'),
        btn('Active', 'main', 'primary', selected > 0, 'Faces de la planche active (dernière sélectionnée)'),
        btn(`Sélection (${selected})`, 'main', 'selection', selected > 0, 'Faces de toutes les planches sélectionnées'),
        btn('Tout', 'main', 'all', total > 0, 'Faces de toutes les planches du meuble')),
      h('div', { className: 'apply-row' }, h('span', { className: 'apply-label' }, 'Chants'),
        btn('Active', 'edge', 'primary', selected > 0, 'Chants de la planche active'),
        btn(`Sélection (${selected})`, 'edge', 'selection', selected > 0, 'Chants des planches sélectionnées'),
        btn('Tout', 'edge', 'all', total > 0, 'Chants de toutes les planches')),
    );
  }
}
