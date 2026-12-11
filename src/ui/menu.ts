/**
 * Menu déroulant accessible (bouton + liste d'éléments role="menuitem").
 * Ouverture : clic, Entrée/Espace/Flèche bas. Fermeture : Échap, clic ailleurs, choix d'un élément.
 * Navigation : flèches haut/bas, Début/Fin.
 */
export class DropdownMenu {
  private open = false;

  constructor(private readonly button: HTMLButtonElement, private readonly menu: HTMLElement) {
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', 'false');
    menu.hidden = true;
    button.addEventListener('click', () => (this.open ? this.close() : this.show()));
    button.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); this.show(); }
    });
    menu.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[role="menuitem"]')) this.close(false);
    });
    menu.addEventListener('keydown', (e) => {
      const items = this.items();
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
      else if (e.key === 'Home') { e.preventDefault(); items[0]?.focus(); }
      else if (e.key === 'End') { e.preventDefault(); items[items.length - 1]?.focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); this.close(); }
      else if (e.key === 'Tab') this.close(false);
      e.stopPropagation();
    });
    document.addEventListener('pointerdown', (e) => {
      if (this.open && !this.menu.contains(e.target as Node) && !this.button.contains(e.target as Node)) this.close(false);
    });
  }

  get isOpen(): boolean {
    return this.open;
  }

  private items(): HTMLButtonElement[] {
    return [...this.menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')];
  }

  show(): void {
    this.open = true;
    this.menu.hidden = false;
    this.button.setAttribute('aria-expanded', 'true');
    this.button.classList.add('active');
    this.items()[0]?.focus();
  }

  close(focusButton = true): void {
    if (!this.open) return;
    this.open = false;
    this.menu.hidden = true;
    this.button.setAttribute('aria-expanded', 'false');
    this.button.classList.remove('active');
    if (focusButton) this.button.focus();
  }
}
