import { describe, expect, it } from 'vitest';
import {
  describeHole, holeBox, holeContour, holeFaceName, holesOverlap, insideConvex, isThrough, normalizeHoles, type BoardHole,
} from './holes';
import { acceptedHoles, buildProfiledGeometryData, holeFits } from './profile';
import { cloneBoard, createBoard, type Vec3 } from './model';
import { MATERIAL_EDGE, MATERIAL_MAIN, type BoxGeometryData } from './uv';
import { normalizeBoard } from './projectFile';

const SIZE: Vec3 = [600, 18, 300];
const hole = (o: Partial<BoardHole> = {}): BoardHole => ({
  shape: 'round', axis: 1, side: 1, center: [300, 150], size: [35, 35], depth: null, ...o,
});

function volume(d: BoxGeometryData, o: Vec3 = [0, 0, 0]): number {
  let v = 0;
  const p = (i: number): Vec3 => [d.positions[i * 3] - o[0], d.positions[i * 3 + 1] - o[1], d.positions[i * 3 + 2] - o[2]];
  for (let t = 0; t < d.indices.length; t += 3) {
    const [a, b, c] = [p(d.indices[t]), p(d.indices[t + 1]), p(d.indices[t + 2])];
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}

/** Fermé et bien orienté : volume positif et indépendant de l'origine. */
function closedVolume(d: BoxGeometryData): number {
  const v = volume(d);
  expect(v).toBeGreaterThan(0);
  expect(volume(d, [123, -45, 67])).toBeCloseTo(v, 2);
  return v;
}

/** Aire d'un polygone régulier à n côtés inscrit dans un cercle de rayon r. */
const polyArea = (r: number, n = 48) => (n / 2) * r * r * Math.sin((2 * Math.PI) / n);
const BOX = SIZE[0] * SIZE[1] * SIZE[2];

describe('normalizeHoles', () => {
  it('garde les trous valides, rond = Ø identique, profondeur ≥ épaisseur → traversant', () => {
    const list = normalizeHoles([
      hole({ size: [35, 99] }),
      hole({ shape: 'square', size: [40, 20], depth: 50 }),
      hole({ depth: 10, side: -1 }),
      { ...hole(), shape: 'oval' },
      { ...hole(), axis: 3 },
      { ...hole(), size: [0, 0] },
      { ...hole(), depth: -2 },
      { ...hole(), center: [Number.NaN, 0] },
      null,
    ], SIZE);
    expect(list).toEqual([
      hole({ size: [35, 35] }),
      hole({ shape: 'square', size: [40, 20], depth: null }),
      hole({ depth: 10, side: -1 }),
    ]);
    expect(normalizeHoles('x')).toEqual([]);
  });

  it('descriptions', () => {
    expect(describeHole(hole())).toBe('rond Ø35, traversant');
    expect(describeHole(hole({ shape: 'square', size: [40, 40], depth: 12.5 }))).toBe('carré 40 × 40, prof. 12,5 mm');
    expect(holeFaceName(hole({ side: -1 }))).toBe('face −Y');
    expect(isThrough(hole({ depth: 18 }), SIZE)).toBe(true);
  });
});

describe('placement des trous', () => {
  it('contour centré sur la planche (coordonnées depuis le bord minimum)', () => {
    const c = holeContour(hole({ shape: 'square', center: [100, 50], size: [20, 10] }), SIZE);
    expect(c).toEqual([[-210, -105], [-190, -105], [-190, -95], [-210, -95]]);
    expect(insideConvex([0, 0], [[-1, -1], [1, -1], [1, 1], [-1, 1]])).toBe(true);
    expect(insideConvex([0.9, 0], [[-1, -1], [1, -1], [1, 1], [-1, 1]], 0.5)).toBe(false);
  });

  it('un trou qui dépasse de la face ne tient pas', () => {
    expect(holeFits(SIZE, [], hole())).toBe(true);
    expect(holeFits(SIZE, [], hole({ center: [10, 150] }))).toBe(false);
    expect(holeFits(SIZE, [], hole({ center: [300, 290] }))).toBe(false);
  });

  it('un profil d\'arête réduit la zone perçable', () => {
    const near = hole({ center: [300, 30], size: [20, 20] }); // bord à 20 mm du chant −Z
    expect(holeFits(SIZE, [], near)).toBe(true);
    // Chanfrein de 18 mm sur l'arête du dessus côté −Z (arête 1 : le long de X, Y+, Z−).
    expect(holeFits(SIZE, [{ edge: 1, type: 'chamfer', size: 18 }], near)).toBe(true);
    expect(holeFits(SIZE, [{ edge: 1, type: 'chamfer', size: 18 }], hole({ center: [300, 25], size: [20, 20] }))).toBe(false);
  });

  it('chevauchements : même face, et trous d\'axes différents qui se croisent', () => {
    const a = hole();
    expect(holesOverlap(a, hole({ center: [320, 150] }), SIZE)).toBe(true);
    expect(holesOverlap(a, hole({ center: [400, 150] }), SIZE)).toBe(false);
    // Borgnes sur des faces opposées, sans se rejoindre : pas de chevauchement.
    expect(holesOverlap(hole({ depth: 5 }), hole({ depth: 5, side: -1 }), SIZE)).toBe(false);
    expect(holesOverlap(hole({ depth: 10 }), hole({ depth: 10, side: -1 }), SIZE)).toBe(true);
    // Trou dans le chant (axe X) qui traverse la zone du trou de face.
    const chant = hole({ axis: 0, center: [9, 150], size: [8, 8], depth: 400 });
    expect(holeBox(chant, SIZE).min[0]).toBeCloseTo(-100);
    expect(holesOverlap(a, chant, SIZE)).toBe(true);
    expect(acceptedHoles(SIZE, [], [a, hole({ center: [310, 150] }), hole({ center: [100, 100] })])).toHaveLength(2);
  });
});

describe('géométrie percée', () => {
  it('trou rond traversant : volume du pavé moins le cylindre (polygone à 48 côtés)', () => {
    const d = buildProfiledGeometryData(SIZE, [], {}, undefined, [hole()]);
    expect(closedVolume(d)).toBeCloseTo(BOX - polyArea(17.5) * 18, 1);
  });

  it('trou carré borgne : volume retiré = côté² × profondeur', () => {
    const d = buildProfiledGeometryData(SIZE, [], {}, undefined, [hole({ shape: 'square', size: [40, 30], depth: 10, side: -1 })]);
    expect(closedVolume(d)).toBeCloseTo(BOX - 40 * 30 * 10, 2);
  });

  it('plusieurs trous, dans les faces et dans un chant, avec des profils', () => {
    const holes = [
      hole(),
      hole({ center: [100, 80], shape: 'square', size: [50, 50], depth: 8 }),
      hole({ axis: 0, side: 1, center: [9, 150], size: [8, 8], depth: 30 }), // tourillon dans le chant +X
    ];
    const d = buildProfiledGeometryData(SIZE, [{ edge: 3, type: 'round', size: 6 }], {}, undefined, holes);
    const removed = polyArea(17.5) * 18 + 50 * 50 * 8 + polyArea(4) * 30;
    const n = 12;
    const roundLoss = (36 - (n / 2) * 36 * Math.sin(Math.PI / 2 / n)) * 600;
    expect(closedVolume(d)).toBeCloseTo(BOX - removed - roundLoss, 0);
  });

  it('un trou qui ne tient pas est ignoré (pavé intact)', () => {
    const d = buildProfiledGeometryData(SIZE, [], {}, undefined, [hole({ center: [5, 5] })]);
    expect(closedVolume(d)).toBeCloseTo(BOX, 2);
    expect(d.indices.length).toBe(36);
  });

  it('parois et fond dans le groupe des chants ; UV finies', () => {
    const d = buildProfiledGeometryData(SIZE, [], {}, undefined, [hole({ depth: 5 })]);
    expect(d.groups.map((g) => g.materialIndex)).toEqual([MATERIAL_MAIN, MATERIAL_EDGE]);
    expect(d.uvs.every(Number.isFinite)).toBe(true);
    expect(d.normals.every(Number.isFinite)).toBe(true);
  });
});

describe('trous dans le modèle et les fichiers', () => {
  it('cloneBoard copie les trous', () => {
    const b = createBoard({ id: 'a' });
    b.holes = [hole()];
    const c = cloneBoard(b);
    c.holes![0].center[0] = 1;
    expect(b.holes[0].center[0]).toBe(300);
  });

  it('normalizeBoard lit les trous (pas sur un cylindre)', () => {
    const read = (raw: unknown) => normalizeBoard(raw, new Set(), [])!;
    expect(read({ id: 'a', size: SIZE, holes: [hole({ depth: 40 }), { shape: 'x' }] }).holes).toEqual([hole()]);
    expect(read({ id: 'b', shape: 'cylinder', holes: [hole()] }).holes).toBeUndefined();
  });
});
