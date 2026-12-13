import { describe, expect, it } from 'vitest';
import { createBoard, type Board } from './model';
import {
  cleanupGroups, elementCount, expandToGroups, linkBoards, nudgeAxes, nudgeStep, regroupCopies, unlinkBoards,
} from './link';
import { History } from './history';
import { caisson, DEFAULT_CAISSON, DEFAULT_TIROIR, tiroir } from './templates';
import { normalizeBoard, parseProjectJson } from './projectFile';

function boards(): Board[] {
  return [
    createBoard({ id: 'a' }), createBoard({ id: 'b' }), createBoard({ id: 'c' }), createBoard({ id: 'd' }),
  ];
}

describe('groupes de planches liées', () => {
  it('lier puis étendre la sélection au groupe, principale en dernier', () => {
    const bs = boards();
    expect(linkBoards(bs, ['a', 'b'], 'g1')).toBe(2);
    expect(expandToGroups(bs, ['a'])).toEqual(['b', 'a']);
    expect(expandToGroups(bs, ['c', 'b'])).toEqual(['c', 'a', 'b']);
    expect(expandToGroups(bs, ['d'])).toEqual(['d']);
    expect(expandToGroups(bs, [])).toEqual([]);
    expect(elementCount(bs, ['a', 'b'])).toBe(1);
    expect(elementCount(bs, ['a', 'b', 'c'])).toBe(2);
  });

  it('lier un groupe et une planche fusionne en un seul groupe', () => {
    const bs = boards();
    linkBoards(bs, ['a', 'b'], 'g1');
    expect(linkBoards(bs, ['a', 'c'], 'g2')).toBe(3);
    expect(bs.filter((b) => b.groupId === 'g2').map((b) => b.id)).toEqual(['a', 'b', 'c']);
    expect(bs.some((b) => b.groupId === 'g1')).toBe(false);
  });

  it('une seule planche : rien n\'est lié', () => {
    const bs = boards();
    expect(linkBoards(bs, ['a'], 'g')).toBe(0);
    expect(bs.every((b) => !b.groupId)).toBe(true);
  });

  it('délier retire tout le groupe', () => {
    const bs = boards();
    linkBoards(bs, ['a', 'b', 'c'], 'g');
    expect(unlinkBoards(bs, ['b'])).toBe(3);
    expect(bs.every((b) => !('groupId' in b))).toBe(true);
    expect(unlinkBoards(bs, ['a'])).toBe(0);
  });

  it('groupes d\'une seule planche nettoyés (suppression)', () => {
    const bs = boards();
    linkBoards(bs, ['a', 'b'], 'g');
    const rest = bs.filter((b) => b.id !== 'a');
    cleanupGroups(rest);
    expect(rest.every((b) => !b.groupId)).toBe(true);
  });

  it('copies d\'un groupe : nouveau groupe', () => {
    const bs = boards();
    linkBoards(bs, ['a', 'b'], 'g');
    const copies = bs.slice(0, 3).map((b) => ({ ...b }));
    regroupCopies(copies, () => 'g-copie');
    expect(copies.map((c) => c.groupId)).toEqual(['g-copie', 'g-copie', undefined]);
    // Copie d'une seule planche d'un groupe : pas de groupe.
    const single = [{ ...bs[0] }];
    regroupCopies(single, () => 'x');
    expect(single[0].groupId).toBeUndefined();
  });
});

describe('flèches', () => {
  it('vue de face : → = +X, ↑ = +Y, Page = Z', () => {
    const a = nudgeAxes([1, 0, 0], [0, 1, 0]);
    expect(a.horizontal).toEqual({ axis: 0, sign: 1 });
    expect(a.vertical).toEqual({ axis: 1, sign: 1 });
    expect(a.depth.axis).toBe(2);
  });

  it('vue de dessus : ↑ = −Z (fond), Page = Y', () => {
    const a = nudgeAxes([1, 0, 0], [0, 0, -1]);
    expect(a.vertical).toEqual({ axis: 2, sign: -1 });
    expect(a.depth.axis).toBe(1);
  });

  it('vue de côté (depuis +X) : → = −Z', () => {
    const a = nudgeAxes([0, 0, -1], [0, 1, 0]);
    expect(a.horizontal).toEqual({ axis: 2, sign: -1 });
    expect(a.vertical.axis).toBe(1);
    expect(a.depth.axis).toBe(0);
  });

  it('vue orbitale inclinée : axes dominants', () => {
    const a = nudgeAxes([0.8, 0, -0.6], [0.2, 0.9, 0.3]);
    expect(a.horizontal.axis).toBe(0);
    expect(a.vertical.axis).toBe(1);
  });

  it('pas : 1 mm, Maj 10 mm, Alt 0,1 mm', () => {
    expect(nudgeStep({ shiftKey: false, altKey: false })).toBe(1);
    expect(nudgeStep({ shiftKey: true, altKey: false })).toBe(10);
    expect(nudgeStep({ shiftKey: false, altKey: true })).toBe(0.1);
  });
});

describe('History.amend', () => {
  it('regroupe un geste en une seule annulation', () => {
    const h = new History({ x: 0 });
    h.commit({ x: 1 });
    h.amend({ x: 2 });
    h.amend({ x: 3 });
    expect(h.undo()).toEqual({ x: 0 });
    expect(h.redo()).toEqual({ x: 3 });
  });
  it('sans état précédent : comme commit', () => {
    const h = new History({ x: 0 });
    expect(h.amend({ x: 1 })).toBe(true);
    expect(h.undo()).toEqual({ x: 0 });
  });
});

describe('fichier projet', () => {
  it('groupId lu, groupes isolés retirés', () => {
    const b = normalizeBoard({ id: 'a', name: 'A', groupId: ' g1 ' }, new Set(), []);
    expect(b?.groupId).toBe('g1');
    const parsed = parseProjectJson(JSON.stringify({
      format: 'meuble3d', version: 1, name: 'P',
      boards: [{ id: 'a', groupId: 'g' }, { id: 'b', groupId: 'g' }, { id: 'c', groupId: 'seul' }, { id: 'd', groupId: 42 }],
      materials: [],
    }));
    expect(parsed.boards.map((x) => x.groupId)).toEqual(['g', 'g', undefined, undefined]);
  });
});

describe('gabarits liés', () => {
  it('toutes les planches d\'un caisson ou d\'un tiroir forment un seul élément', () => {
    for (const bs of [caisson(DEFAULT_CAISSON), tiroir(DEFAULT_TIROIR)]) {
      expect(linkBoards(bs, bs.map((b) => b.id), 'g1')).toBe(bs.length);
      expect(new Set(bs.map((b) => b.groupId))).toEqual(new Set(['g1']));
      expect(elementCount(bs, bs.map((b) => b.id))).toBe(1);
      expect(expandToGroups(bs, [bs[0].id])).toHaveLength(bs.length);
    }
  });
});
