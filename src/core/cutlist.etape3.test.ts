// Tests complémentaires de l'étape 3 (agent TESTEUR) : liste de découpe et CSV pour Excel FR.
// Convention : `it.fails` + « BUG: » = bug constaté et documenté (la suite reste verte).
import { describe, expect, it } from 'vitest';
import { createBoard, type Board } from './model';
import {
  buildCutList, csvCell, cutDimensions, cutListToCsv, DEFAULT_MATERIAL_LABEL, formatAreaFr, formatNumberFr, round1, SAME_AS_FACES_LABEL,
} from './cutlist';

const names: Record<string, string> = { oak: 'Chêne', maple: 'Érable', beech: 'hêtre', zebra: 'Zébrano', walnut: 'Noyer' };
const namer = (id: string | null) => (id ? names[id] : undefined);
const B = (p: Partial<Board>) => createBoard(p);
const H = Math.PI / 2;

describe('planches pivotées et sens du fil', () => {
  it('rotation de 90° autour de Y ou de Z : mêmes dimensions de découpe, regroupées', () => {
    const base = { size: [18, 720, 555] as Board['size'], materialId: 'oak' };
    const list = buildCutList([
      B({ ...base, name: 'A' }),
      B({ ...base, name: 'B', rotation: [0, H, 0] }),
      B({ ...base, name: 'C', rotation: [0, 0, H] }),
      B({ ...base, name: 'D', rotation: [H, H, H] }),
    ], namer);
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0]).toMatchObject({ names: ['A', 'B', 'C', 'D'], length: 720, width: 555, thickness: 18, quantity: 4 });
  });
  it('épaisseur sur n\'importe quel axe', () => {
    expect(cutDimensions({ size: [600, 18, 300], grain: 0 })).toEqual({ length: 600, width: 300, thickness: 18 });
    expect(cutDimensions({ size: [300, 600, 18], grain: 0 })).toEqual({ length: 600, width: 300, thickness: 18 });
    expect(cutDimensions({ size: [18, 300, 600], grain: 0 })).toEqual({ length: 600, width: 300, thickness: 18 });
  });
  it('fil 90 : longueur = petite dimension de la face, libellé « Travers (90°) »', () => {
    expect(cutDimensions({ size: [600, 18, 300], grain: 90 })).toEqual({ length: 300, width: 600, thickness: 18 });
    const [r] = buildCutList([B({ size: [600, 18, 300], grain: 90 })]).rows;
    expect(r.grain).toBe('Travers (90°)');
    expect(buildCutList([B({ size: [600, 18, 300], grain: 0 })]).rows[0].grain).toBe('Long');
  });
  it('même planche, fil 0 et fil 90 → deux lignes ; face carrée : longueur identique mais lignes distinctes', () => {
    expect(buildCutList([B({ grain: 0 }), B({ grain: 90 })]).rows).toHaveLength(2);
    const sq = buildCutList([B({ size: [500, 18, 500], grain: 0 }), B({ size: [500, 18, 500], grain: 90 })]).rows;
    expect(sq.map((r) => [r.length, r.width, r.grain])).toEqual([[500, 500, 'Long'], [500, 500, 'Travers (90°)']]);
  });
  it('dimensions égales (cube 18 × 18 × 18, tasseau 18 × 18 × 600)', () => {
    expect(cutDimensions({ size: [18, 18, 18], grain: 0 })).toEqual({ length: 18, width: 18, thickness: 18 });
    expect(cutDimensions({ size: [18, 18, 600], grain: 0 })).toEqual({ length: 600, width: 18, thickness: 18 });
    expect(cutDimensions({ size: [18, 18, 600], grain: 90 })).toEqual({ length: 18, width: 600, thickness: 18 });
  });
});

describe('regroupement au 0,1 mm', () => {
  it('écarts < 0,05 mm regroupés, ≥ 0,1 mm séparés', () => {
    const list = buildCutList([
      B({ name: 'A', size: [600.04, 18, 300] }),
      B({ name: 'B', size: [599.96, 18.01, 300.02] }),
      B({ name: 'C', size: [600.1, 18, 300] }),
    ]);
    expect(list.rows.map((r) => [r.names.join(','), r.length])).toEqual([['C', 600.1], ['A,B', 600]]);
  });
  it('flottants accumulés (0,1 + 0,2) regroupés avec la valeur exacte ; pas de « -0 »', () => {
    const list = buildCutList([B({ size: [300.3, 18, 100] }), B({ size: [300.1 + 0.2, 18, 100] })]);
    expect(list.rows).toHaveLength(1);
    expect(round1(-0.04)).toBe(0);
    expect(Object.is(round1(-0.04), -0)).toBe(false);
  });
  it('chants : même matériau que les faces (id identique ou null) → « Identique aux faces »', () => {
    const list = buildCutList([
      B({ name: 'A', materialId: 'oak', edgeMaterialId: null }),
      B({ name: 'B', materialId: 'oak', edgeMaterialId: 'oak' }),
      B({ name: 'C', materialId: 'oak', edgeMaterialId: 'walnut' }),
    ], namer);
    expect(list.rows.map((r) => [r.names.join(','), r.edges])).toEqual([['A,B', SAME_AS_FACES_LABEL], ['C', 'Noyer']]);
  });
  it('matériau inconnu ou null → « Bois par défaut » (regroupés ensemble)', () => {
    const list = buildCutList([B({ materialId: null }), B({ materialId: 'disparu' })], namer);
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0].material).toBe(DEFAULT_MATERIAL_LABEL);
  });
});

describe('tri et totaux', () => {
  it('matériaux en ordre alphabétique français (accents, casse), puis épaisseur ↓, surface ↓', () => {
    const list = buildCutList([
      B({ name: 'z', materialId: 'zebra' }),
      B({ name: 'e1', materialId: 'maple', size: [400, 18, 300] }),
      B({ name: 'e2', materialId: 'maple', size: [800, 18, 300] }),
      B({ name: 'e3', materialId: 'maple', size: [100, 22, 100] }),
      B({ name: 'h', materialId: 'beech' }),
      B({ name: 'c', materialId: 'oak' }),
      B({ name: 'd', materialId: null }),
    ], namer);
    expect(list.rows.map((r) => r.names[0])).toEqual(['d', 'c', 'e3', 'e2', 'e1', 'h', 'z']);
    expect(list.totals.map((t) => t.material)).toEqual(['Bois par défaut', 'Chêne', 'Érable', 'hêtre', 'Zébrano']);
  });
  it('totaux m² : longueur × largeur × quantité, 3 décimales, pièces', () => {
    const list = buildCutList([
      B({ materialId: 'oak', size: [720, 18, 555] }), B({ materialId: 'oak', size: [720, 18, 555] }),
      B({ materialId: 'oak', size: [1000, 19, 1000], grain: 90 }),
      B({ materialId: 'walnut', size: [10, 3, 10] }),
    ], namer);
    const oak = list.totals.find((t) => t.material === 'Chêne')!;
    expect(oak.pieces).toBe(3);
    expect(oak.areaM2).toBeCloseTo(0.72 * 0.555 * 2 + 1, 10);
    expect(formatAreaFr(oak.areaM2)).toBe('1,799');
    expect(formatAreaFr(list.totals.find((t) => t.material === 'Noyer')!.areaM2)).toBe('0,000');
    expect(formatAreaFr(0.0005)).toBe('0,001');
    expect(formatAreaFr(1234.5678)).toBe('1234,568');
  });
});

describe('format CSV (Excel FR)', () => {
  it('injection de formules : = + - @ tabulation et retour chariot préfixés d\'une apostrophe', () => {
    expect(csvCell('=SOMME(A1:A9)')).toBe("'=SOMME(A1:A9)");
    expect(csvCell('+33 6')).toBe("'+33 6");
    expect(csvCell('-2+3')).toBe("'-2+3");
    expect(csvCell('@SUM(1)')).toBe("'@SUM(1)");
    expect(csvCell('\t=1')).toBe("'\t=1");
    expect(csvCell('\r=1')).toBe("\"'\r=1\"");
    // Formule ET séparateur : apostrophe puis guillemets (Excel ne voit pas « = » en tête).
    expect(csvCell('=1;2')).toBe("\"'=1;2\"");
    expect(csvCell('=HYPERLINK("http://x";"y")')).toBe("\"'=HYPERLINK(\"\"http://x\"\";\"\"y\"\")\"");
    // Pas de faux positif au milieu du texte.
    expect(csvCell('Côté = gauche')).toBe('Côté = gauche');
  });
  it('guillemets, point-virgule, retours à la ligne, espaces aux bords → guillemets ; guillemets doublés', () => {
    expect(csvCell('Noyer "huilé"')).toBe('"Noyer ""huilé"""');
    expect(csvCell('a;b')).toBe('"a;b"');
    expect(csvCell('a\nb')).toBe('"a\nb"');
    expect(csvCell('a\r\nb')).toBe('"a\r\nb"');
    expect(csvCell(' a')).toBe('" a"');
    expect(csvCell('a ')).toBe('"a "');
    expect(csvCell('')).toBe('');
    expect(csvCell('a,b')).toBe('a,b');
  });
  it('injection dans le nom de planche, le matériau et les chants du document', () => {
    const nm = (id: string | null) => (id === 'm' ? '@cmd' : id === 'e' ? '+e' : undefined);
    const csv = cutListToCsv(buildCutList([B({ name: '=1+1', materialId: 'm', edgeMaterialId: 'e' })], nm));
    const lines = csv.slice(1).split('\r\n');
    expect(lines[1]).toBe("'=1+1;600;300;18;'@cmd;'+e;Long;1");
    expect(lines[4]).toBe("'@cmd;0,180;1");
    // Aucune cellule du document ne commence par = + - @ (hors cellules numériques).
    for (const l of lines) for (const c of l.split(';')) expect(/^[=+@]/.test(c), c).toBe(false);
  });
  it('virgule décimale partout, jamais de point ; nombres sans zéros inutiles', () => {
    expect(formatNumberFr(18)).toBe('18');
    expect(formatNumberFr(555.5)).toBe('555,5');
    expect(formatNumberFr(0.04)).toBe('0');
    expect(formatNumberFr(-0.01)).toBe('0');
    const csv = cutListToCsv(buildCutList([B({ size: [600.25, 18.5, 300.04] })]));
    expect(csv.slice(1).split('\r\n')[1]).toBe('Planche;600,3;300;18,5;Bois par défaut;Identique aux faces;Long;1');
  });
  it('document exact : BOM unique, CRLF, ligne vide, totaux, CRLF final ; retour à la ligne d\'un nom gardé entre guillemets', () => {
    const csv = cutListToCsv(buildCutList([
      B({ name: 'Côté gauche', size: [18, 720, 555], materialId: 'oak', edgeMaterialId: 'walnut' }),
      B({ name: 'Côté droit', size: [18, 720, 555], materialId: 'oak', edgeMaterialId: 'walnut' }),
      B({ name: 'Dessus\nlong', size: [600, 18, 555], materialId: 'oak', grain: 90 }),
      B({ name: 'Fond', size: [600, 3, 700] }),
    ], namer));
    expect(csv).toBe([
      '﻿Nom;Longueur (mm);Largeur (mm);Épaisseur (mm);Matériau;Chants;Sens du fil;Quantité',
      'Fond;700;600;3;Bois par défaut;Identique aux faces;Long;1',
      'Côté gauche, Côté droit;720;555;18;Chêne;Noyer;Long;2',
      '"Dessus\nlong";555;600;18;Chêne;Identique aux faces;Travers (90°);1',
      '',
      'Matériau;Surface (m²);Pièces',
      'Bois par défaut;0,420;1',
      'Chêne;1,132;3',
      '',
    ].join('\r\n'));
    expect(csv.match(/﻿/g)).toHaveLength(1);
    // Hors cellules entre guillemets, aucune fin de ligne LF seule.
    expect(csv.replace(/"[^"]*"/g, '').replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
  });
  it('liste vide : en-tête, ligne vide, en-tête des totaux', () => {
    expect(cutListToCsv(buildCutList([]))).toBe('﻿Nom;Longueur (mm);Largeur (mm);Épaisseur (mm);Matériau;Chants;Sens du fil;Quantité\r\n\r\nMatériau;Surface (m²);Pièces\r\n');
  });
});
