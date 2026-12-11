import { describe, expect, it } from 'vitest';
import { boardAabb, unionAabb, type AABB } from './snap';
import { caisson, etagere, tiroir, DEFAULT_CAISSON, DEFAULT_ETAGERE, DEFAULT_TIROIR, TemplateError } from './templates';
import type { Board } from './model';

const EPS = 1e-6;
function intersects(a: AABB, b: AABB): boolean {
  for (let i = 0; i < 3; i++) if (a.max[i] <= b.min[i] + EPS || b.max[i] <= a.min[i] + EPS) return false;
  return true;
}
function expectNoOverlap(boards: Board[]): void {
  const boxes = boards.map(boardAabb);
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++)
      expect(intersects(boxes[i], boxes[j]), `${boards[i].name} / ${boards[j].name}`).toBe(false);
}
function expectBounds(boards: Board[], L: number, H: number, P: number): void {
  const u = unionAabb(boards.map(boardAabb))!;
  expect(u.max[0] - u.min[0]).toBeCloseTo(L);
  expect(u.max[1] - u.min[1]).toBeCloseTo(H);
  expect(u.max[2] - u.min[2]).toBeCloseTo(P);
  expect(u.min[1]).toBeCloseTo(0);
}
function volume(boards: Board[]): number {
  return boards.reduce((s, b) => s + b.size[0] * b.size[1] * b.size[2], 0);
}

describe('caisson', () => {
  it('avec fond : 5 planches, encombrement exact, sans chevauchement', () => {
    const b = caisson(DEFAULT_CAISSON);
    expect(b).toHaveLength(5);
    expectNoOverlap(b);
    expectBounds(b, 600, 720, 560);
    const fond = b.find((x) => x.name.includes('Fond'))!;
    expect(Math.min(...fond.size)).toBe(5);
  });
  it('sans fond : 4 planches', () => {
    const b = caisson({ ...DEFAULT_CAISSON, fond: false });
    expect(b).toHaveLength(4);
    expectNoOverlap(b);
    expectBounds(b, 600, 720, 560);
  });
  it('refuse un fond hors 3–8 mm', () => {
    expect(() => caisson({ ...DEFAULT_CAISSON, epaisseurFond: 12 })).toThrow(TemplateError);
  });
  it('identifiants uniques', () => {
    const b = caisson(DEFAULT_CAISSON);
    expect(new Set(b.map((x) => x.id)).size).toBe(b.length);
  });
});

describe('étagère', () => {
  it('tablettes régulièrement espacées', () => {
    const b = etagere(DEFAULT_ETAGERE);
    expect(b).toHaveLength(4 + 4);
    expectNoOverlap(b);
    expectBounds(b, 800, 1800, 300);
    const ys = b.filter((x) => x.size[1] === 18).map((x) => x.position[1]).sort((a, c) => a - c);
    const gaps = ys.slice(1).map((y, i) => y - ys[i]);
    for (const g of gaps) expect(g).toBeCloseTo(gaps[0]);
  });
  it('refuse trop de tablettes', () => {
    expect(() => etagere({ ...DEFAULT_ETAGERE, hauteur: 100, tablettes: 10 })).toThrow(TemplateError);
  });
});

describe('tiroir', () => {
  it('5 planches, sans chevauchement, encombrement exact, volume cohérent', () => {
    const b = tiroir(DEFAULT_TIROIR);
    expect(b).toHaveLength(5);
    expectNoOverlap(b);
    expectBounds(b, 500, 160, 450);
    // Volume plein de la boîte = somme des planches + vide intérieur
    const { largeur: L, hauteur: H, profondeur: P, epaisseurFacade: ea, epaisseurCotes: ec, epaisseurFond: ef } = DEFAULT_TIROIR;
    const vide = (L - 2 * ec) * (H - ef) * (P - ea - ec);
    expect(volume(b) + vide).toBeCloseTo(L * H * P);
  });
});

// ---------------------------------------------------------------------------
// Cas limites ajoutés par l'agent testeur
// ---------------------------------------------------------------------------
import { thickness } from './model';

const BAD_NUMBERS = [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

describe('caisson — validation', () => {
  for (const key of ['largeur', 'hauteur', 'profondeur', 'epaisseur'] as const) {
    for (const v of BAD_NUMBERS) {
      it(`refuse ${key} = ${v}`, () => {
        expect(() => caisson({ ...DEFAULT_CAISSON, [key]: v })).toThrow(TemplateError);
      });
    }
  }
  it('messages d\'erreur en français', () => {
    expect(() => caisson({ ...DEFAULT_CAISSON, largeur: 0 })).toThrow('La largeur doit être un nombre strictement positif.');
    expect(() => caisson({ ...DEFAULT_CAISSON, epaisseurFond: 2 })).toThrow("L'épaisseur du fond doit être comprise entre 3 et 8 mm.");
  });
  it('largeur exactement égale à deux épaisseurs : refusée', () => {
    expect(() => caisson({ ...DEFAULT_CAISSON, largeur: 36 })).toThrow('La largeur doit dépasser deux épaisseurs.');
  });
  it('hauteur exactement égale à deux épaisseurs : refusée', () => {
    expect(() => caisson({ ...DEFAULT_CAISSON, hauteur: 36 })).toThrow('La hauteur doit dépasser deux épaisseurs.');
  });
  // Largeur utile (L − 2e) ≤ épaisseur : refusée depuis la correction du bug testeur 7
  // (le dessus de 1 mm de large aurait une épaisseur détectée de 1 mm).
  it('largeur utile inférieure à l\'épaisseur (37 mm) : refusée', () => {
    expect(() => caisson({ ...DEFAULT_CAISSON, largeur: 37 })).toThrow(TemplateError);
  });
  it('largeur utile juste au-dessus de l\'épaisseur : acceptée', () => {
    const b = caisson({ ...DEFAULT_CAISSON, largeur: 55 });
    expect(b).toHaveLength(5);
    expectNoOverlap(b);
  });
  it('épaisseur du fond aux bornes 3 et 8 : acceptée', () => {
    expect(caisson({ ...DEFAULT_CAISSON, epaisseurFond: 3 })).toHaveLength(5);
    expect(caisson({ ...DEFAULT_CAISSON, epaisseurFond: 8 })).toHaveLength(5);
  });
  it('épaisseur du fond 2,99 / 8,01 / NaN : refusée', () => {
    for (const ef of [2.99, 8.01, Number.NaN]) {
      expect(() => caisson({ ...DEFAULT_CAISSON, epaisseurFond: ef })).toThrow(TemplateError);
    }
  });
  it('sans fond, une épaisseur de fond invalide est ignorée', () => {
    expect(caisson({ ...DEFAULT_CAISSON, fond: false, epaisseurFond: Number.NaN })).toHaveLength(4);
    expect(caisson({ ...DEFAULT_CAISSON, fond: false, epaisseurFond: 50 })).toHaveLength(4);
  });
  it('profondeur inférieure ou égale au fond : refusée', () => {
    expect(() => caisson({ ...DEFAULT_CAISSON, profondeur: 5 })).toThrow(TemplateError);
  });
  it('dimensions égales (cube) : encombrement exact, sans chevauchement', () => {
    const b = caisson({ ...DEFAULT_CAISSON, largeur: 500, hauteur: 500, profondeur: 500 });
    expectNoOverlap(b);
    expectBounds(b, 500, 500, 500);
  });
  it('dimensions décimales', () => {
    const b = caisson({ ...DEFAULT_CAISSON, largeur: 600.5, hauteur: 720.25, profondeur: 560.75, epaisseur: 18.5, epaisseurFond: 3.5 });
    expectNoOverlap(b);
    expectBounds(b, 600.5, 720.25, 560.75);
  });
  it('préfixe personnalisé dans les noms', () => {
    const b = caisson(DEFAULT_CAISSON, 'Bas');
    expect(b.every((x) => x.name.startsWith('Bas — '))).toBe(true);
  });
  it('centré en X et Z, posé sur le sol', () => {
    for (const fond of [true, false]) {
      const u = unionAabb(caisson({ ...DEFAULT_CAISSON, fond }).map(boardAabb))!;
      expect(u.min[0] + u.max[0]).toBeCloseTo(0);
      expect(u.min[2] + u.max[2]).toBeCloseTo(0);
      expect(u.min[1]).toBeCloseTo(0);
    }
  });
  it('épaisseur détectée de chaque panneau = épaisseur saisie', () => {
    const b = caisson(DEFAULT_CAISSON);
    for (const x of b.filter((x) => !x.name.includes('Fond'))) expect(thickness(x.size)).toBe(18);
  });
  it('planches sans rotation ni matériau', () => {
    for (const x of caisson(DEFAULT_CAISSON)) {
      expect(x.rotation).toEqual([0, 0, 0]);
      expect(x.materialId).toBeNull();
    }
  });
  it('identifiants uniques entre deux appels successifs', () => {
    const ids = [...caisson(DEFAULT_CAISSON), ...caisson(DEFAULT_CAISSON)].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('ne modifie pas l\'objet de paramètres', () => {
    const p = { ...DEFAULT_CAISSON };
    caisson(p);
    expect(p).toEqual(DEFAULT_CAISSON);
  });
  it('balayage de paramètres : jamais de chevauchement, encombrement exact', () => {
    for (const L of [100, 450, 1200]) for (const H of [80, 720, 2400]) for (const P of [60, 560]) for (const e of [12, 19]) for (const fond of [true, false]) {
      const b = caisson({ largeur: L, hauteur: H, profondeur: P, epaisseur: e, fond, epaisseurFond: 6 });
      expectNoOverlap(b);
      expectBounds(b, L, H, P);
    }
  });
  // Corrigé (bug testeur 7) : l'épaisseur doit rester inférieure à la profondeur de caisse.
  it('refuse une profondeur de caisse inférieure à l\'épaisseur des panneaux', () => {
    expect(() => caisson({ ...DEFAULT_CAISSON, profondeur: 20 })).toThrow(TemplateError);
    expect(() => caisson({ ...DEFAULT_CAISSON, profondeur: 20 })).toThrow(/profondeur utile/);
  });
  it('refuse une largeur utile inférieure à l\'épaisseur', () => {
    expect(() => caisson({ ...DEFAULT_CAISSON, largeur: 50 })).toThrow(/largeur utile/);
  });
});

describe('épaisseur cohérente (étagère, tiroir)', () => {
  it('étagère : épaisseur ≥ profondeur refusée', () => {
    expect(() => etagere({ ...DEFAULT_ETAGERE, profondeur: 18 })).toThrow(TemplateError);
  });
  it('tiroir : côtés plus épais que la profondeur utile refusés', () => {
    expect(() => tiroir({ ...DEFAULT_TIROIR, profondeur: 40, epaisseurCotes: 15 })).toThrow(TemplateError);
  });
});

describe('étagère — validation et cas limites', () => {
  for (const key of ['largeur', 'hauteur', 'profondeur', 'epaisseur'] as const) {
    for (const v of BAD_NUMBERS) {
      it(`refuse ${key} = ${v}`, () => {
        expect(() => etagere({ ...DEFAULT_ETAGERE, [key]: v })).toThrow(TemplateError);
      });
    }
  }
  it('zéro tablette : 4 planches', () => {
    const b = etagere({ ...DEFAULT_ETAGERE, tablettes: 0 });
    expect(b).toHaveLength(4);
    expectNoOverlap(b);
    expectBounds(b, 800, 1800, 300);
  });
  it('50 tablettes accepté si la hauteur suffit, 51 refusé', () => {
    expect(etagere({ ...DEFAULT_ETAGERE, hauteur: 5000, tablettes: 50 })).toHaveLength(54);
    expect(() => etagere({ ...DEFAULT_ETAGERE, hauteur: 5000, tablettes: 51 })).toThrow('Le nombre de tablettes doit être compris entre 0 et 50.');
  });
  it('nombre de tablettes négatif ou NaN : refusé', () => {
    expect(() => etagere({ ...DEFAULT_ETAGERE, tablettes: -1 })).toThrow(TemplateError);
    expect(() => etagere({ ...DEFAULT_ETAGERE, tablettes: Number.NaN })).toThrow(TemplateError);
  });
  it('nombre de tablettes décimal : arrondi', () => {
    expect(etagere({ ...DEFAULT_ETAGERE, tablettes: 2.4 })).toHaveLength(6);
    expect(etagere({ ...DEFAULT_ETAGERE, tablettes: 2.6 })).toHaveLength(7);
  });
  it('hauteur exactement remplie par les planches (espace nul) : refusée', () => {
    // 2 épaisseurs + 3 tablettes = 5 × 18 = 90
    expect(() => etagere({ ...DEFAULT_ETAGERE, hauteur: 90, tablettes: 3 })).toThrow('La hauteur est insuffisante pour ce nombre de tablettes.');
    expect(etagere({ ...DEFAULT_ETAGERE, hauteur: 91, tablettes: 3 })).toHaveLength(7);
  });
  it('largeur exactement égale à deux épaisseurs : refusée', () => {
    expect(() => etagere({ ...DEFAULT_ETAGERE, largeur: 36 })).toThrow(TemplateError);
  });
  it('tablettes numérotées de bas en haut, espaces égaux y compris au dessus et au dessous', () => {
    const b = etagere({ ...DEFAULT_ETAGERE, tablettes: 3 });
    const t = b.filter((x) => x.name.includes('Tablette'));
    expect(t.map((x) => x.name.split('— ')[1])).toEqual(['Tablette 1', 'Tablette 2', 'Tablette 3']);
    const horiz = b.filter((x) => x.size[1] === 18).map(boardAabb).sort((a, c) => a.min[1] - c.min[1]);
    const gaps = horiz.slice(1).map((bx, i) => bx.min[1] - horiz[i].max[1]);
    for (const g of gaps) expect(g).toBeCloseTo((1800 - 5 * 18) / 4);
  });
  it('balayage : jamais de chevauchement', () => {
    for (const n of [0, 1, 2, 7]) for (const H of [400, 2000]) for (const e of [15, 22]) {
      const b = etagere({ largeur: 600, hauteur: H, profondeur: 250, epaisseur: e, tablettes: n });
      expectNoOverlap(b);
      expectBounds(b, 600, H, 250);
    }
  });
});

describe('tiroir — validation et cas limites', () => {
  for (const key of ['largeur', 'hauteur', 'profondeur', 'epaisseurFacade', 'epaisseurCotes', 'epaisseurFond'] as const) {
    for (const v of BAD_NUMBERS) {
      it(`refuse ${key} = ${v}`, () => {
        expect(() => tiroir({ ...DEFAULT_TIROIR, [key]: v })).toThrow(TemplateError);
      });
    }
  }
  it('profondeur insuffisante (façade + 2 côtés) : refusée', () => {
    // D = 42 - 18 = 24 = 2 × 12
    expect(() => tiroir({ ...DEFAULT_TIROIR, profondeur: 42 })).toThrow('La profondeur est insuffisante.');
    expect(tiroir({ ...DEFAULT_TIROIR, profondeur: 43 })).toHaveLength(5);
  });
  it('façade plus épaisse que la profondeur : refusée', () => {
    expect(() => tiroir({ ...DEFAULT_TIROIR, epaisseurFacade: 500 })).toThrow(TemplateError);
  });
  it('largeur exactement égale à deux côtés : refusée', () => {
    expect(() => tiroir({ ...DEFAULT_TIROIR, largeur: 24 })).toThrow(TemplateError);
  });
  it('hauteur égale au fond : refusée', () => {
    expect(() => tiroir({ ...DEFAULT_TIROIR, hauteur: 5 })).toThrow("La hauteur doit dépasser l'épaisseur du fond.");
  });
  it('façade à l\'avant (+Z), arrière à l\'arrière (-Z)', () => {
    const b = tiroir(DEFAULT_TIROIR);
    const fa = boardAabb(b.find((x) => x.name.includes('Façade'))!);
    const ar = boardAabb(b.find((x) => x.name.includes('Arrière'))!);
    expect(fa.max[2]).toBeCloseTo(225);
    expect(ar.min[2]).toBeCloseTo(-225);
  });
  it('balayage : jamais de chevauchement', () => {
    for (const L of [200, 900]) for (const H of [60, 300]) for (const P of [200, 600]) for (const ec of [10, 16]) {
      const b = tiroir({ largeur: L, hauteur: H, profondeur: P, epaisseurFacade: 19, epaisseurCotes: ec, epaisseurFond: 4 });
      expectNoOverlap(b);
      expectBounds(b, L, H, P);
    }
  });
});
