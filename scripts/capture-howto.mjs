// Captures du tutoriel docs/HOWTO.md : construit pas à pas une table de chevet dans l'application
// (version navigateur, vite preview) pilotée par puppeteer-core, en cliquant les vrais boutons.
// Les boutons utilisés sont entourés en rouge et numérotés sur les captures.
// Usage : node scripts/capture-howto.mjs            (construit, lance vite preview, arrête)
//         SKIP_BUILD=1 node scripts/capture-howto.mjs (réutilise dist/)
//         CHROME=<chemin> pour choisir le navigateur (défaut : Edge sous Windows, Chrome sinon).
import puppeteer from 'puppeteer-core';
import { spawn, execSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'docs/howto');
mkdirSync(OUT, { recursive: true });
const ZIP = resolve(ROOT, 'tests/fixtures/Wood900_1K-JPG.zip');
const WALNUT = resolve(ROOT, 'tests/fixtures/noyer-teinte.jpg');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const BROWSERS = [
  process.env.CHROME,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
].filter(Boolean);

let failures = 0;
function check(name, cond, detail = '') {
  if (!cond) failures++;
  console.log(`${cond ? '  ✓' : '  ✗'} ${name}${cond ? '' : `  — ${detail}`}`);
}

function freePort() {
  return new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
    s.on('error', rej);
  });
}

let server = null;
async function startServer() {
  if (process.env.SKIP_BUILD !== '1') {
    console.log('Construction (vite build)…');
    execSync(`"${process.execPath}" node_modules/vite/bin/vite.js build`, { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
  }
  const port = await freePort();
  const url = `http://127.0.0.1:${port}/`;
  server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(url)).ok) return url; } catch { /* pas encore prêt */ }
    await sleep(200);
  }
  throw new Error('vite preview ne répond pas.');
}
function stopServer() {
  if (server && server.exitCode === null) server.kill();
  server = null;
}

let browser = null;
let page = null;
const errors = [];

const ev = (fn, ...args) => page.evaluate(fn, ...args);
const board = (name) => ev((n) => JSON.parse(JSON.stringify(window.meuble3d.project.boards.find((b) => b.name === n) ?? null)), name);
const boardNames = () => ev(() => window.meuble3d.project.boards.map((b) => b.name));

/** Entoure des éléments (sélecteurs CSS) en rouge, avec un numéro. */
async function annotate(items) {
  await ev((list) => {
    document.querySelectorAll('.__annot').forEach((e) => e.remove());
    const host = document.querySelector('dialog[open]') ?? document.body;
    list.forEach(({ sel, n, pad = 4 }) => {
      const el = document.querySelector(sel);
      if (!el) return;
      const r = el.getBoundingClientRect();
      const box = document.createElement('div');
      box.className = '__annot';
      Object.assign(box.style, {
        position: 'fixed', left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + 2 * pad}px`, height: `${r.height + 2 * pad}px`,
        border: '3px solid #e5302f', borderRadius: '7px', zIndex: 2147483647, pointerEvents: 'none', boxSizing: 'border-box',
        boxShadow: '0 0 0 2px rgba(255,255,255,0.6)',
      });
      if (n !== undefined) {
        const badge = document.createElement('div');
        badge.textContent = String(n);
        Object.assign(badge.style, {
          position: 'absolute', left: '-13px', top: '-13px', minWidth: '22px', height: '22px', borderRadius: '11px', background: '#e5302f',
          color: '#fff', font: 'bold 13px/22px sans-serif', textAlign: 'center', padding: '0 4px', boxShadow: '0 1px 3px rgba(0,0,0,0.5)',
        });
        box.append(badge);
      }
      host.append(box);
    });
  }, items);
}
const clearAnnot = () => ev(() => document.querySelectorAll('.__annot').forEach((e) => e.remove()));

async function shot(name, opts = {}) {
  await sleep(opts.wait ?? 350);
  const file = resolve(OUT, `${name}.png`);
  if (opts.selector) {
    const el = await page.$(opts.selector);
    await el.screenshot({ path: file });
  } else {
    await page.screenshot({ path: file, clip: opts.clip });
  }
  console.log(`  📷 ${name}.png`);
}

async function camera(position, target) {
  await ev((p, t) => {
    const ed = window.meuble3d;
    if (ed.viewer.view !== 'orbit') ed.setView('orbit');
    ed.viewer.restoreOrbit(p, t);
  }, position, target);
  await sleep(250);
}

/** Point local d'une planche → coordonnées écran (null si derrière la caméra). */
const localToScreen = (name, local) => ev((n, l) => {
  const ed = window.meuble3d;
  const b = ed.project.boards.find((x) => x.name === n);
  const mesh = ed.viewer.boardsGroup.children.find((m) => m.userData.boardId === b.id);
  mesh.updateMatrixWorld();
  const v = mesh.position.clone().set(l[0], l[1], l[2]);
  mesh.localToWorld(v);
  v.project(ed.viewer.camera);
  const r = ed.viewer.canvas.getBoundingClientRect();
  return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
}, name, local);

/** Milieu de l'arête `index` (ordre de boardEdges) d'une planche, à l'écran. */
async function edgeScreen(name, index, t = 0.5) {
  const b = await board(name);
  const axis = Math.floor(index / 4);
  const [o1, o2] = [0, 1, 2].filter((a) => a !== axis);
  const [s1, s2] = [[-1, -1], [1, -1], [-1, 1], [1, 1]][index % 4];
  const local = [0, 0, 0];
  local[o1] = (s1 * b.size[o1]) / 2;
  local[o2] = (s2 * b.size[o2]) / 2;
  local[axis] = (t - 0.5) * b.size[axis];
  return localToScreen(name, local);
}

async function clickAt({ x, y }) {
  await page.mouse.move(x - 3, y - 3);
  await page.mouse.move(x, y);
  await sleep(60);
  await page.mouse.down();
  await page.mouse.up();
  await sleep(150);
}

/** Clique un point de face d'une planche, si la planche est bien celle vue à cet endroit. */
async function clickFace(name, local) {
  const p = await localToScreen(name, local);
  const id = (await board(name)).id;
  const seen = await ev((x, y) => window.meuble3d.hitAt(x, y)?.boardId ?? null, p.x, p.y);
  if (seen !== id) return false;
  await clickAt(p);
  return true;
}

/** Fait défiler les propriétés jusqu'à la section `legend` ; renvoie son sélecteur. */
async function propsSection(legend) {
  const i = await page.$$eval('#properties fieldset', (fs, name) => {
    const k = fs.findIndex((f) => f.querySelector(':scope > legend')?.textContent === name);
    if (k >= 0) fs[k].scrollIntoView({ block: 'center' });
    return k;
  }, legend);
  await sleep(100);
  return `#properties fieldset:nth-of-type(${i + 1})`;
}

/** Masque toutes les planches sauf celles nommées (null : tout réafficher). */
const showOnly = (names) => ev((list) => {
  const ed = window.meuble3d;
  for (const m of ed.viewer.boardsGroup.children) {
    const b = ed.project.boards.find((x) => x.id === m.userData.boardId);
    m.visible = !list || list.includes(b?.name);
  }
}, names);

async function setInput(selector, value) {
  await page.$eval(selector, (e) => { e.value = ''; e.focus(); });
  await page.keyboard.type(String(value));
  await page.keyboard.press('Enter');
  await sleep(80);
}

async function fillDialog(values) {
  for (const [key, v] of Object.entries(values)) {
    const sel = `dialog[open] #tpl-${key}`;
    if (typeof v === 'boolean') {
      const checked = await page.$eval(sel, (e) => e.checked);
      if (checked !== v) await page.click(sel);
    } else if (await page.$eval(sel, (e) => e.tagName === 'SELECT')) {
      await page.select(sel, String(v));
    } else {
      await page.$eval(sel, (e) => { e.value = ''; e.focus(); });
      await page.keyboard.type(String(v));
    }
  }
}

const select = (name) => ev((n) => {
  const ed = window.meuble3d;
  ed.select(ed.project.boards.find((b) => b.name === n).id);
}, name);
const patch = (name, p) => ev((n, q) => {
  const ed = window.meuble3d;
  ed.updateBoard(ed.project.boards.find((b) => b.name === n).id, q);
}, name, p);

/** Déplace toutes les planches dont le nom commence par `prefix` (un groupe) d'un vecteur. */
const moveGroup = (prefix, d) => ev((pre, dd) => {
  const ed = window.meuble3d;
  for (const b of ed.project.boards) {
    if (b.name.startsWith(pre)) b.position = [b.position[0] + dd[0], b.position[1] + dd[1], b.position[2] + dd[2]];
  }
  ed.commit();
}, prefix, d);

async function addBoard(name, size, position) {
  await page.click('#btn-add');
  await sleep(150);
  const last = await ev(() => window.meuble3d.project.boards.at(-1).name);
  await ev((old, n, s, p) => {
    const ed = window.meuble3d;
    const b = ed.project.boards.find((x) => x.name === old);
    ed.updateBoard(b.id, { name: n, size: s, position: p });
    ed.select(b.id);
  }, last, name, size, position);
  await sleep(150);
}

async function run() {
  const url = await startServer();
  const exe = BROWSERS.find((p) => existsSync(p));
  if (!exe) throw new Error('Aucun navigateur Chrome/Edge trouvé (variable CHROME).');
  browser = await puppeteer.launch({
    executablePath: exe,
    headless: 'new',
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--no-proxy-server', '--window-size=1600,900', '--force-device-scale-factor=1'],
    defaultViewport: { width: 1600, height: 900, deviceScaleFactor: 1 },
  });
  page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', async (d) => { errors.push(`dialogue natif : ${d.message()}`); await d.dismiss(); });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.meuble3d);
  await ev(() => window.meuble3d.ready);

  // ------------------------------------------------------------ 0. interface
  console.log('\n■ Interface');
  await annotate([
    { sel: '#btn-file-menu', n: 1 },
    { sel: '.tool-group[aria-label="Planches"]', n: 2 },
    { sel: '.tool-group[aria-label="Liaisons"]', n: 3 },
    { sel: '.tool-group[aria-label="Gabarits"]', n: 4 },
    { sel: '.tool-group[aria-label="Historique"]', n: 5 },
    { sel: '.tool-group[aria-label="Outil"]', n: 6 },
    { sel: '.tool-group.snap', n: 7 },
    { sel: '#btn-help', n: 8 },
    { sel: '.panel.left', n: 9, pad: -2 },
    { sel: '.view-buttons', n: 10 },
    { sel: '.panel.right', n: 11, pad: -2 },
    { sel: '.statusbar', n: 12, pad: -2 },
  ]);
  await shot('01-interface');
  await clearAnnot();
  // Pas de magnétisme de grille pendant les manipulations programmées.
  await page.click('#snap-grid');

  // ------------------------------------------------------------ 1. nom
  await setInput('#project-name', 'Table de chevet');
  await annotate([{ sel: '#project-name', n: 1 }]);
  await shot('02-nom', { clip: { x: 0, y: 0, width: 800, height: 60 } });
  await clearAnnot();
  check('projet renommé', (await ev(() => window.meuble3d.project.name)) === 'Table de chevet');

  // ------------------------------------------------------------ 2. caisson
  console.log('\n■ Caisson');
  await page.click('#btn-tpl-caisson');
  await page.waitForSelector('dialog[open]');
  await fillDialog({ largeur: 500, hauteur: 600, profondeur: 400, epaisseur: 18, fond: false, assemblage: 'dowel' });
  await annotate([{ sel: 'dialog[open] .grid', n: 1 }, { sel: 'dialog[open] #tpl-fond', n: 2 }, { sel: 'dialog[open] #tpl-assemblage', n: 3 }, { sel: 'dialog[open] button.primary', n: 4 }]);
  await shot('03-caisson-dialogue');
  await page.click('dialog[open] button.primary');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  check('caisson inséré (4 planches)', (await boardNames()).filter((n) => n.startsWith('Caisson')).length === 4);
  // Le caisson est posé à l'origine (projet vide) : on garde ce repère pour la suite.
  const side = await board('Caisson — Côté gauche');
  check('côté gauche en x = −241', Math.abs(side.position[0] + 241) < 1e-6, JSON.stringify(side.position));
  check('planches du caisson liées', !!side.groupId);
  check('caisson assemblé par tourillons (2 jonctions × 4 sur chaque côté)', side.holes?.filter((h) => h.joint === 'dowel').length === 8, JSON.stringify(side.holes));
  await camera([900, 900, 1500], [0, 300, 0]);
  await annotate([{ sel: '#btn-tpl-caisson', n: 1 }, { sel: '#board-list', n: 2, pad: 0 }]);
  await shot('04-caisson');
  await clearAnnot();

  // ------------------------------------------------------------ 3. rainures pour le fond
  console.log('\n■ Rainures');
  await page.click('#btn-groove');
  await setInput('#groove-width', 6);
  await setInput('#groove-depth', 8);
  await camera([700, 750, 1300], [-150, 300, -100]);
  const grooveTargets = [
    ['Caisson — Côté gauche', [9, 300, -185], [700, 750, 1300], [-150, 300, -100], { axis: 0, side: 1, dir: 1 }],
    ['Caisson — Dessous', [0, 9, -185], [300, 900, 1300], [0, 200, -100], { axis: 1, side: 1, dir: 0 }],
    ['Caisson — Côté droit', [-9, 300, -185], [-700, 750, 1300], [150, 300, -100], { axis: 0, side: -1, dir: 1 }],
    ['Caisson — Dessus', [0, -9, -185], [300, 150, 1300], [0, 450, -100], { axis: 1, side: -1, dir: 0 }],
  ];
  let first = true;
  for (const [name, local, cam, tgt, g] of grooveTargets) {
    await camera(cam, tgt);
    if (!(await clickFace(name, local))) {
      console.log(`    (clic masqué sur ${name} : rainure posée directement)`);
      await patch(name, { grooves: [{ ...g, center: 15, width: 6, depth: 8 }] });
    }
  }
  void first;
  await camera([260, 480, 620], [-200, 260, -200]);
  await annotate([{ sel: '#btn-groove', n: 1 }, { sel: '#groove-panel', n: 2 }]);
  await shot('05-rainurer');
  await clearAnnot();
  await page.click('#groove-done');
  for (const [name] of grooveTargets) {
    const b = await board(name);
    check(`rainure sur ${name} (le long du bord arrière, centre 15 mm)`, b.grooves?.length === 1 && Math.abs(b.grooves[0].center - 15) < 0.5, JSON.stringify(b.grooves));
  }
  await select('Caisson — Côté gauche');
  await ev(() => window.meuble3d.select(window.meuble3d.project.boards.find((b) => b.name === 'Caisson — Côté gauche').id, false, true));
  await camera([60, 300, 200], [-232, 120, -200]);
  const grooveFs = await propsSection('Rainures');
  await annotate([{ sel: grooveFs, n: 1 }]);
  await shot('06-rainures');
  await clearAnnot();

  // ------------------------------------------------------------ 4. fond + passe-câble
  console.log('\n■ Fond et passe-câble');
  await addBoard('Fond', [479, 579, 6], [0, 300, -185]);
  const fsDims = await propsSection('Dimensions');
  const fsPos = await propsSection('Position (centre)');
  await propsSection('Nom');
  await annotate([{ sel: '#btn-add', n: 1 }, { sel: '#properties fieldset:nth-of-type(1)', n: 2 }, { sel: fsDims, n: 3 }, { sel: fsPos, n: 4 }]);
  await shot('07-fond');
  await clearAnnot();
  await page.click('#btn-drill');
  await page.click('#drill-round');
  await setInput('#drill-size', 60);
  await setInput('#drill-depth', '');
  await camera([500, 900, -1500], [0, 400, 0]);
  const drilled = await clickFace('Fond', [0, 209.5, -3]);
  check('passe-câble percé au clic', drilled);
  await annotate([{ sel: '#btn-drill', n: 1 }, { sel: '#drill-panel', n: 2 }]);
  await shot('08-percer-passe-cable');
  await clearAnnot();
  await page.click('#drill-done');
  const fond = await board('Fond');
  check('trou Ø60 traversant dans le fond', fond.holes?.length === 1 && fond.holes[0].size[0] === 60 && fond.holes[0].depth === null, JSON.stringify(fond.holes));

  // ------------------------------------------------------------ 5. mortaises dans les côtés
  console.log('\n■ Mortaises');
  await page.click('#btn-drill');
  await page.click('#drill-square');
  await setInput('#drill-size', 8);
  await setInput('#drill-depth', 10);
  await camera([700, 750, 1300], [-150, 350, 0]);
  const m1 = await clickFace('Caisson — Côté gauche', [9, 80, 10]);
  await camera([-700, 750, 1300], [150, 350, 0]);
  const m2 = await clickFace('Caisson — Côté droit', [-9, 80, 10]);
  check('mortaises percées au clic (2)', m1 && m2);
  await page.click('#drill-done');
  // Mortaise allongée à la profondeur de la tablette : 8 × 360 mm (Propriétés › Trous).
  for (const name of ['Caisson — Côté gauche', 'Caisson — Côté droit']) {
    const b = await board(name);
    const mortise = (b.holes ?? []).find((h) => !h.joint);
    if (mortise) await patch(name, { holes: [...b.holes.filter((h) => h !== mortise), { ...mortise, center: [380, 210], size: [8, 360] }] });
  }
  await ev(() => window.meuble3d.select(window.meuble3d.project.boards.find((b) => b.name === 'Caisson — Côté gauche').id, false, true));
  await camera([150, 520, 500], [-232, 380, 10]);
  const holeFs = await propsSection('Trous');
  await annotate([{ sel: holeFs, n: 1 }]);
  await shot('09-mortaises');
  await clearAnnot();
  const sideHoles = (await board('Caisson — Côté gauche')).holes ?? [];
  const mortiseHole = sideHoles.find((h) => !h.joint);
  check('mortaise 8 × 360, prof. 10 (tourillons gardés)', mortiseHole?.size[1] === 360 && mortiseHole.depth === 10 && sideHoles.filter((h) => h.joint === 'dowel').length === 8, JSON.stringify(sideHoles));

  // ------------------------------------------------------------ 6. tablette à tenons
  console.log('\n■ Tablette à tenons');
  await addBoard('Tablette', [484, 18, 360], [0, 380, 10]);
  await page.click('#btn-profile');
  await page.click('#profile-rabbet');
  await setInput('#profile-size', 5);
  await setInput('#profile-width', 10);
  await camera([700, 520, 700], [242, 380, 10]);
  // Bout droit : arêtes 9 (dessous) et 11 (dessus) ; bout gauche : 8 et 10.
  for (const idx of [11, 9]) await clickAt(await edgeScreen('Tablette', idx, 0.7));
  await annotate([{ sel: '#btn-profile', n: 1 }, { sel: '#profile-rabbet', n: 2 }, { sel: '#profile-size', n: 3 }, { sel: '#profile-width', n: 4 }]);
  await shot('10-feuillure-tenon');
  await clearAnnot();
  await camera([-700, 520, 700], [-242, 380, 10]);
  for (const idx of [10, 8]) await clickAt(await edgeScreen('Tablette', idx, 0.7));
  await page.click('#profile-done');
  let tab = await board('Tablette');
  const rab = (tab.profiles ?? []).filter((p) => p.type === 'rabbet').map((p) => p.edge).sort();
  if (rab.join() !== '10,11,8,9') {
    console.log(`    (feuillures obtenues au clic : ${rab.join() || 'aucune'} ; complétées directement)`);
    await patch('Tablette', { profiles: [8, 9, 10, 11].map((edge) => ({ edge, type: 'rabbet', size: 5, width: 10 })) });
    tab = await board('Tablette');
  }
  check('4 feuillures 5 × 10 (tenons de 8 × 10 mm)', (tab.profiles ?? []).filter((p) => p.type === 'rabbet' && p.size === 5 && p.width === 10).length === 4, JSON.stringify(tab.profiles));
  await ev(() => window.meuble3d.select(null));
  await showOnly(['Tablette', 'Caisson — Côté droit']);
  await ev(() => {
    const ed = window.meuble3d;
    const m = ed.viewer.boardsGroup.children.find((x) => ed.project.boards.find((b) => b.id === x.userData.boardId)?.name === 'Caisson — Côté droit');
    m.userData.savedMaterial = m.material;
    m.material = m.material.map((mat) => { const c = mat.clone(); c.transparent = true; c.opacity = 0.35; return c; });
  });
  await camera([420, 520, 330], [235, 380, 80]);
  await shot('11-tenon-detail');
  await showOnly(null);
  await ev(() => {
    for (const m of window.meuble3d.viewer.boardsGroup.children) {
      if (m.userData.savedMaterial) { m.material = m.userData.savedMaterial; delete m.userData.savedMaterial; }
    }
  });

  // ------------------------------------------------------------ 7. tiroir
  console.log('\n■ Tiroir');
  await page.click('#btn-tpl-tiroir');
  await page.waitForSelector('dialog[open]');
  await fillDialog({ largeur: 460, hauteur: 150, profondeur: 380, epaisseurCoulisse: 12.5 });
  await annotate([{ sel: 'dialog[open] .grid', n: 1 }, { sel: 'dialog[open] #tpl-epaisseurCoulisse', n: 2 }, { sel: 'dialog[open] button.primary', n: 3 }]);
  await shot('12-tiroir-dialogue');
  await page.click('dialog[open] button.primary');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  const facade = await board('Tiroir — Façade');
  const minY = await ev(() => Math.min(...window.meuble3d.project.boards.filter((b) => b.name.startsWith('Tiroir')).map((b) => b.position[1] - b.size[1] / 2)));
  await moveGroup('Tiroir', [-facade.position[0], 22 - minY, 200 - (facade.position[2] - facade.size[2] / 2)]);
  await select('Tiroir — Façade');
  await camera([900, 700, 1500], [0, 250, 0]);
  await annotate([{ sel: '#btn-tpl-tiroir', n: 1 }, { sel: '#btn-mode-translate', n: 2 }]);
  await shot('13-tiroir');
  await clearAnnot();
  check('tiroir sélectionné en entier (lié, avec ses 2 coulisses)', (await ev(() => window.meuble3d.selection.length)) === 7);
  const slides = await ev(() => window.meuble3d.project.boards.filter((b) => b.hardware === 'slide').map((b) => b.size));
  check('coulisses 12,5 × 45 × 350', JSON.stringify(slides) === '[[12.5,45,350],[12.5,45,350]]', JSON.stringify(slides));

  // ------------------------------------------------------------ 8. plateau + quart de rond
  console.log('\n■ Plateau');
  await addBoard('Plateau', [540, 22, 440], [0, 611, 10]);
  await page.click('#btn-profile');
  await page.click('#profile-round');
  await setInput('#profile-size', 6);
  await camera([800, 1100, 1300], [0, 600, 0]);
  // Dessus : arête avant (3), arêtes de côté (10, 11).
  for (const idx of [3, 10, 11]) await clickAt(await edgeScreen('Plateau', idx));
  await page.mouse.move(...Object.values(await edgeScreen('Plateau', 3, 0.3)));
  await annotate([{ sel: '#btn-profile', n: 1 }, { sel: '#profile-round', n: 2 }, { sel: '#profile-size', n: 3 }]);
  await shot('14-quart-de-rond');
  await clearAnnot();
  await page.click('#profile-done');
  const plateau = await board('Plateau');
  const rounds = (plateau.profiles ?? []).filter((p) => p.type === 'round').map((p) => p.edge).sort((a, b) => a - b);
  check('quarts de rond sur 3 arêtes du plateau', rounds.join() === '3,10,11', rounds.join());
  if (rounds.join() !== '3,10,11') await patch('Plateau', { profiles: [3, 10, 11].map((edge) => ({ edge, type: 'round', size: 6 })) });

  // ------------------------------------------------------------ 8 bis. plateau assemblé par tourillons
  console.log('\n■ Assembler le plateau');
  await select('Plateau');
  await page.click('#btn-assemble');
  await page.click('#assemble-dowel');
  await sleep(200);
  const pl = await board('Plateau');
  const plDowels = (pl.holes ?? []).filter((h) => h.joint === 'dowel');
  check('plateau percé de tourillons (dessus + 2 côtés du caisson)', plDowels.length >= 8 && plDowels.every((h) => h.side === -1 && h.axis === 1), JSON.stringify(pl.holes));
  const topHoles = (await board('Caisson — Dessus')).holes ?? [];
  check('dessus du caisson percé en vis-à-vis', topHoles.some((h) => h.joint === 'dowel' && h.axis === 1 && h.side === 1), JSON.stringify(topHoles));
  // Vue éclatée (image seulement) : plateau soulevé de 150 mm, perçages face à face visibles.
  await showOnly(['Plateau', 'Caisson — Dessus', 'Caisson — Côté gauche', 'Caisson — Côté droit', 'Fond']);
  const lift = (dy) => ev((d) => {
    const ed = window.meuble3d;
    const id = ed.project.boards.find((x) => x.name === 'Plateau').id;
    const m = ed.viewer.boardsGroup.children.find((x) => x.userData.boardId === id);
    m.position.y += d;
    for (const c of m.children) c.updateMatrixWorld?.(true);
  }, dy);
  // Plateau gardé sélectionné (panneau actif), gizmo masqué pour l'image.
  await ev(() => window.meuble3d.gizmo.attach([]));
  await lift(150);
  await camera([520, 900, 760], [0, 650, 0]);
  await annotate([{ sel: '#btn-assemble', n: 1 }, { sel: '#assemble-panel', n: 2 }, { sel: '#assemble-dowel', n: 3 }]);
  await shot('14b-assembler', { wait: 500 });
  await clearAnnot();
  await lift(-150);
  await showOnly(null);
  await page.click('#assemble-done');

  // ------------------------------------------------------------ 9. dosseret : Joindre + Charnière
  console.log('\n■ Dosseret');
  await addBoard('Dosseret', [540, 18, 80], [0, 760, 400]);
  await camera([900, 1300, 900], [0, 650, 0]);
  await page.click('#btn-join');
  await clickAt(await edgeScreen('Plateau', 1, 0.4)); // arête arrière du dessus (pièce fixe)
  await page.mouse.move(...Object.values(await edgeScreen('Dosseret', 1, 0.4)));
  await sleep(150);
  await annotate([{ sel: '#btn-join', n: 1 }]);
  await shot('15-joindre');
  await clearAnnot();
  await clickAt(await edgeScreen('Dosseret', 1, 0.4)); // arête arrière du dessus du dosseret (pièce à déplacer)
  const hingeOpen = await ev(() => !document.getElementById('hinge-panel').hidden);
  check('jonction faite, panneau Charnière ouvert', hingeOpen);
  let dos = await board('Dosseret');
  check('dosseret collé sur l\'arête arrière du plateau', Math.abs(dos.position[2] - (-210 + 40)) < 0.01 && Math.abs(dos.position[1] - (622 - 9)) < 0.01, JSON.stringify(dos.position));
  await page.click('#hinge-m90');
  await sleep(150);
  const box = () => ev(() => {
    const b = window.meuble3d.project.boards.find((x) => x.name === 'Dosseret');
    return { y: b.position[1], z: b.position[2], rot: b.rotation };
  });
  let bx = await box();
  if (Math.abs(bx.y - 662) > 0.5) { await page.click('#hinge-p90'); await page.click('#hinge-p90'); bx = await box(); }
  check('dosseret relevé sur le plateau (centre y 662, z −201)', Math.abs(bx.y - 662) < 0.5 && Math.abs(bx.z + 201) < 0.5, JSON.stringify(bx));
  await camera([900, 1100, 1100], [0, 650, -100]);
  await annotate([{ sel: '#hinge-panel', n: 1 }, { sel: '#hinge-m90', n: 2 }]);
  await shot('16-charniere');
  await clearAnnot();
  await page.click('#hinge-done');

  // ------------------------------------------------------------ 10. pieds
  console.log('\n■ Pieds');
  await select('Caisson — Côté gauche');
  await page.click('#btn-tpl-pieds');
  await page.waitForSelector('dialog[open]');
  await fillDialog({ hauteur: 160, diametreHaut: 45, diametreBas: 28, retrait: 25 });
  await annotate([{ sel: 'dialog[open] .grid', n: 1 }, { sel: 'dialog[open] button.primary', n: 2 }]);
  await shot('17-pieds-dialogue');
  await page.click('dialog[open] button.primary');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  const legs = (await boardNames()).filter((n) => n.startsWith('Pied'));
  check('4 pieds coniques', legs.length === 4, legs.join());
  const lifted = await board('Caisson — Dessous');
  check('meuble surélevé de 160 mm', Math.abs(lifted.position[1] - (9 + 160)) < 0.01, JSON.stringify(lifted.position));

  // ------------------------------------------------------------ 11. matériaux
  console.log('\n■ Matériaux');
  await page.click('#tab-btn-materials');
  for (const file of [ZIP, WALNUT]) {
    const n0 = await ev(() => window.meuble3d.library.materials.length);
    const [chooser] = await Promise.all([page.waitForFileChooser({ timeout: 5000 }), page.click('#btn-import-material')]);
    await chooser.accept([file]);
    await page.waitForFunction((n) => window.meuble3d.library.materials.length > n, { timeout: 20000 }, n0);
    await page.waitForFunction(() => document.querySelector('.mat-busy')?.hidden ?? true, { timeout: 20000 });
  }
  const mats = await ev(() => window.meuble3d.library.materials.map((m) => ({ id: m.id, name: m.name })));
  const wood = mats.find((m) => m.name === 'Wood900');
  const walnut = mats.find((m) => m.name === 'noyer-teinte');
  check('2 matériaux importés', !!wood && !!walnut, JSON.stringify(mats));
  await page.click(`#mat-grid [data-id="${wood.id}"]`);
  await page.click('[data-apply="main-all"]');
  await page.click('[data-apply="edge-all"]');
  await ev(() => {
    const ed = window.meuble3d;
    ed.selection = ed.project.boards.filter((b) => b.name === 'Plateau' || b.name === 'Dosseret' || b.name === 'Tiroir — Façade').map((b) => b.id);
    ed.refresh();
  });
  await page.click(`#mat-grid [data-id="${walnut.id}"]`);
  await page.click('[data-apply="main-selection"]');
  await page.click('[data-apply="edge-selection"]');
  await ev(() => window.meuble3d.resolver.idle());
  await camera([1000, 1100, 1500], [0, 450, 0]);
  await annotate([{ sel: '#tab-btn-materials', n: 1 }, { sel: '#btn-import-material', n: 2 }, { sel: '#mat-grid', n: 3, pad: 0 }, { sel: '.apply', n: 4 }]);
  await shot('18-materiaux', { wait: 1200 });
  await clearAnnot();
  await page.click('#tab-btn-props');

  // ------------------------------------------------------------ 12. liste de découpe
  console.log('\n■ Liste de découpe');
  await page.click('#btn-file-menu');
  await annotate([{ sel: '#btn-file-menu', n: 1 }, { sel: '#menu-csv', n: 2 }, { sel: '#menu-png', n: 3 }, { sel: '#menu-glb', n: 4 }, { sel: '#menu-save', n: 5 }]);
  await shot('19-menu-fichier', { clip: { x: 0, y: 0, width: 700, height: 420 } });
  await clearAnnot();
  await page.click('#menu-csv');
  await page.waitForSelector('dialog[open]');
  const hardware = await ev(() => [...document.querySelectorAll('#cutlist-hardware li')].map((l) => l.textContent));
  check('liste de découpe : quincaillerie (tourillons)', hardware.some((t) => /tourillons Ø8/.test(t)), JSON.stringify(hardware));
  await ev(() => document.querySelector('#cutlist-hardware')?.scrollIntoView());
  await shot('20-liste-decoupe');
  await page.click('dialog[open] button:not(.primary)');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));

  // ------------------------------------------------------------ 13. résultat
  console.log('\n■ Résultat');
  await ev(() => { window.meuble3d.select(null); });
  await camera([1100, 1100, 1500], [0, 450, 0]);
  await shot('21-resultat', { wait: 800 });
  await camera([-900, 900, -1300], [0, 450, 0]);
  await shot('22-resultat-arriere', { wait: 800 });
  await ev(() => window.meuble3d.setView('face'));
  await sleep(300);
  await annotate([{ sel: '.view-buttons [data-view="face"]', n: 1 }]);
  await shot('23-vue-face', { wait: 500 });
  await clearAnnot();
  await ev(() => window.meuble3d.setView('orbit'));

  // ------------------------------------------------------------ 14. aller plus loin : porte et abattant
  console.log('\n■ Porte et abattant');
  const newCarcass = async (values) => {
    await ev(() => window.meuble3d.select(null));
    await page.click('#btn-tpl-caisson');
    await page.waitForSelector('dialog[open]');
    await fillDialog(values);
    await page.click('dialog[open] button.primary');
    await page.waitForFunction(() => !document.querySelector('dialog[open]'));
    return ev(() => {
      const ed = window.meuble3d;
      const sel = ed.project.boards.filter((b) => ed.selection.includes(b.id));
      return sel.reduce((x, b) => x + b.position[0], 0) / sel.length;
    });
  };
  const cx1 = await newCarcass({ largeur: 500, hauteur: 700, profondeur: 400, epaisseur: 18, fond: true, assemblage: 'dowel' });
  await page.click('#btn-tpl-porte');
  await page.waitForSelector('dialog[open]');
  await fillDialog({ type: 'hinged', pose: 'applique', nombre: '1', cote: 'gauche', poignee: 'oui', epaisseur: 18, jeu: 2 });
  await camera([cx1 + 900, 1000, 1500], [cx1, 350, 0]);
  await annotate([{ sel: '#btn-tpl-porte', n: 1 }, { sel: 'dialog[open] .grid', n: 2 }, { sel: 'dialog[open] button.primary', n: 3 }]);
  await shot('24-porte-dialogue');
  await clearAnnot();
  await page.click('dialog[open] button.primary');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  const door = await ev(() => JSON.parse(JSON.stringify(window.meuble3d.project.boards.find((b) => b.door?.kind === 'hinged'))));
  check('porte en applique 498 × 698, 2 charnières', door?.size[0] === 498 && door.size[1] === 698 && door.holes.filter((h) => h.joint === 'hinge').length === 2, JSON.stringify(door?.size));
  check('poignée posée (barre + 2 pieds)', (await ev((id) => window.meuble3d.project.boards.filter((b) => b.fixedTo === id).length, door?.id)) === 3);
  await page.click('.door-section .button-row button:last-child');
  await sleep(200);
  check('porte ouverte à 90°', (await ev(() => window.meuble3d.project.boards.find((b) => b.door?.kind === 'hinged').door.angle)) === 90);
  await camera([cx1 + 700, 900, 1300], [cx1 - 100, 350, 150]);
  await propsSection('Ouverture');
  await annotate([{ sel: '.door-section', n: 1 }]);
  await shot('25-porte-ouverte', { wait: 500 });
  await clearAnnot();

  const cx2 = await newCarcass({ largeur: 600, hauteur: 400, profondeur: 350, epaisseur: 18, fond: true, assemblage: 'dowel' });
  await page.click('#btn-tpl-porte');
  await page.waitForSelector('dialog[open]');
  await fillDialog({ type: 'flap', pose: 'applique', verins: '2', epaisseur: 18, jeu: 2 });
  await page.click('dialog[open] button.primary');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  const flapId = await ev(() => window.meuble3d.project.boards.find((b) => b.door?.kind === 'flap').id);
  await ev((id) => window.meuble3d.setDoorOpening(id, 80), flapId);
  const pist = await ev((id) => window.meuble3d.project.boards.filter((b) => b.piston?.door === id).length, flapId);
  check('abattant ouvert à 80°, 2 vérins', pist === 2);
  await camera([cx2 + 800, 800, 1100], [cx2, 250, 100]);
  await propsSection('Ouverture');
  await annotate([{ sel: '#btn-tpl-porte', n: 1 }, { sel: '.door-section', n: 2 }]);
  await shot('26-abattant', { wait: 500 });
  await clearAnnot();

  check('aucune erreur dans la console', errors.length === 0, errors.join(' | '));
}

try {
  await run();
} catch (e) {
  failures++;
  console.error(e);
} finally {
  if (browser) await browser.close();
  stopServer();
}
console.log(failures ? `\n${failures} vérification(s) en échec.` : '\nToutes les vérifications sont passées.');
process.exit(failures ? 1 : 0);
