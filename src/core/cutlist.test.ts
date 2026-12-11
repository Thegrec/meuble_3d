import { describe, expect, it } from 'vitest';
import { createBoard } from './model';
import { buildCutList, csvCell, cutDimensions, cutListToCsv, formatAreaFr, formatNumberFr, SAME_AS_FACES_LABEL } from './cutlist';

const names: Record<string, string> = { oak: 'Chêne', walnut: 'Noyer; "huilé"' };
const namer = (id: string | null) => (id ? names[id] : undefined);

describe('dimensions de découpe', () => {
  it('longueur = le long du fil, épaisseur = plus petite', () => {
    expect(cutDimensions({ size: [18, 720, 560], grain: 0 })).toEqual({ length: 720, width: 560, thickness: 18 });
    expect(cutDimensions({ size: [18, 720, 560], grain: 90 })).toEqual({ length: 560, width: 720, thickness: 18 });
    expect(cutDimensions({ size: [800, 18, 300], grain: 0 })).toEqual({ length: 800, width: 300, thickness: 18 });
    expect(cutDimensions({ size: [800.04, 18, 299.96], grain: 0 })).toEqual({ length: 800, width: 300, thickness: 18 });
  });
});

describe('regroupement et tri', () => {
  it('planches identiques regroupées, pivotées comprises, noms concaténés', () => {
    const list = buildCutList([
      createBoard({ name: 'Côté gauche', size: [18, 720, 560], materialId: 'oak' }),
      createBoard({ name: 'Côté droit', size: [18, 720, 560], rotation: [0, 180, 0], position: [500, 0, 0], materialId: 'oak' }),
      // Même pièce orientée autrement dans l'espace (dimensions permutées) : même découpe.
      createBoard({ name: 'Tablette', size: [720, 560.04, 18], rotation: [90, 0, 0], materialId: 'oak' }),
    ], namer);
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0]).toMatchObject({ names: ['Côté gauche', 'Côté droit', 'Tablette'], length: 720, width: 560, thickness: 18, quantity: 3, material: 'Chêne', edges: SAME_AS_FACES_LABEL, grain: 'Long' });
  });
  it('fil 90, chants et matériau différents → lignes distinctes', () => {
    const list = buildCutList([
      createBoard({ name: 'A', size: [600, 18, 300], materialId: 'oak' }),
      createBoard({ name: 'B', size: [600, 18, 300], materialId: 'oak', grain: 90 }),
      createBoard({ name: 'C', size: [600, 18, 300], materialId: 'oak', edgeMaterialId: 'walnut' }),
      createBoard({ name: 'D', size: [600, 18, 300], materialId: 'oak', edgeMaterialId: 'oak' }),
      createBoard({ name: 'E', size: [600, 18, 300], materialId: null }),
    ], namer);
    expect(list.rows.map((r) => r.names.join('+'))).toEqual(['E', 'A+D', 'C', 'B']);
    const b = list.rows.find((r) => r.names[0] === 'B')!;
    expect([b.length, b.width, b.grain]).toEqual([300, 600, 'Travers (90°)']);
    expect(list.rows.find((r) => r.names[0] === 'C')!.edges).toBe('Noyer; "huilé"');
    expect(list.rows[0].material).toBe('Bois par défaut');
  });
  it('matériau inconnu → bois par défaut', () => {
    const list = buildCutList([createBoard({ materialId: 'ghost' })], namer);
    expect(list.rows[0].material).toBe('Bois par défaut');
  });
  it('tri par matériau puis taille décroissante ; totaux par matériau', () => {
    const list = buildCutList([
      createBoard({ name: 'petit', size: [300, 18, 200], materialId: 'oak' }),
      createBoard({ name: 'n', size: [400, 18, 400], materialId: 'walnut' }),
      createBoard({ name: 'grand', size: [1000, 18, 500], materialId: 'oak' }),
      createBoard({ name: 'fond', size: [1000, 3, 500], materialId: 'oak' }),
      createBoard({ name: 'grand2', size: [1000, 18, 500], materialId: 'oak' }),
    ], namer);
    expect(list.rows.map((r) => r.names.join('+'))).toEqual(['grand+grand2', 'petit', 'fond', 'n']);
    expect(list.totals).toEqual([
      { material: 'Chêne', areaM2: expect.closeTo(1 + 0.06 + 0.5, 9), pieces: 4 },
      { material: 'Noyer; "huilé"', areaM2: expect.closeTo(0.16, 9), pieces: 1 },
    ]);
  });
});

describe('CSV', () => {
  it('format des nombres et échappement', () => {
    expect(formatNumberFr(18)).toBe('18');
    expect(formatNumberFr(18.25)).toBe('18,3');
    expect(formatNumberFr(-0.01)).toBe('0');
    expect(formatAreaFr(1.5)).toBe('1,500');
    expect(csvCell('simple')).toBe('simple');
    expect(csvCell('a;b')).toBe('"a;b"');
    expect(csvCell('dit "x"')).toBe('"dit ""x"""');
    expect(csvCell('l1\nl2')).toBe('"l1\nl2"');
    expect(csvCell('=SOMME(A1)')).toBe("'=SOMME(A1)");
    expect(csvCell('-2;y')).toBe('"\'-2;y"');
    expect(csvCell('-x;y')).toBe('"-x;y"'); // « - » suivi d'une lettre : pas de formule (règle M9)
  });
  it('document complet : BOM, en-tête, CRLF, section totaux après une ligne vide', () => {
    const csv = cutListToCsv(buildCutList([
      createBoard({ name: 'Côté; "G"\nbis', size: [18, 720, 560.25], materialId: 'walnut' }),
      createBoard({ name: 'Dessus', size: [764, 18, 560], materialId: 'oak', edgeMaterialId: 'walnut' }),
    ], namer));
    expect(csv.startsWith('\uFEFFNom;Longueur (mm);Largeur (mm);Épaisseur (mm);Matériau;Chants;Sens du fil;Quantité\r\n')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[1]).toBe(`Dessus;764;560;18;Chêne;"Noyer; ""huilé""";Long;1`);
    expect(lines[2]).toBe(`"Côté; ""G""\nbis";720;560,3;18;"Noyer; ""huilé""";${SAME_AS_FACES_LABEL};Long;1`);
    expect(lines[3]).toBe('');
    expect(lines[4]).toBe('Matériau;Surface (m²);Pièces');
    expect(lines[5]).toBe('Chêne;0,428;1');
    expect(lines[6]).toBe('"Noyer; ""huilé""";0,403;1');
    expect(csv.endsWith('\r\n')).toBe(true);
  });
  it('liste vide : en-têtes seuls', () => {
    expect(cutListToCsv(buildCutList([]))).toBe('\uFEFFNom;Longueur (mm);Largeur (mm);Épaisseur (mm);Matériau;Chants;Sens du fil;Quantité\r\n\r\nMatériau;Surface (m²);Pièces\r\n');
  });
});
