import { describe, expect, it } from 'vitest';
import { boardAabb, computeSnap, edgeSnapAxis, snapToGrid, type AABB } from './snap';

const box = (min: [number, number, number], max: [number, number, number]): AABB => ({ min, max });
const opts = { grid: false, gridStep: 10, edges: true, threshold: 8 };

describe('snapToGrid', () => {
  it('arrondit au pas le plus proche', () => {
    expect(snapToGrid(14, 10)).toBe(10);
    expect(snapToGrid(15, 10)).toBe(20);
    expect(snapToGrid(-4, 10)).toBe(0);
    expect(snapToGrid(7.3, 0)).toBe(7.3);
  });
});

describe('boardAabb', () => {
  it('sans rotation', () => {
    const b = boardAabb({ size: [600, 18, 300], position: [0, 9, 0], rotation: [0, 0, 0] });
    expect(b.min).toEqual([-300, 0, -150]);
    expect(b.max).toEqual([300, 18, 150]);
  });
  it('rotation de 90° autour de Z échange X et Y', () => {
    const b = boardAabb({ size: [600, 18, 300], position: [0, 0, 0], rotation: [0, 0, 90] });
    expect(b.max[0]).toBeCloseTo(9);
    expect(b.max[1]).toBeCloseTo(300);
    expect(b.max[2]).toBeCloseTo(150);
  });
});

describe('bord à bord', () => {
  const fixed = box([0, 0, 0], [18, 700, 500]);
  it('aimante la face gauche sur la face droite voisine dans le seuil', () => {
    const moving = box([23, 0, 0], [623, 18, 500]);
    expect(edgeSnapAxis(moving, [fixed], 0, 8)).toBe(-5);
  });
  it("n'aimante pas au-delà du seuil", () => {
    const moving = box([30, 0, 0], [630, 18, 500]);
    expect(edgeSnapAxis(moving, [fixed], 0, 8)).toBeNull();
  });
  it('ignore une planche éloignée sur un autre axe', () => {
    const moving = box([20, 0, 2000], [620, 18, 2500]);
    expect(edgeSnapAxis(moving, [fixed], 0, 8)).toBeNull();
  });
  it('choisit le décalage le plus petit', () => {
    const other = box([25, 0, 0], [43, 700, 500]);
    const moving = box([21, 0, 0], [621, 18, 500]);
    expect(edgeSnapAxis(moving, [fixed, other], 0, 8)).toBe(-3);
  });
  it('le bord à bord est prioritaire sur la grille, et les axes non déplacés restent intacts', () => {
    const moving = box([22, 3, 0], [622, 21, 500]);
    const r = computeSnap(moving, [fixed], { ...opts, grid: true }, [true, true, false]);
    expect(r.delta[0]).toBe(-4);
    expect(r.kind[0]).toBe('edge');
    expect(r.delta[1]).toBe(-3); // dessous aligné sur Y=0 du montant
    expect(r.delta[2]).toBe(0);
  });
  it('grille seule : aligne le coin minimum', () => {
    const r = computeSnap(box([13, 0, 0], [31, 10, 10]), [], { ...opts, edges: false, grid: true });
    expect(r.delta).toEqual([-3, 0, 0]);
  });
});

// ---------------------------------------------------------------------------
// Cas limites ajoutés par l'agent testeur
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { DEFAULT_SNAP, rotationMatrix, translateAabb, unionAabb } from './snap';

describe('snapToGrid — cas limites', () => {
  it('valeur déjà sur la grille : inchangée', () => {
    expect(snapToGrid(30, 10)).toBe(30);
    expect(snapToGrid(0, 10)).toBe(0);
  });
  it('ne renvoie jamais -0', () => {
    expect(Object.is(snapToGrid(-0.4, 10), 0)).toBe(true);
    expect(Object.is(snapToGrid(-0, 10), 0)).toBe(true);
  });
  it('valeurs négatives : arrondi au pas le plus proche', () => {
    expect(snapToGrid(-14, 10)).toBe(-10);
    expect(snapToGrid(-16, 10)).toBe(-20);
  });
  it('pas nul, négatif ou NaN : valeur inchangée', () => {
    expect(snapToGrid(7.3, -10)).toBe(7.3);
    expect(snapToGrid(7.3, Number.NaN)).toBe(7.3);
  });
  it('pas décimal', () => {
    expect(snapToGrid(1.26, 0.5)).toBeCloseTo(1.5);
    expect(snapToGrid(1.24, 0.5)).toBeCloseTo(1);
  });
});

describe('rotationMatrix — conforme à three.js (Euler XYZ)', () => {
  const cases: [number, number, number][] = [
    [0, 0, 0], [90, 0, 0], [0, 90, 0], [0, 0, 90], [30, 45, 60], [-120, 15, 200], [180, -90, 33],
  ];
  for (const rot of cases) {
    it(`rotation ${rot.join('/')}°`, () => {
      const m = rotationMatrix(rot);
      const e = new THREE.Euler(...rot.map((d) => THREE.MathUtils.degToRad(d)) as [number, number, number], 'XYZ');
      const te = new THREE.Matrix4().makeRotationFromEuler(e).elements; // colonne-major
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) expect(m[r * 3 + c]).toBeCloseTo(te[c * 4 + r], 10);
    });
  }
});

describe('boardAabb — cas limites', () => {
  it('rotation de 360° équivaut à aucune rotation', () => {
    const b = boardAabb({ size: [600, 18, 300], position: [10, 20, 30], rotation: [360, 0, 0] });
    expect(b.min[0]).toBeCloseTo(-290);
    expect(b.max[1]).toBeCloseTo(29);
    expect(b.max[2]).toBeCloseTo(180);
  });
  it('rotation de 90° autour de Y échange X et Z', () => {
    const b = boardAabb({ size: [600, 18, 300], position: [0, 0, 0], rotation: [0, 90, 0] });
    expect(b.max[0]).toBeCloseTo(150);
    expect(b.max[2]).toBeCloseTo(300);
  });
  it('rotation de 45° autour de Y : boîte élargie', () => {
    const b = boardAabb({ size: [100, 10, 100], position: [0, 0, 0], rotation: [0, 45, 0] });
    expect(b.max[0]).toBeCloseTo(70.7107, 3);
    expect(b.max[1]).toBeCloseTo(5);
  });
  it('rotation négative symétrique', () => {
    const a = boardAabb({ size: [600, 18, 300], position: [0, 0, 0], rotation: [0, 0, 30] });
    const b = boardAabb({ size: [600, 18, 300], position: [0, 0, 0], rotation: [0, 0, -30] });
    for (let i = 0; i < 3; i++) expect(a.max[i]).toBeCloseTo(b.max[i]);
  });
  it('taille nulle : boîte réduite à un point', () => {
    const b = boardAabb({ size: [0, 0, 0], position: [5, 6, 7], rotation: [0, 0, 0] });
    expect(b.min).toEqual([5, 6, 7]);
    expect(b.max).toEqual([5, 6, 7]);
  });
  it('min ≤ max sur tous les axes, quelle que soit la rotation', () => {
    for (const rot of [[13, 77, -140], [90, 90, 90], [-45, 0, 180]] as [number, number, number][]) {
      const b = boardAabb({ size: [600, 18, 300], position: [0, 0, 0], rotation: rot });
      for (let i = 0; i < 3; i++) expect(b.min[i]).toBeLessThanOrEqual(b.max[i]);
    }
  });
});

describe('unionAabb / translateAabb', () => {
  it('union vide → null', () => {
    expect(unionAabb([])).toBeNull();
  });
  it('union d\'une seule boîte = la boîte', () => {
    expect(unionAabb([box([1, 2, 3], [4, 5, 6])])).toEqual(box([1, 2, 3], [4, 5, 6]));
  });
  it('union de boîtes disjointes', () => {
    expect(unionAabb([box([0, 0, 0], [1, 1, 1]), box([-5, 2, 3], [-4, 8, 4])])).toEqual(box([-5, 0, 0], [1, 8, 4]));
  });
  it('translation', () => {
    expect(translateAabb(box([0, 0, 0], [1, 1, 1]), [10, -2, 0.5])).toEqual(box([10, -2, 0.5], [11, -1, 1.5]));
  });
});

describe('edgeSnapAxis — seuil et voisinage', () => {
  const fixed = box([0, 0, 0], [18, 700, 500]);
  it('écart exactement égal au seuil : aimanté (seuil inclusif)', () => {
    expect(edgeSnapAxis(box([26, 0, 0], [626, 18, 500]), [fixed], 0, 8)).toBe(-8);
  });
  it('écart juste au-dessus du seuil : non aimanté', () => {
    expect(edgeSnapAxis(box([26.001, 0, 0], [626.001, 18, 500]), [fixed], 0, 8)).toBeNull();
  });
  it('déjà collé : décalage nul (pas null)', () => {
    expect(edgeSnapAxis(box([18, 0, 0], [618, 18, 500]), [fixed], 0, 8)).toBe(0);
  });
  it('aimante aussi par la droite (face max sur face min)', () => {
    expect(edgeSnapAxis(box([-605, 0, 0], [-5, 18, 500]), [fixed], 0, 8)).toBe(5);
  });
  it('alignement de faces de même côté (min sur min)', () => {
    // planche posée dessus, décalée de 3 mm : alignement du flanc gauche
    expect(edgeSnapAxis(box([3, 700, 0], [21, 718, 500]), [fixed], 0, 8)).toBe(-3);
  });
  it('voisin juste dans la marge sur un autre axe : candidat', () => {
    // en Z, la planche commence 8 mm après la fin du montant (marge = seuil)
    expect(edgeSnapAxis(box([20, 0, 508], [620, 18, 900]), [fixed], 0, 8)).toBe(-2);
  });
  it('voisin juste hors de la marge sur un autre axe : ignoré', () => {
    expect(edgeSnapAxis(box([20, 0, 508.5], [620, 18, 900]), [fixed], 0, 8)).toBeNull();
  });
  it('aucune autre planche : null', () => {
    expect(edgeSnapAxis(box([0, 0, 0], [1, 1, 1]), [], 0, 8)).toBeNull();
  });
  it('seuil nul : seules les faces déjà collées comptent', () => {
    expect(edgeSnapAxis(box([18, 0, 0], [618, 18, 500]), [fixed], 0, 0)).toBe(0);
    expect(edgeSnapAxis(box([18.5, 0, 0], [618.5, 18, 500]), [fixed], 0, 0)).toBeNull();
  });
  it('à égalité de distance, le premier candidat trouvé est conservé', () => {
    const left = box([-100, 0, 0], [0, 700, 500]);
    const right = box([30, 0, 0], [130, 700, 500]);
    // moving de 5 à 25 : 5 mm de la face max de left, 5 mm de la face min de right
    expect(Math.abs(edgeSnapAxis(box([5, 0, 0], [25, 18, 500]), [left, right], 0, 8)!)).toBe(5);
  });
});

describe('computeSnap — options', () => {
  const fixed = box([0, 0, 0], [18, 700, 500]);
  it('options par défaut : grille 10 mm, bord à bord, seuil 8 mm', () => {
    expect(DEFAULT_SNAP).toEqual({ grid: true, gridStep: 10, edges: true, threshold: 8 });
  });
  it('tout désactivé : aucun décalage, aucun type', () => {
    const r = computeSnap(box([13, 4, 7], [31, 22, 25]), [fixed], { grid: false, gridStep: 10, edges: false, threshold: 8 });
    expect(r.delta).toEqual([0, 0, 0]);
    expect(r.kind).toEqual([null, null, null]);
  });
  it('bord à bord désactivé : seule la grille agit', () => {
    const r = computeSnap(box([23, 0, 0], [623, 18, 500]), [fixed], { grid: true, gridStep: 10, edges: false, threshold: 8 });
    expect(r.delta[0]).toBe(-3);
    expect(r.kind[0]).toBe('grid');
  });
  it('seuil nul : le bord à bord est ignoré même si activé (grille utilisée)', () => {
    const r = computeSnap(box([18, 0, 0], [618, 18, 500]), [fixed], { grid: true, gridStep: 10, edges: true, threshold: 0 });
    expect(r.kind[0]).toBe('grid');
    expect(r.delta[0]).toBe(2);
  });
  it('pas de grille nul : pas de magnétisme de grille', () => {
    const r = computeSnap(box([13, 0, 0], [31, 10, 10]), [], { grid: true, gridStep: 0, edges: false, threshold: 8 });
    expect(r.delta).toEqual([0, 0, 0]);
    expect(r.kind).toEqual([null, null, null]);
  });
  it('aucun axe autorisé : aucun décalage', () => {
    const r = computeSnap(box([13, 3, 7], [31, 21, 25]), [fixed], { ...DEFAULT_SNAP }, [false, false, false]);
    expect(r.delta).toEqual([0, 0, 0]);
  });
  it('déjà sur la grille : décalage nul mais type « grid »', () => {
    const r = computeSnap(box([20, 0, 0], [38, 10, 10]), [], { grid: true, gridStep: 10, edges: false, threshold: 8 });
    expect(r.delta).toEqual([0, 0, 0]);
    expect(r.kind).toEqual(['grid', 'grid', 'grid']);
  });
  it('coordonnées négatives : grille sur le coin minimum', () => {
    const r = computeSnap(box([-23, 0, 0], [-5, 10, 10]), [], { grid: true, gridStep: 10, edges: false, threshold: 8 });
    expect(r.delta[0]).toBe(3);
  });
  it('la boîte décalée par le résultat est bien collée', () => {
    const moving = box([24, 0, 0], [624, 18, 500]);
    const r = computeSnap(moving, [fixed], { ...DEFAULT_SNAP }, [true, false, false]);
    expect(translateAabb(moving, r.delta).min[0]).toBe(18);
  });
});
