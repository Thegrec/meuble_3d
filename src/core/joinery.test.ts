import { describe, expect, it } from 'vitest';
import { createBoard, type Board, type Vec3 } from './model';
import { caisson, etagere } from './templates';
import { countJoinery, findContact, jointPositions, planJoinery } from './joinery';
import { holePlaneAxes, type BoardHole } from './holes';
import { rotationMatrix } from './snap';
import { holeFits } from './profile';

/** Point d'entrée (monde) d'un perçage. */
function entry(b: Board, h: BoardHole): Vec3 {
  const [o1, o2] = holePlaneAxes(h.axis);
  const l: Vec3 = [0, 0, 0];
  l[o1] = h.center[0] - b.size[o1] / 2;
  l[o2] = h.center[1] - b.size[o2] / 2;
  l[h.axis] = (h.side * b.size[h.axis]) / 2;
  const m = rotationMatrix(b.rotation);
  return [0, 1, 2].map((r) => m[r * 3] * l[0] + m[r * 3 + 1] * l[1] + m[r * 3 + 2] * l[2] + b.position[r]) as Vec3;
}

function apply(boards: Board[], res: ReturnType<typeof planJoinery>): void {
  for (const b of boards) { const h = res.holes.get(b.id); if (h) b.holes = h; }
}

const near = (a: Vec3, b: Vec3) => a.every((v, i) => Math.abs(v - b[i]) < 1e-6);

describe('jointPositions', () => {
  it('tourillons : à 32 mm des bouts, écart ≤ 150 mm', () => {
    expect(jointPositions('dowel', 400)).toEqual([32, 144, 256, 368]);
    const p = jointPositions('dowel', 300);
    expect(p).toHaveLength(3);
    expect(p[0]).toBe(32);
    expect(p[2]).toBe(268);
    expect(jointPositions('dowel', 100)).toHaveLength(2);
    expect(jointPositions('dowel', 30)).toEqual([15]);
    expect(jointPositions('dowel', 10)).toEqual([]);
  });

  it('lamellos : centres à 50 mm des bouts, écart ≤ 200 mm, un seul sur une jonction courte', () => {
    expect(jointPositions('biscuit', 400)).toEqual([50, 200, 350]);
    expect(jointPositions('biscuit', 120)).toEqual([60]);
    expect(jointPositions('biscuit', 50)).toEqual([]);
  });
});

describe('findContact', () => {
  it('détecte le dessus posé entre deux côtés', () => {
    const [g, , , dessus] = caisson({ largeur: 500, hauteur: 600, profondeur: 400, epaisseur: 18, fond: false, epaisseurFond: 5 });
    const c = findContact(g, dessus)!;
    expect(c.axis).toBe(0);
    expect(c.a.id).toBe(g.id); // le côté gauche est du côté −X
    expect(c.plane).toBe(-232);
    expect(c.max[1] - c.min[1]).toBe(18);
    expect(c.max[2] - c.min[2]).toBe(400);
  });

  it('pas de contact pour des planches écartées ou ne se touchant que par une arête', () => {
    const a = createBoard({ size: [100, 18, 100], position: [0, 9, 0] });
    expect(findContact(a, createBoard({ size: [100, 18, 100], position: [0, 40, 0] }))).toBeNull();
    expect(findContact(a, createBoard({ size: [100, 18, 100], position: [100, 27, 0] }))).toBeNull();
  });
});

describe('planJoinery — tourillons', () => {
  const build = () => caisson({ largeur: 500, hauteur: 600, profondeur: 400, epaisseur: 18, fond: false, epaisseurFond: 5 });

  it('caisson : 4 jonctions × 4 tourillons, perçages face à face', () => {
    const boards = build();
    const res = planJoinery(boards, boards.map((b) => b.id), 'dowel');
    expect(res.joints).toBe(4);
    expect(res.pieces).toBe(16);
    expect(res.skipped).toEqual([]);
    apply(boards, res);
    const [g, d, dessous, dessus] = boards;
    expect(g.holes).toHaveLength(8);
    expect(d.holes).toHaveLength(8);
    expect(dessus.holes).toHaveLength(8);
    // Côté : perçage dans la face (13 mm, reste 5 mm) ; dessus : dans le bout (35 + 2 − 13 = 24 mm).
    const side = g.holes!.find((h) => h.center[0] > 300)!;
    expect(side).toMatchObject({ shape: 'round', axis: 0, side: 1, size: [8, 8], depth: 13, joint: 'dowel' });
    expect(dessus.holes!.every((h) => h.axis === 0 && h.depth === 24)).toBe(true);
    // Chaque perçage du dessus a son vis-à-vis dans un côté, au même point.
    for (const h of dessus.holes!) {
      const p = entry(dessus, h);
      const facing = [...g.holes!.map((x) => entry(g, x)), ...d.holes!.map((x) => entry(d, x))];
      expect(facing.some((x) => near(x, p))).toBe(true);
    }
    // Centrés sur l'épaisseur du dessus (y = 591) et à 32 mm des bouts.
    const ys = dessus.holes!.map((h) => entry(dessus, h)[1]);
    expect(new Set(ys)).toEqual(new Set([591]));
    const zs = [...new Set(dessus.holes!.map((h) => entry(dessus, h)[2]))].sort((a, b) => a - b);
    expect(zs).toEqual([-168, -56, 56, 168]);
    void dessous;
  });

  it('les perçages tiennent dans les planches et ne se chevauchent pas', () => {
    const boards = build();
    apply(boards, planJoinery(boards, boards.map((b) => b.id), 'dowel'));
    for (const b of boards) {
      const ok: BoardHole[] = [];
      for (const h of b.holes ?? []) { expect(holeFits(b.size, b.profiles, h, ok)).toBe(true); ok.push(h); }
    }
  });

  it('réassembler remplace les perçages ; retirer les supprime', () => {
    const boards = build();
    const ids = boards.map((b) => b.id);
    apply(boards, planJoinery(boards, ids, 'dowel'));
    apply(boards, planJoinery(boards, ids, 'biscuit'));
    expect(boards.flatMap((b) => b.holes ?? []).every((h) => h.joint === 'biscuit')).toBe(true);
    const res = planJoinery(boards, ids, null);
    expect(res.joints).toBe(4);
    apply(boards, res);
    expect(boards.every((b) => (b.holes ?? []).length === 0)).toBe(true);
  });

  it('les trous ordinaires sont gardés', () => {
    const boards = build();
    const own: BoardHole = { shape: 'round', axis: 0, side: 1, center: [300, 200], size: [35, 35], depth: 13 };
    boards[0].holes = [own];
    apply(boards, planJoinery(boards, boards.map((b) => b.id), 'dowel'));
    apply(boards, planJoinery(boards, boards.map((b) => b.id), null));
    expect(boards[0].holes).toEqual([own]);
  });

  it('angle déjà percé : les tourillons sont décalés au lieu d\'être abandonnés', () => {
    const boards = build();
    apply(boards, planJoinery(boards, boards.map((b) => b.id), 'dowel'));
    // Plateau posé sur le caisson : ses tourillons dans le bout des côtés croiseraient ceux du dessus.
    const plateau = createBoard({ name: 'Plateau', size: [540, 22, 440], position: [0, 611, 10] });
    const all = [...boards, plateau];
    const res = planJoinery(all, [plateau.id], 'dowel');
    expect(res.joints).toBe(3);
    expect(res.skipped).toEqual([]);
    expect(res.pieces).toBe(12);
    apply(all, res);
    for (const b of all) {
      const ok: BoardHole[] = [];
      for (const h of b.holes ?? []) { expect(holeFits(b.size, b.profiles, h, ok)).toBe(true); ok.push(h); }
    }
  });

  it('une seule planche visée : ses jonctions avec toutes les autres', () => {
    const boards = build();
    const res = planJoinery(boards, [boards[0].id], 'dowel');
    expect(res.joints).toBe(2); // côté gauche avec dessous et dessus
  });

  it('fond mince (< 10 mm) : jamais assemblé, sans avertissement', () => {
    const boards = caisson({ largeur: 500, hauteur: 600, profondeur: 400, epaisseur: 18, fond: true, epaisseurFond: 5 });
    const res = planJoinery(boards, boards.map((b) => b.id), 'dowel');
    expect(res.joints).toBe(4);
    expect(res.skipped).toEqual([]);
    expect(res.holes.get(boards[4].id)).toBeUndefined();
  });

  it('planche tournée d\'un quart de tour', () => {
    // Montant posé à plat puis relevé : même boîte que [18, 600, 400] mais tourné de 90° autour de Z.
    const side = createBoard({ name: 'Côté', size: [600, 18, 400], position: [-241, 300, 0], rotation: [0, 0, 90] });
    const top = createBoard({ name: 'Dessus', size: [464, 18, 400], position: [0, 591, 0] });
    const res = planJoinery([side, top], [side.id, top.id], 'dowel');
    expect(res.pieces).toBe(4);
    apply([side, top], res);
    for (const h of top.holes!) {
      const p = entry(top, h);
      expect(side.holes!.some((x) => near(entry(side, x), p))).toBe(true);
    }
    expect(side.holes!.every((h) => h.axis === 1 && h.depth === 13)).toBe(true);
  });

  it('planche tournée d\'un angle quelconque : ignorée', () => {
    const a = createBoard({ name: 'A', size: [18, 600, 400], position: [-241, 300, 0] });
    const b = createBoard({ name: 'B', size: [464, 18, 400], position: [0, 591, 0], rotation: [0, 30, 0] });
    expect(planJoinery([a, b], [a.id, b.id], 'dowel').pieces).toBe(0);
  });
});

describe('planJoinery — lamellos', () => {
  it('étagère : rainures 62 × 4, prof. 12,5, dans l\'axe de la jonction', () => {
    const boards = etagere({ largeur: 800, hauteur: 1800, profondeur: 300, epaisseur: 18, tablettes: 2 });
    const res = planJoinery(boards, boards.map((b) => b.id), 'biscuit');
    expect(res.joints).toBe(8); // (dessous, dessus, 2 tablettes) × 2 montants
    expect(res.pieces).toBe(16); // 2 lamellos sur 300 mm
    apply(boards, res);
    const shelf = boards[4];
    for (const h of shelf.holes!) {
      expect(h).toMatchObject({ shape: 'square', axis: 0, depth: 12.5, joint: 'biscuit' });
      // Plan (Y, Z) : 4 mm dans l'épaisseur (Y), 62 mm le long de la profondeur (Z).
      expect(h.size).toEqual([4, 62]);
    }
    const c = countJoinery(boards);
    expect(c.biscuits.get('20')).toBe(16);
    expect(c.dowels.size).toBe(0);
  });
});
