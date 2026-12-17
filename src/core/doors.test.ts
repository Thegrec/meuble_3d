import { describe, expect, it } from 'vitest';
import { cloneBoard, type Board, type Vec3 } from './model';
import { caisson, slideLength, tiroir, DEFAULT_TIROIR, TemplateError } from './templates';
import { DEFAULT_DOOR, fitDoors, handleFor, handleSpacing, hardwareList, hingeCount, hingePositions, normalizeDoor, pistonPose, setDoorAngle, type DoorParams } from './doors';
import { boardAabb, rotationMatrix, unionAabb } from './snap';
import { holePlaneAxes, type BoardHole } from './holes';
import { buildCutList } from './cutlist';
import { planJoinery } from './joinery';
import { buildProjectJson, parseProjectJson, serializeProjectJson } from './projectFile';

const box = () => caisson({ largeur: 600, hauteur: 720, profondeur: 560, epaisseur: 18, fond: false, epaisseurFond: 5 });
/** Caisson + porte(s) : `boards` = nouvelles planches, `all` = caisson et nouvelles planches. */
const fit = (p: Partial<DoorParams>, carcass = box()) => {
  const r = fitDoors(carcass, { ...DEFAULT_DOOR, ...p });
  return { ...r, carcass, all: [...carcass, ...r.boards] };
};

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

describe('charnières', () => {
  it('nombre et positions selon la hauteur', () => {
    expect(hingeCount(700)).toBe(2);
    expect(hingeCount(1200)).toBe(3);
    expect(hingeCount(1800)).toBe(4);
    expect(hingeCount(2200)).toBe(5);
    expect(hingePositions(716)).toEqual([100, 616]);
    expect(hingePositions(1300)).toEqual([100, 650, 1200]);
  });
});

describe('fitDoors — porte à charnières', () => {
  it('en applique : recouvre le caisson, jeu 1 mm par côté, devant le caisson', () => {
    const { boards: [door] } = fit({});
    expect(door.size).toEqual([598, 718, 18]);
    expect(door.position).toEqual([0, 360, 289]);
    expect(door.door).toMatchObject({ kind: 'hinged', edge: 4, angle: 0 });
  });

  it('encastrée : dans l\'ouverture, jeu 2 mm, affleurant l\'avant, pivot sur l\'arête avant', () => {
    const { boards: [door] } = fit({ pose: 'encastree' });
    expect(door.size).toEqual([560, 680, 18]);
    expect(door.position).toEqual([0, 360, 271]);
    expect(door.door!.edge).toBe(6);
  });

  it('boîtiers Ø35 au dos, à 22,5 mm du chant, et embases dans le côté en face', () => {
    const r = fit({ cote: 'droite' });
    const door = r.boards[0];
    expect(door.holes).toHaveLength(2);
    for (const h of door.holes!) {
      expect(h).toMatchObject({ shape: 'round', axis: 2, side: -1, size: [35, 35], depth: 13, joint: 'hinge' });
      expect(h.center[0]).toBe(598 - 22.5);
    }
    const right = r.carcass.find((b) => b.name === 'Caisson — Côté droit')!;
    const plates = r.holes.get(right.id)!;
    expect(plates).toHaveLength(4);
    for (const h of plates) {
      expect(h.joint).toBe('plate');
      const p = entry(right, h);
      expect(p[0]).toBe(282); // face intérieure du côté droit
      expect(p[2]).toBe(280 - 37); // à 37 mm de l'avant
    }
  });

  it('deux vantaux : charnières à gauche et à droite, jeu au milieu', () => {
    const { boards: doors } = fit({ nombre: 2 });
    expect(doors.map((d) => d.name)).toEqual(['Porte gauche', 'Porte droite']);
    expect(doors[0].size[0]).toBe(298);
    expect(doors[1].position[0] - doors[0].position[0]).toBe(300);
    expect(doors.map((d) => d.door!.edge)).toEqual([4, 5]);
  });

  it('ouverture : pivote autour de l\'arête-charnière, vers l\'avant ; refermée, retour exact', () => {
    const { boards: [door] } = fit({});
    const closed = cloneBoard(door);
    const list = [door];
    setDoorAngle(list, door.id, 90);
    expect(door.door!.angle).toBe(90);
    // Charnière à gauche, au dos : la porte ouverte est perpendiculaire, à gauche du caisson.
    const a = boardAabb(door);
    expect(a.min[0]).toBeCloseTo(-317, 3);
    expect(a.max[0]).toBeCloseTo(-299, 3);
    expect(a.min[2]).toBeCloseTo(280, 3);
    expect(a.max[2]).toBeCloseTo(878, 3);
    setDoorAngle(list, door.id, 200);
    expect(door.door!.angle).toBe(110);
    setDoorAngle(list, door.id, 0);
    door.position.forEach((v, i) => expect(v).toBeCloseTo(closed.position[i], 6));
    door.rotation.forEach((v, i) => expect(v).toBeCloseTo(closed.rotation[i], 6));
  });

  it('les portes ne sont pas assemblées par tourillons', () => {
    const { all } = fit({});
    expect(planJoinery(all, all.map((b) => b.id), 'dowel').joints).toBe(4);
  });

  it('épaisseur hors limites refusée', () => {
    expect(() => fit({ epaisseur: 10 })).toThrow(TemplateError);
    expect(() => fitDoors([], DEFAULT_DOOR)).toThrow(TemplateError);
  });
});

describe('fitDoors — abattant à vérins', () => {
  it('charnières en haut, deux vérins entre les côtés et le dos de l\'abattant', () => {
    const r = fit({ type: 'flap' });
    const [flap, ...pistons] = r.boards;
    expect(flap.name).toBe('Abattant');
    expect(flap.door).toMatchObject({ kind: 'flap', edge: 1 });
    expect(flap.holes!.every((h) => h.joint === 'hinge' && h.center[1] === 718 - 22.5)).toBe(true);
    expect(pistons.map((p) => p.name)).toEqual(['Vérin gauche', 'Vérin droit']);
    for (const p of pistons) {
      expect(p).toMatchObject({ shape: 'cylinder', hardware: 'piston', piston: { door: flap.id } });
      // Entre les côtés du caisson.
      const a = boardAabb(p);
      expect(a.min[0]).toBeGreaterThan(-282);
      expect(a.max[0]).toBeLessThan(282);
    }
    // Embases dans le dessous du dessus.
    const top = r.carcass.find((b) => b.name === 'Caisson — Dessus')!;
    expect(r.holes.get(top.id)!.every((h) => h.joint === 'plate' && h.axis === 1 && h.side === -1)).toBe(true);
  });

  it('ouverture : l\'abattant se relève vers l\'avant, les vérins s\'allongent et restent attachés', () => {
    const r = fit({ type: 'flap' });
    const list = [...r.boards];
    const [flap, piston] = list;
    const closedLen = piston.size[1];
    const base = pistonBase(piston);
    setDoorAngle(list, flap.id, 90);
    const a = boardAabb(flap);
    expect(a.min[1]).toBeCloseTo(719, 3); // relevé à l'horizontale, au-dessus de l'arête-charnière
    expect(a.max[2]).toBeGreaterThan(900);
    expect(piston.size[1]).toBeGreaterThan(closedLen);
    pistonBase(piston).forEach((v, i) => expect(v).toBeCloseTo(base[i], 3));
  });

  it('un seul vérin', () => {
    expect(fit({ type: 'flap', verins: 1 }).boards.filter((b) => b.hardware === 'piston')).toHaveLength(1);
  });
});

function pistonBase(p: Board): Vec3 {
  const m = rotationMatrix(p.rotation);
  const h = p.size[1] / 2;
  return [0, 1, 2].map((r) => p.position[r] - m[r * 3 + 1] * h) as Vec3;
}

describe('pistonPose', () => {
  it('cylindre d\'axe Y entre deux points', () => {
    const pose = pistonPose([0, 0, 0], [0, 0, 100]);
    expect(pose.length).toBe(100);
    expect(pose.position).toEqual([0, 0, 50]);
    const m = rotationMatrix(pose.rotation);
    expect(m[1]).toBeCloseTo(0, 9);
    expect(m[4]).toBeCloseTo(0, 9);
    expect(m[7]).toBeCloseTo(1, 9);
  });
});

describe('tiroir à coulisses', () => {
  it('corps rétréci de deux épaisseurs, coulisses contre les côtés', () => {
    const b = tiroir({ ...DEFAULT_TIROIR, epaisseurCoulisse: 12.5 });
    expect(b).toHaveLength(7);
    const fond = b.find((x) => x.name === 'Tiroir — Fond')!;
    expect(fond.size[0]).toBe(475);
    const slides = b.filter((x) => x.hardware === 'slide');
    expect(slides.map((s) => s.size)).toEqual([[12.5, 45, 400], [12.5, 45, 400]]);
    const u = unionAabb(b.map(boardAabb))!;
    expect(u.max[0] - u.min[0]).toBe(500);
    // Coulisse contre la face extérieure du côté.
    const side = b.find((x) => x.name === 'Tiroir — Côté gauche')!;
    expect(boardAabb(slides[0]).max[0]).toBeCloseTo(boardAabb(side).min[0], 9);
  });

  it('longueur commerciale qui tient dans le corps', () => {
    expect(slideLength(432)).toBe(400);
    expect(slideLength(450)).toBe(450);
    expect(slideLength(200)).toBe(200);
  });

  it('sans coulisse par défaut ; épaisseur invalide refusée', () => {
    expect(tiroir(DEFAULT_TIROIR)).toHaveLength(5);
    expect(() => tiroir({ ...DEFAULT_TIROIR, epaisseurCoulisse: 40 })).toThrow(TemplateError);
  });

  it('coulisses hors liste de découpe, comptées en quincaillerie', () => {
    const b = tiroir({ ...DEFAULT_TIROIR, epaisseurCoulisse: 12.5 });
    expect(buildCutList(b, () => undefined).rows.flatMap((r) => r.names).some((n) => n.includes('Coulisse'))).toBe(false);
    expect(hardwareList(b)).toEqual(['1 paire de coulisses 400 mm, ép. 12,5 mm']);
  });
});

describe('quincaillerie et fichier', () => {
  it('liste : charnières, vérins', () => {
    const r = fit({ type: 'flap' });
    const lines = hardwareList(r.boards);
    expect(lines).toContain('2 charnières à boîtier Ø35 (avec embases)');
    expect(lines.some((l) => /^2 vérins à gaz pour « Abattant » 598 × 718 mm/.test(l))).toBe(true);
  });

  it('enregistrement / lecture : ouverture, vérins et coulisses conservés', () => {
    const r = fit({ type: 'flap' });
    setDoorAngle(r.boards, r.boards[0].id, 45);
    const json = serializeProjectJson(buildProjectJson({ name: 'T', boards: r.boards }, []).json);
    const back = parseProjectJson(json).boards;
    expect(back[0].door).toEqual(r.boards[0].door);
    expect(back[1].piston).toEqual(r.boards[1].piston);
    expect(back[1].hardware).toBe('piston');
    expect(normalizeDoor({ kind: 'x', edge: 1 })).toBeUndefined();
  });
});

describe('poignée', () => {
  const near = (a: number[], b: number[]) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 3));

  it('porte à charnières à gauche : barre verticale à 40 mm du chant droit, 2 vis Ø5 traversantes', () => {
    const r = fit({ poignee: true });
    const door = r.boards.find((b) => b.door)!;
    const parts = r.boards.filter((b) => b.fixedTo === door.id);
    expect(parts).toHaveLength(3);
    expect(parts.every((b) => b.hardware === 'handle')).toBe(true);
    const bar = parts[0];
    expect(bar.size).toEqual([12, 152, 12]);
    near(bar.position, [door.position[0] + 299 - 40, door.position[1], door.position[2] + 9 + 20 + 6]);
    const screws = door.holes!.filter((h) => h.joint === 'handle');
    expect(screws.map((h) => h.center)).toEqual([[558, 359 - 64], [558, 359 + 64]]);
    expect(screws.every((h) => h.depth === null && h.side === 1 && h.axis === 2)).toBe(true);
    expect(door.holes!.filter((h) => h.joint === 'hinge')).toHaveLength(2);
  });

  it('charnières à droite, deux portes : poignées côté ouverture', () => {
    const right = fit({ poignee: true, cote: 'droite' });
    const d = right.boards.find((b) => b.door)!;
    expect(right.boards.find((b) => b.fixedTo === d.id)!.position[0]).toBeCloseTo(d.position[0] - 259, 3);
    const two = fit({ poignee: true, nombre: 2 });
    const [l, r] = two.boards.filter((b) => b.door);
    const bar = (id: string) => two.boards.find((b) => b.fixedTo === id)!;
    expect(bar(l.id).position[0]).toBeGreaterThan(l.position[0]);
    expect(bar(r.id).position[0]).toBeLessThan(r.position[0]);
  });

  it('abattant : barre horizontale près du chant bas', () => {
    const r = fit({ type: 'flap', poignee: true });
    const flap = r.boards.find((b) => b.door)!;
    const bar = r.boards.find((b) => b.fixedTo === flap.id)!;
    expect(bar.size).toEqual([152, 12, 12]);
    expect(bar.position[1]).toBeCloseTo(flap.position[1] - (359 - 40), 3);
  });

  it('suit la porte à l\'ouverture et revient à sa place', () => {
    const r = fit({ poignee: true });
    const door = r.boards.find((b) => b.door)!;
    const parts = r.all.filter((b) => b.fixedTo === door.id);
    const before = parts.map((b) => [...b.position]);
    const dist = (b: Board) => Math.hypot(...b.position.map((x, i) => x - door.position[i]));
    const d0 = parts.map(dist);
    setDoorAngle(r.all, door.id, 90);
    parts.forEach((b, i) => {
      expect(dist(b)).toBeCloseTo(d0[i], 3);
      near(b.rotation, door.rotation);
    });
    expect(parts[0].position[2]).toBeGreaterThan(before[0][2] + 300);
    setDoorAngle(r.all, door.id, 0);
    parts.forEach((b, i) => near(b.position, before[i]));
  });

  it('posée sur une porte déjà ouverte : orientée comme elle', () => {
    const r = fit({});
    const door = r.boards[0];
    setDoorAngle(r.all, door.id, 60);
    const hd = handleFor(door)!;
    near(hd.parts[0].rotation, door.rotation);
  });

  it('porte trop petite : pas de poignée ; entraxe selon la place', () => {
    expect(handleSpacing(200)).toBe(128);
    expect(handleSpacing(170)).toBe(96);
    expect(handleSpacing(100)).toBeNull();
  });

  it('quincaillerie, liste de découpe et fichier', () => {
    const r = fit({ poignee: true, nombre: 2 });
    expect(hardwareList(r.all)).toContain('2 poignées entraxe 128 mm');
    expect(buildCutList(r.all).rows.flatMap((x) => x.names).some((n) => n.startsWith('Poignée'))).toBe(false);
    const json = serializeProjectJson(buildProjectJson({ name: 'p', boards: r.all }, []).json);
    const back = parseProjectJson(json).boards;
    const bar = back.find((b) => b.name.startsWith('Poignée'))!;
    expect(bar.hardware).toBe('handle');
    expect(back.find((b) => b.id === bar.fixedTo)?.door).toBeTruthy();
    expect(back.find((b) => b.door)!.holes!.some((h) => h.joint === 'handle')).toBe(true);
  });
});
