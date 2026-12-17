import { describe, expect, it } from 'vitest';
import {
  cloneBoard, cloneProject, createBoard, createProject, grainAxis, grainForAxis, keepGrainAxis, newId, nextBoardName, round, thickness, thicknessAxis,
} from './model';

describe('createBoard', () => {
  it('valeurs par défaut', () => {
    const b = createBoard();
    expect(b.name).toBe('Planche');
    expect(b.size).toEqual([600, 18, 300]);
    expect(b.position).toEqual([0, 9, 0]);
    expect(b.rotation).toEqual([0, 0, 0]);
    expect(b.materialId).toBeNull();
    expect(b.edgeMaterialId).toBeNull();
    expect(b.grain).toBe(0);
    expect(b.texScaleMm).toBeNull();
    expect(b.texOffset).toEqual([0, 0]);
    expect(b.id).toMatch(/^b_/);
  });
  it('par défaut, la planche est posée sur le sol (Y min = 0)', () => {
    const b = createBoard();
    expect(b.position[1] - b.size[1] / 2).toBe(0);
  });
  it('copie les tableaux fournis (pas de partage de référence)', () => {
    const size: [number, number, number] = [1, 2, 3];
    const texOffset: [number, number] = [0.1, 0.2];
    const b = createBoard({ size, texOffset });
    size[0] = 99; texOffset[0] = 99;
    expect(b.size[0]).toBe(1);
    expect(b.texOffset[0]).toBe(0.1);
  });
  it('conserve les valeurs « fausses » explicites (0, 90, chaînes)', () => {
    const b = createBoard({ grain: 90, texScaleMm: 0, materialId: 'm1', id: 'x', name: '' });
    expect(b.grain).toBe(90);
    expect(b.texScaleMm).toBe(0);
    expect(b.materialId).toBe('m1');
    expect(b.id).toBe('x');
    expect(b.name).toBe('');
  });
});

describe('newId', () => {
  it('10 000 identifiants uniques', () => {
    const ids = new Set(Array.from({ length: 10000 }, () => newId()));
    expect(ids.size).toBe(10000);
  });
  it('préfixe personnalisé', () => {
    expect(newId('m')).toMatch(/^m_[0-9a-z]+$/);
  });
});

describe('cloneBoard / cloneProject', () => {
  it('cloneBoard : copie profonde des tableaux', () => {
    const a = createBoard();
    const b = cloneBoard(a);
    expect(b).toEqual(a);
    b.size[0] = 1; b.position[0] = 1; b.rotation[0] = 1; b.texOffset[0] = 1;
    expect(a.size[0]).toBe(600);
    expect(a.position[0]).toBe(0);
    expect(a.rotation[0]).toBe(0);
    expect(a.texOffset[0]).toBe(0);
  });
  it('cloneProject : copie profonde', () => {
    const p = createProject('Test');
    p.boards.push(createBoard());
    const q = cloneProject(p);
    expect(q).toEqual(p);
    q.boards[0].size[0] = 1;
    q.boards.push(createBoard());
    expect(p.boards).toHaveLength(1);
    expect(p.boards[0].size[0]).toBe(600);
  });
  it('createProject : version 1, vide, nom par défaut', () => {
    expect(createProject()).toEqual({ version: 1, name: 'Sans titre', boards: [], materials: [] });
  });
});

describe('épaisseur et fil', () => {
  it('épaisseur sur chacun des trois axes', () => {
    expect(thickness([600, 18, 300])).toBe(18);
    expect(thickness([19, 720, 560])).toBe(19);
    expect(thickness([600, 720, 3])).toBe(3);
  });
  it('égalités : premier axe minimal', () => {
    expect(thicknessAxis([18, 18, 18])).toBe(0);
    expect(thicknessAxis([600, 18, 18])).toBe(1);
    expect(thicknessAxis([18, 600, 18])).toBe(0);
  });
  it('le fil n\'est jamais l\'axe de l\'épaisseur, et 0°/90° sont distincts', () => {
    const sizes: [number, number, number][] = [[600, 18, 300], [18, 720, 560], [600, 720, 5], [100, 100, 100], [18, 18, 600]];
    for (const s of sizes) {
      expect(grainAxis(s, 0)).not.toBe(thicknessAxis(s));
      expect(grainAxis(s, 90)).not.toBe(thicknessAxis(s));
      expect(grainAxis(s, 0)).not.toBe(grainAxis(s, 90));
    }
  });
  it('valeurs nulles ou négatives : la plus petite valeur reste l\'épaisseur (pas d\'exception)', () => {
    expect(thicknessAxis([600, 0, 300])).toBe(1);
    expect(thicknessAxis([600, 18, -5])).toBe(2);
  });
});

describe('round', () => {
  it('arrondit à 2 décimales par défaut', () => {
    expect(round(17.999999)).toBe(18);
    expect(round(1.234)).toBe(1.23);
    expect(round(1.236)).toBe(1.24);
  });
  it('nombre de décimales configurable', () => {
    expect(round(1.23456, 3)).toBe(1.235);
    expect(round(1.5, 0)).toBe(2);
  });
  it('ne renvoie jamais -0', () => {
    expect(Object.is(round(-0.001), 0)).toBe(true);
    expect(Object.is(round(-0), 0)).toBe(true);
  });
  it('valeurs négatives', () => {
    expect(round(-1.236)).toBe(-1.24);
  });
});

describe('nextBoardName (bug testeur 5)', () => {
  it('liste vide → Planche 1', () => {
    expect(nextBoardName([])).toBe('Planche 1');
  });
  it('plus petit numéro libre', () => {
    expect(nextBoardName(['Planche 2', 'Planche 3'])).toBe('Planche 1');
    expect(nextBoardName(['Planche 1', 'Planche 3'])).toBe('Planche 2');
    expect(nextBoardName(['Planche 1', 'Planche 2'])).toBe('Planche 3');
  });
  it('ignore les autres noms', () => {
    expect(nextBoardName(['Planche 1 (copie)', 'Caisson — Dessus', 'Planche x', 'Planche'])).toBe('Planche 1');
  });
  it('jamais de doublon après suppression puis ajout', () => {
    const names = ['Planche 1', 'Planche 2'];
    names.splice(0, 1);
    const n = nextBoardName(names);
    expect(names).not.toContain(n);
  });
});

describe('sens du fil par planche', () => {
  it('grainForAxis : valeur de grain qui met le fil le long d\'un axe', () => {
    expect(grainForAxis([600, 18, 300], 0)).toBe(0);
    expect(grainForAxis([600, 18, 300], 2)).toBe(90);
    expect(grainForAxis([600, 18, 300], 1)).toBeNull(); // épaisseur
  });

  it('keepGrainAxis : le fil garde son axe quand une autre dimension devient la plus grande', () => {
    // Fil le long de Z (travers) sur 600 × 18 × 300, puis Z passe à 800 : le fil reste sur Z.
    const g = keepGrainAxis([600, 18, 300], [600, 18, 800], 90);
    expect(g).toBe(0);
    expect(grainAxis([600, 18, 800], g)).toBe(2);
    // Fil le long de X : X reste la plus grande, rien ne change.
    expect(keepGrainAxis([600, 18, 300], [700, 18, 300], 0)).toBe(0);
  });

  it('keepGrainAxis : si l\'épaisseur change d\'axe, la valeur est gardée (règle de la plus grande dimension)', () => {
    expect(keepGrainAxis([600, 18, 300], [10, 18, 300], 0)).toBe(0);
    // Planche neuve à plat (fil le long de X) mise aux cotes d'un fond vertical : fil le long de Y (579).
    expect(keepGrainAxis([600, 18, 300], [479, 579, 6], 0)).toBe(0);
    expect(grainAxis([479, 579, 6], 0)).toBe(1);
  });
});
