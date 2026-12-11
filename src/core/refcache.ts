/**
 * Cache asynchrone à compteur de références (pur) : une valeur est créée au premier `acquire`
 * et libérée (`dispose`) quand le dernier utilisateur appelle `release`.
 * Sert au cache de textures (src/scene/materials.ts).
 */
interface Entry<T> {
  count: number;
  promise: Promise<T>;
}

export class RefCache<T> {
  private entries = new Map<string, Entry<T>>();

  constructor(private readonly dispose: (value: T, key: string) => void) {}

  /** Renvoie la valeur (créée si besoin) et incrémente le compteur. */
  acquire(key: string, create: () => Promise<T>): Promise<T> {
    let e = this.entries.get(key);
    if (!e) {
      e = { count: 0, promise: create() };
      // Évite une « unhandled rejection » si personne n'attend la promesse.
      e.promise.catch(() => {});
      this.entries.set(key, e);
    }
    e.count++;
    return e.promise;
  }

  /** Décrémente ; à zéro, retire l'entrée et libère la valeur (dès qu'elle est prête). */
  release(key: string): void {
    const e = this.entries.get(key);
    if (!e) return;
    e.count--;
    if (e.count > 0) return;
    this.entries.delete(key);
    e.promise.then((v) => {
      try {
        this.dispose(v, key);
      } catch (err) {
        console.warn('Libération impossible :', key, err);
      }
    }, () => {});
  }

  count(key: string): number {
    return this.entries.get(key)?.count ?? 0;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  get size(): number {
    return this.entries.size;
  }
}
