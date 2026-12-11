/** Liste des planches (panneau gauche) : sélection, Maj+clic, double-clic pour renommer. */
import type { Board } from '../core/model';
import { round } from '../core/model';
import { h } from './dom';

export interface BoardListHandlers {
  /** `single` (Alt+clic) : seulement cette planche, même si elle est liée. */
  select(id: string, additive: boolean, single: boolean): void;
  rename(id: string, name: string): void;
}

export class BoardList {
  private signature = '';
  constructor(private readonly ul: HTMLElement, private readonly countEl: HTMLElement, private readonly handlers: BoardListHandlers) {}

  render(boards: Board[], selected: ReadonlySet<string>): void {
    // Ne pas détruire un champ de renommage en cours.
    if (this.ul.querySelector('input')) return;
    this.countEl.textContent = String(boards.length);
    // Si seule la sélection change, on garde les éléments (sinon le double-clic serait perdu).
    const signature = boards.map((b) => `${b.id}|${b.name}|${b.size.join('x')}|${b.groupId ?? ''}`).join('\n');
    if (signature === this.signature && boards.length > 0) {
      this.ul.querySelectorAll<HTMLElement>('li[data-id]').forEach((li) => {
        li.classList.toggle('selected', selected.has(li.dataset.id ?? ''));
      });
      this.ul.querySelector('li.selected')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    this.signature = signature;
    this.ul.replaceChildren();
    if (boards.length === 0) {
      this.ul.append(h('li', { className: 'empty' }, 'Aucune planche. Ajoutez-en une ou insérez un gabarit.'));
      return;
    }
    // Numéro de groupe affiché (🔗1, 🔗2…) dans l'ordre d'apparition.
    const groupNo = new Map<string, number>();
    for (const b of boards) if (b.groupId && !groupNo.has(b.groupId)) groupNo.set(b.groupId, groupNo.size + 1);
    for (const b of boards) {
      const dims = `${round(b.size[0], 1)}×${round(b.size[1], 1)}×${round(b.size[2], 1)}`;
      const nameSpan = h('span', { className: 'name', title: b.name }, b.name);
      const link = b.groupId
        ? h('span', { className: 'link', title: `Liée (groupe ${groupNo.get(b.groupId)}) — Alt+clic pour la sélectionner seule` }, `🔗${groupNo.get(b.groupId)}`)
        : null;
      const li = h('li', { className: selected.has(b.id) ? 'selected' : '', 'data-id': b.id }, nameSpan, link, h('span', { className: 'dims' }, dims));
      li.addEventListener('click', (e) => this.handlers.select(b.id, e.shiftKey, e.altKey));
      li.addEventListener('dblclick', () => this.startRename(li, b));
      this.ul.append(li);
    }
    this.ul.querySelector('li.selected')?.scrollIntoView({ block: 'nearest' });
  }

  private startRename(li: HTMLElement, b: Board): void {
    const input = h('input', { type: 'text', value: b.name });
    li.replaceChildren(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (apply: boolean) => {
      if (done) return;
      done = true;
      const name = input.value.trim();
      input.remove();
      this.signature = ''; // force la reconstruction
      if (apply && name && name !== b.name) this.handlers.rename(b.id, name);
      else this.handlers.rename(b.id, b.name); // force un rafraîchissement
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') finish(true);
      else if (e.key === 'Escape') finish(false);
      e.stopPropagation();
    });
    input.addEventListener('blur', () => finish(true));
  }
}
