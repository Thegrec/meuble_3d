import { describe, expect, it } from 'vitest';
import { History } from './history';

describe('History', () => {
  it('annule et rétablit', () => {
    const h = new History({ n: 0 });
    h.commit({ n: 1 });
    h.commit({ n: 2 });
    expect(h.commit({ n: 2 })).toBe(false);
    expect(h.undo()).toEqual({ n: 1 });
    expect(h.undo()).toEqual({ n: 0 });
    expect(h.undo()).toBeNull();
    expect(h.redo()).toEqual({ n: 1 });
    h.commit({ n: 5 });
    expect(h.canRedo).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Cas limites ajoutés par l'agent testeur
// ---------------------------------------------------------------------------
describe('History — cas limites', () => {
  it('historique neuf : rien à annuler ni à rétablir', () => {
    const h = new History({ n: 0 });
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(false);
    expect(h.undo()).toBeNull();
    expect(h.redo()).toBeNull();
    expect(h.current()).toEqual({ n: 0 });
  });
  it('commit d\'un état identique : false, aucune entrée', () => {
    const h = new History({ n: 0 });
    expect(h.commit({ n: 0 })).toBe(false);
    expect(h.canUndo).toBe(false);
  });
  it('commit d\'un état identique ne vide pas le rétablir', () => {
    const h = new History({ n: 0 });
    h.commit({ n: 1 });
    h.undo();
    expect(h.commit({ n: 0 })).toBe(false);
    expect(h.canRedo).toBe(true);
    expect(h.redo()).toEqual({ n: 1 });
  });
  it('une nouvelle action après annulation efface le rétablir', () => {
    const h = new History({ n: 0 });
    h.commit({ n: 1 });
    h.commit({ n: 2 });
    h.undo();
    h.undo();
    expect(h.canRedo).toBe(true);
    expect(h.commit({ n: 9 })).toBe(true);
    expect(h.canRedo).toBe(false);
    expect(h.redo()).toBeNull();
    expect(h.undo()).toEqual({ n: 0 });
    expect(h.undo()).toBeNull();
  });
  it('isolation : modifier l\'objet après commit n\'altère pas l\'historique', () => {
    const state = { boards: [1, 2] };
    const h = new History({ boards: [] as number[] });
    h.commit(state);
    state.boards.push(3);
    expect(h.current()).toEqual({ boards: [1, 2] });
    // un commit de l'objet modifié est bien vu comme un changement
    expect(h.commit(state)).toBe(true);
    expect(h.undo()).toEqual({ boards: [1, 2] });
  });
  it('les états renvoyés sont des copies indépendantes', () => {
    const h = new History({ a: [1] });
    h.commit({ a: [2] });
    const u = h.undo()!;
    u.a.push(99);
    expect(h.current()).toEqual({ a: [1] });
    const c = h.current();
    c.a.push(5);
    expect(h.current()).toEqual({ a: [1] });
  });
  it('historique plein : la limite est respectée, les plus anciens sont oubliés', () => {
    const h = new History({ n: 0 }, 3);
    for (let i = 1; i <= 5; i++) h.commit({ n: i });
    expect(h.undo()).toEqual({ n: 4 });
    expect(h.undo()).toEqual({ n: 3 });
    expect(h.undo()).toEqual({ n: 2 });
    expect(h.undo()).toBeNull();
    expect(h.current()).toEqual({ n: 2 });
    // tout peut être rétabli
    expect(h.redo()).toEqual({ n: 3 });
    expect(h.redo()).toEqual({ n: 4 });
    expect(h.redo()).toEqual({ n: 5 });
    expect(h.redo()).toBeNull();
  });
  it('limite exactement atteinte : aucune perte', () => {
    const h = new History({ n: 0 }, 3);
    for (let i = 1; i <= 3; i++) h.commit({ n: i });
    h.undo(); h.undo();
    expect(h.undo()).toEqual({ n: 0 });
  });
  it('limite par défaut : 200 annulations', () => {
    const h = new History({ n: 0 });
    for (let i = 1; i <= 250; i++) h.commit({ n: i });
    let count = 0;
    while (h.undo()) count++;
    expect(count).toBe(200);
    expect(h.current()).toEqual({ n: 50 });
  });
  it('limite nulle : aucune annulation possible', () => {
    const h = new History({ n: 0 }, 0);
    h.commit({ n: 1 });
    expect(h.canUndo).toBe(false);
    expect(h.current()).toEqual({ n: 1 });
  });
  it('rétablir puis annuler de nouveau : cycle cohérent', () => {
    const h = new History({ n: 0 });
    h.commit({ n: 1 });
    for (let i = 0; i < 5; i++) {
      expect(h.undo()).toEqual({ n: 0 });
      expect(h.redo()).toEqual({ n: 1 });
    }
    expect(h.canRedo).toBe(false);
    expect(h.canUndo).toBe(true);
  });
  it('reset : vide le passé et le futur', () => {
    const h = new History({ n: 0 });
    h.commit({ n: 1 });
    h.commit({ n: 2 });
    h.undo();
    h.reset({ n: 42 });
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(false);
    expect(h.current()).toEqual({ n: 42 });
  });
  it('l\'ordre des clés compte (sérialisation JSON) : documenté', () => {
    const h = new History<Record<string, number>>({ a: 1, b: 2 });
    // même contenu, ordre différent → vu comme un changement (sans conséquence pour l'éditeur)
    expect(h.commit({ b: 2, a: 1 })).toBe(true);
  });
});
