// Tests complémentaires de l'étape 2 (agent testeur) : RefCache (cache de textures à compteur).
import { describe, expect, it, vi } from 'vitest';
import { RefCache } from './refcache';

type Listener = (...a: unknown[]) => void;
/** `process` de Node, typé localement (le tsconfig du projet n'inclut pas @types/node). */
const proc = (globalThis as unknown as {
  process: { on(e: string, f: Listener): void; off(e: string, f: Listener): void; listeners(e: string): Listener[]; removeAllListeners(e: string): void };
}).process;

const tick = () => new Promise((r) => setTimeout(r, 0));

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('RefCache — dispose à zéro', () => {
  it('dispose appelé exactement une fois, même si release est appelé trop souvent', async () => {
    const dispose = vi.fn();
    const c = new RefCache<string>(dispose);
    await c.acquire('k', async () => 'v');
    c.release('k');
    c.release('k');
    c.release('k');
    await tick();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(c.count('k')).toBe(0);
  });

  it('un release en trop ne rend pas le compteur négatif pour la génération suivante', async () => {
    const dispose = vi.fn();
    const c = new RefCache<string>(dispose);
    await c.acquire('k', async () => 'v1');
    c.release('k');
    c.release('k'); // en trop
    await c.acquire('k', async () => 'v2');
    expect(c.count('k')).toBe(1);
    await tick();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledWith('v1', 'k');
  });

  it('clés indépendantes', async () => {
    const dispose = vi.fn();
    const c = new RefCache<string>(dispose);
    await c.acquire('a', async () => 'A');
    await c.acquire('b', async () => 'B');
    c.release('a');
    await tick();
    expect(dispose).toHaveBeenCalledWith('A', 'a');
    expect(c.has('b')).toBe(true);
    expect(c.size).toBe(1);
  });

  it('ré-acquisition après dispose : nouvelle création, ancienne valeur jamais réutilisée', async () => {
    const dispose = vi.fn();
    const c = new RefCache<{ n: number }>(dispose);
    let n = 0;
    const create = async () => ({ n: ++n });
    const a = await c.acquire('k', create);
    c.release('k');
    const b = await c.acquire('k', create);
    expect(b).not.toBe(a);
    await tick();
    expect(dispose).toHaveBeenCalledWith(a, 'k');
    expect(dispose).not.toHaveBeenCalledWith(b, 'k');
  });
});

describe('RefCache — acquisitions concurrentes', () => {
  it('N acquisitions pendant le chargement : une seule création, même valeur pour tous', async () => {
    const c = new RefCache<object>(() => {});
    const d = deferred<object>();
    const create = vi.fn(() => d.promise);
    const ps = Array.from({ length: 10 }, () => c.acquire('k', create));
    expect(create).toHaveBeenCalledTimes(1);
    expect(c.count('k')).toBe(10);
    const v = {};
    d.resolve(v);
    const all = await Promise.all(ps);
    expect(all.every((x) => x === v)).toBe(true);
  });

  it('release jusqu\'à zéro puis acquire pendant le chargement : deux créations, l\'ancienne libérée à sa résolution', async () => {
    const dispose = vi.fn();
    const c = new RefCache<string>(dispose);
    const d1 = deferred<string>();
    const d2 = deferred<string>();
    void c.acquire('k', () => d1.promise);
    c.release('k');
    const p2 = c.acquire('k', () => d2.promise);
    d2.resolve('v2');
    expect(await p2).toBe('v2');
    d1.resolve('v1');
    await tick();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledWith('v1', 'k');
    expect(c.count('k')).toBe(1);
  });

  it('ordre de résolution inversé entre clés : chaque clé reçoit sa valeur', async () => {
    const c = new RefCache<string>(() => {});
    const da = deferred<string>();
    const db = deferred<string>();
    const pa = c.acquire('a', () => da.promise);
    const pb = c.acquire('b', () => db.promise);
    db.resolve('B');
    da.resolve('A');
    expect(await pa).toBe('A');
    expect(await pb).toBe('B');
  });
});

describe('RefCache — échec de chargement', () => {
  it('pas de « unhandled rejection » si personne n\'attend la promesse', async () => {
    const onUnhandled = vi.fn();
    proc.on('unhandledRejection', onUnhandled);
    try {
      const c = new RefCache<string>(() => {});
      void c.acquire('k', () => Promise.reject(new Error('illisible'))).catch(() => {});
      c.release('k');
      await tick();
      await tick();
      expect(onUnhandled).not.toHaveBeenCalled();
    } finally {
      proc.off('unhandledRejection', onUnhandled);
    }
  });

  it('échec : tous les demandeurs concurrents reçoivent l\'erreur ; l\'échec reste en cache tant qu\'il est référencé', async () => {
    const c = new RefCache<string>(() => {});
    const create = vi.fn(async () => { throw new Error('KO'); });
    const p1 = c.acquire('k', create);
    const p2 = c.acquire('k', create);
    await expect(p1).rejects.toThrow('KO');
    await expect(p2).rejects.toThrow('KO');
    // Comportement constaté : tant qu'une référence existe, un nouvel acquire renvoie l'échec mis en cache.
    await expect(c.acquire('k', async () => 'ok')).rejects.toThrow('KO');
    expect(create).toHaveBeenCalledTimes(1);
    c.release('k'); c.release('k'); c.release('k');
    expect(c.has('k')).toBe(false);
    expect(await c.acquire('k', async () => 'ok')).toBe('ok');
  });

  it('create qui lève une exception synchrone : propagée par acquire, aucune entrée créée', () => {
    const c = new RefCache<string>(() => {});
    expect(() => c.acquire('k', () => { throw new Error('sync'); })).toThrow('sync');
    expect(c.has('k')).toBe(false);
    expect(c.size).toBe(0);
  });

  // Corrigé à l'étape 3 (ex-BUG) : une exception levée par `dispose` (ex. texture déjà libérée par ailleurs) devient une
  // « unhandled rejection » : `e.promise.then(v => this.dispose(v, key), () => {})` n'a pas de catch
  // (src/core/refcache.ts:36). Gravité faible (THREE.Texture.dispose ne lève pas en pratique).
  it('dispose qui lève : pas de rejet non géré', async () => {
    const onUnhandled = vi.fn();
    const listeners = proc.listeners('unhandledRejection');
    proc.removeAllListeners('unhandledRejection');
    proc.on('unhandledRejection', onUnhandled);
    try {
      const c = new RefCache<string>(() => { throw new Error('dispose KO'); });
      await c.acquire('k', async () => 'v');
      c.release('k');
      await new Promise((r) => setTimeout(r, 20));
      expect(onUnhandled).not.toHaveBeenCalled();
    } finally {
      proc.removeAllListeners('unhandledRejection');
      for (const l of listeners) proc.on('unhandledRejection', l);
    }
  });
});
