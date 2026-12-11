import { describe, expect, it, vi } from 'vitest';
import { RefCache } from './refcache';

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('RefCache (cache de textures à compteur de références)', () => {
  it('crée une seule fois et partage la valeur', async () => {
    const dispose = vi.fn();
    const c = new RefCache<{ id: number }>(dispose);
    const create = vi.fn(async () => ({ id: 1 }));
    const a = await c.acquire('k', create);
    const b = await c.acquire('k', create);
    expect(a).toBe(b);
    expect(create).toHaveBeenCalledTimes(1);
    expect(c.count('k')).toBe(2);
  });

  it('libère au dernier release seulement', async () => {
    const dispose = vi.fn();
    const c = new RefCache<string>(dispose);
    await c.acquire('k', async () => 'tex');
    await c.acquire('k', async () => 'tex');
    c.release('k');
    await tick();
    expect(dispose).not.toHaveBeenCalled();
    c.release('k');
    await tick();
    expect(dispose).toHaveBeenCalledWith('tex', 'k');
    expect(c.has('k')).toBe(false);
    expect(c.size).toBe(0);
  });

  it('release avant la fin du chargement : libéré quand prêt', async () => {
    const dispose = vi.fn();
    const c = new RefCache<string>(dispose);
    let resolve!: (v: string) => void;
    void c.acquire('k', () => new Promise<string>((r) => { resolve = r; }));
    c.release('k');
    expect(dispose).not.toHaveBeenCalled();
    resolve('tex');
    await tick();
    expect(dispose).toHaveBeenCalledWith('tex', 'k');
  });

  it('échec de création : pas de dispose, entrée retirée au release, nouvel essai possible', async () => {
    const dispose = vi.fn();
    const c = new RefCache<string>(dispose);
    await expect(c.acquire('k', async () => { throw new Error('x'); })).rejects.toThrow('x');
    c.release('k');
    await tick();
    expect(dispose).not.toHaveBeenCalled();
    expect(await c.acquire('k', async () => 'ok')).toBe('ok');
  });

  it('release d\'une clé inconnue : sans effet', () => {
    const c = new RefCache<string>(() => {});
    expect(() => c.release('absent')).not.toThrow();
  });
});
