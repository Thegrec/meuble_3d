/**
 * Historique annuler/rétablir par instantanés sérialisés (pur).
 * `present` est l'état courant validé ; chaque `commit` différent empile l'ancien état.
 */
export class History<T> {
  private past: string[] = [];
  private future: string[] = [];
  private present: string;

  constructor(initial: T, private readonly limit = 200) {
    this.present = JSON.stringify(initial);
  }

  /** Enregistre un nouvel état. Renvoie false si rien n'a changé. */
  commit(state: T): boolean {
    const s = JSON.stringify(state);
    if (s === this.present) return false;
    this.past.push(this.present);
    if (this.past.length > this.limit) this.past.shift();
    this.present = s;
    this.future = [];
    return true;
  }

  /**
   * Remplace l'état courant sans créer d'entrée (suite d'un même geste, ex. appuis répétés sur
   * une flèche) : un seul « Annuler » ramène à l'état d'avant le geste. Sans état précédent, équivaut à commit.
   */
  amend(state: T): boolean {
    if (this.past.length === 0) return this.commit(state);
    const s = JSON.stringify(state);
    if (s === this.present) return false;
    this.present = s;
    this.future = [];
    return true;
  }

  /** Réinitialise l'historique (nouveau projet, ouverture). */
  reset(state: T): void {
    this.past = [];
    this.future = [];
    this.present = JSON.stringify(state);
  }

  undo(): T | null {
    const prev = this.past.pop();
    if (prev === undefined) return null;
    this.future.push(this.present);
    this.present = prev;
    return JSON.parse(prev) as T;
  }

  redo(): T | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(this.present);
    this.present = next;
    return JSON.parse(next) as T;
  }

  /** Dernier état validé (copie). */
  current(): T {
    return JSON.parse(this.present) as T;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }
}
