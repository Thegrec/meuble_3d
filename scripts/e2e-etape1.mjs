// Tests de bout en bout de l'étape 1 (Chrome headless + puppeteer-core), par de vraies interactions.
// Usage : node scripts/e2e-etape1.mjs            (construit, lance vite preview sur 127.0.0.1:4310, teste, arrête)
//         SKIP_BUILD=1 node scripts/e2e-etape1.mjs (réutilise dist/)
//         STRICT=1 node scripts/e2e-etape1.mjs     (les bugs connus font aussi échouer le script)
//         URL=http://127.0.0.1:4199 node scripts/e2e-etape1.mjs (serveur déjà lancé : ni build ni preview)
// Code de sortie : 0 si tout passe, 1 sinon. Un récapitulatif est affiché à la fin. Durée : ~3 min (rendu SwiftShader).
import puppeteer from 'puppeteer-core';
import { spawn, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4310;
const STRICT = process.env.STRICT === '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ résultats
const results = []; // { name, status: 'ok' | 'échec' | 'bug connu', detail }
let section = '';
function check(name, cond, detail = '') {
  results.push({ name: `${section} › ${name}`, status: cond ? 'ok' : 'échec', detail: cond ? '' : String(detail) });
  console.log(`${cond ? '  ✓' : '  ✗'} ${name}${cond ? '' : `  — ${detail}`}`);
}
/** Vérification qui révèle un bug connu (documenté) : n'échoue qu'en mode STRICT. */
function knownBug(name, condOk, detail = '') {
  if (condOk) return check(`${name} (bug corrigé ?)`, true);
  results.push({ name: `${section} › ${name}`, status: 'bug connu', detail: String(detail) });
  console.log(`  ! BUG CONNU : ${name} — ${detail}`);
}
function begin(title) {
  section = title;
  console.log(`\n■ ${title}`);
}

// ------------------------------------------------------------------ serveur
let server = null;
async function isUp(url) {
  try { const r = await fetch(url); return r.ok; } catch { return false; }
}
async function startServer() {
  if (process.env.URL) return process.env.URL;
  const url = `http://127.0.0.1:${PORT}/`;
  if (await isUp(url)) throw new Error(`Le port ${PORT} est déjà occupé.`);
  if (process.env.SKIP_BUILD !== '1') {
    console.log('Construction (npm run build)…');
    execSync('npm run build', { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
  }
  server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
    cwd: ROOT, detached: true, stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    if (await isUp(url)) return url;
    await sleep(200);
  }
  throw new Error('vite preview ne répond pas.');
}
function stopServer() {
  if (server && server.exitCode === null) {
    try { process.kill(-server.pid, 'SIGTERM'); } catch { /* déjà arrêté */ }
  }
  server = null;
}
process.on('SIGINT', () => { stopServer(); process.exit(130); });

// ------------------------------------------------------------------ scénario
let browser = null;
const consoleErrors = [];
const consoleWarnings = [];

async function run() {
  const url = await startServer();
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME ?? '/usr/bin/google-chrome',
    headless: 'new',
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--no-proxy-server', '--window-size=1280,720'],
    defaultViewport: { width: 1280, height: 720 },
  });
  const page = await browser.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
    else if (m.type() === 'warn' || m.type() === 'warning') consoleWarnings.push(m.text());
  });
  page.on('pageerror', (e) => consoleErrors.push(`[pageerror] ${e.message}`));
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.meuble3d, { timeout: 15000 });

  // --- utilitaires liés à la page
  const state = () => page.evaluate(() => {
    const ed = window.meuble3d;
    return {
      n: ed.project.boards.length,
      names: ed.project.boards.map((b) => b.name),
      ids: ed.project.boards.map((b) => b.id),
      sel: [...ed.selection],
      selNames: ed.selectedBoards().map((b) => b.name),
      past: ed.history.past.length,
      future: ed.history.future.length,
      listCount: document.querySelectorAll('#board-list li[data-id]').length,
      listSelected: document.querySelectorAll('#board-list li.selected').length,
      countText: document.getElementById('board-count').textContent,
      status: document.getElementById('status').textContent,
      statusError: document.getElementById('status').classList.contains('error'),
      undoDisabled: document.getElementById('btn-undo').disabled,
      redoDisabled: document.getElementById('btn-redo').disabled,
      dupDisabled: document.getElementById('btn-duplicate').disabled,
      delDisabled: document.getElementById('btn-delete').disabled,
      propsText: document.getElementById('properties').textContent,
    };
  });
  const board = (name) => page.evaluate((n) => {
    const b = window.meuble3d.project.boards.find((x) => x.name === n);
    return b ? JSON.parse(JSON.stringify(b)) : null;
  }, name);
  const boardById = (id) => page.evaluate((i) => {
    const b = window.meuble3d.project.boards.find((x) => x.id === i);
    return b ? JSON.parse(JSON.stringify(b)) : null;
  }, id);
  const settle = () => sleep(80);
  /** Quitte tout champ de saisie (pour que les raccourcis clavier soient pris en compte). */
  const blurAll = async () => {
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    await settle();
  };
  const shortcut = async (key, { shift = false } = {}) => {
    await page.keyboard.down('Control');
    if (shift) await page.keyboard.down('Shift');
    await page.keyboard.press(key);
    if (shift) await page.keyboard.up('Shift');
    await page.keyboard.up('Control');
    await settle();
  };
  const press = async (key) => { await page.keyboard.press(key); await settle(); };
  const click = async (sel) => { await page.click(sel); await settle(); };
  /** Saisie dans le n-ième champ du panneau Propriétés (0 = nom, 1..3 = taille, 4..6 = position, 7..9 = rotation). */
  const typeProp = async (index, text) => {
    const inputs = await page.$$('#properties input');
    if (!inputs[index]) throw new Error(`Champ de propriété ${index} introuvable`);
    await inputs[index].click({ clickCount: 3 });
    await page.keyboard.press('End');
    await page.keyboard.down('Shift');
    await page.keyboard.press('Home');
    await page.keyboard.up('Shift');
    if (text === '') await page.keyboard.press('Backspace');
    else await page.keyboard.type(text);
    await page.keyboard.press('Enter');
    await settle();
  };
  const propValue = (index) => page.$$eval('#properties input', (els, i) => els[i]?.value, index);
  /** Remplit un champ du dialogue de gabarit. */
  const typeTpl = async (key, text) => {
    const sel = `dialog[open] #tpl-${key}`;
    await page.click(sel, { clickCount: 3 });
    await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
    await page.keyboard.type(text);
  };
  const openTpl = async (kind) => {
    await click(`#btn-tpl-${kind}`);
    await page.waitForSelector('dialog[open]', { timeout: 3000 });
  };
  const submitTpl = async () => { await page.click('dialog[open] button.primary'); await settle(); };
  const dialogOpen = () => page.evaluate(() => !!document.querySelector('dialog[open]'));
  const dialogError = () => page.evaluate(() => document.querySelector('dialog[open] .error')?.textContent ?? null);
  /** Point écran (pixels page) du dessus d'une planche dans la vue courante. */
  const screenPointOf = (id, face = 'top', fx = 0) => page.evaluate((i, f, ox) => {
    const ed = window.meuble3d;
    const mesh = ed.viewer.boardsGroup.children.find((m) => m.userData.boardId === i);
    const b = ed.project.boards.find((x) => x.id === i);
    const p = mesh.position.clone();
    if (f === 'top') p.y += b.size[1] / 2;
    if (f === 'front') p.z += b.size[2] / 2;
    p.x += ox * b.size[0];
    p.project(ed.viewer.camera);
    const r = ed.viewer.canvas.getBoundingClientRect();
    return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
  }, id, face, fx);
  /** Point de la vue sans planche ni gizmo, et non recouvert par un bouton. */
  const emptyPoint = () => page.evaluate(() => {
    const ed = window.meuble3d;
    const r = ed.viewer.canvas.getBoundingClientRect();
    const cands = [[0.04, 0.5], [0.96, 0.5], [0.04, 0.2], [0.96, 0.85], [0.5, 0.97]];
    for (const [fx, fy] of cands) {
      const x = r.left + fx * r.width, y = r.top + fy * r.height;
      if (document.elementFromPoint(x, y) === ed.viewer.canvas) return { x, y };
    }
    return { x: r.left + 5, y: r.top + r.height / 2 };
  });
  const clickAt = async (pt, { shift = false } = {}) => {
    await page.mouse.move(pt.x - 2, pt.y - 2);
    await page.mouse.move(pt.x, pt.y);
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.click(pt.x, pt.y);
    if (shift) await page.keyboard.up('Shift');
    await sleep(120);
  };
  /** Remplit un champ (y compris <input type=number>, où le triple-clic ne sélectionne pas). */
  const fillNumber = async (sel, text) => {
    await page.click(sel);
    await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
    await page.keyboard.press('Backspace');
    await page.keyboard.type(text);
  };
  const frame = async () => { await click('#btn-frame'); await sleep(250); };

  // ================================================================ 1. état initial
  begin('État initial');
  let s = await state();
  check('aucune planche au démarrage', s.n === 0 && s.countText === '0', JSON.stringify(s));
  check('liste vide avec message', (await page.$eval('#board-list', (e) => e.textContent)).includes('Aucune planche'));
  check('Dupliquer / Supprimer / Annuler / Rétablir désactivés', s.dupDisabled && s.delDisabled && s.undoDisabled && s.redoDisabled, JSON.stringify(s));
  check('barre d\'état « Prêt. »', s.status === 'Prêt.', s.status);
  check('canvas WebGL présent', await page.evaluate(() => !!document.querySelector('#viewport canvas')));

  // ================================================================ 2. ajouter / dupliquer / supprimer
  begin('Ajouter / dupliquer / supprimer');
  await click('#btn-add');
  s = await state();
  check('« + Planche » ajoute une planche', s.n === 1 && s.names[0] === 'Planche 1', JSON.stringify(s.names));
  check('la nouvelle planche est sélectionnée', s.sel.length === 1 && s.sel[0] === s.ids[0] && s.listSelected === 1);
  check('compteur et liste à jour', s.countText === '1' && s.listCount === 1, `${s.countText}/${s.listCount}`);
  check('message de statut', s.status.includes('« Planche 1 » ajoutée'), s.status);
  check('Annuler activé, Dupliquer/Supprimer activés', !s.undoDisabled && !s.dupDisabled && !s.delDisabled);
  const p1 = await board('Planche 1');
  check('dimensions par défaut 600×18×300, posée au sol', JSON.stringify(p1.size) === '[600,18,300]' && p1.position[1] === 9, JSON.stringify(p1));

  await click('#btn-add');
  const p2 = await board('Planche 2');
  check('2e planche posée à droite (écart 100 mm)', p2 && Math.abs((p2.position[0] - 300) - (p1.position[0] + 300) - 100) < 1e-6, JSON.stringify(p2?.position));

  await click('#btn-duplicate');
  s = await state();
  check('« Dupliquer » crée une copie sélectionnée', s.n === 3 && s.selNames[0] === 'Planche 2 (copie)', JSON.stringify(s.selNames));
  const cp = await board('Planche 2 (copie)');
  check('la copie a les mêmes dimensions et un id distinct', JSON.stringify(cp.size) === JSON.stringify(p2.size) && cp.id !== p2.id);
  check('la copie est décalée en X (largeur + 50 mm)', Math.abs(cp.position[0] - p2.position[0] - 650) < 1e-6, `${cp.position[0]} vs ${p2.position[0]}`);

  await blurAll();
  await shortcut('d');
  s = await state();
  check('Ctrl+D duplique', s.n === 4 && s.selNames[0] === 'Planche 2 (copie) (copie)', JSON.stringify(s.names));

  await click('#btn-delete');
  s = await state();
  check('« Supprimer » retire la sélection', s.n === 3 && !s.names.includes('Planche 2 (copie) (copie)'));
  check('plus rien de sélectionné → Supprimer désactivé', s.sel.length === 0 && s.delDisabled && s.dupDisabled);
  check('statut de suppression', s.status.includes('1 planche(s) supprimée(s)'), s.status);

  await page.click('#board-list li[data-id]:nth-child(3)');
  await settle();
  await blurAll();
  await press('Delete');
  s = await state();
  check('touche Suppr supprime la planche sélectionnée', s.n === 2 && JSON.stringify(s.names) === '["Planche 1","Planche 2"]', JSON.stringify(s.names));
  await press('Delete');
  check('Suppr sans sélection : sans effet', (await state()).n === 2);

  // Nom par défaut après suppression (doublon possible).
  await page.click('#board-list li[data-id]:nth-child(1)');
  await settle(); await blurAll(); await press('Delete');
  await click('#btn-add');
  s = await state();
  knownBug('nom de planche unique après suppression puis ajout', new Set(s.names).size === s.names.length,
    `noms obtenus : ${JSON.stringify(s.names)} (Editor.addBoard nomme « Planche N » avec N = nombre de planches + 1)`);
  await shortcut('z'); // retire l'ajout
  await shortcut('z'); // restaure Planche 1
  s = await state();
  check('Ctrl+Z ×2 revient à Planche 1 + Planche 2', JSON.stringify(s.names) === '["Planche 1","Planche 2"]', JSON.stringify(s.names));

  // ================================================================ 3. sélection (liste)
  begin('Sélection : liste');
  const ids = (await state()).ids;
  const pastBeforeSel = (await state()).past;
  await page.click(`#board-list li[data-id="${ids[0]}"]`); await settle();
  s = await state();
  check('clic dans la liste sélectionne', JSON.stringify(s.sel) === JSON.stringify([ids[0]]) && s.listSelected === 1);
  check('panneau Propriétés affiché pour une planche (10 champs de géométrie + section Matériau)', (await page.$$('#properties input')).length >= 10 && !!(await page.$('#prop-material')));
  await page.keyboard.down('Shift');
  await page.click(`#board-list li[data-id="${ids[1]}"]`);
  await page.keyboard.up('Shift'); await settle();
  s = await state();
  check('Maj+clic ajoute à la sélection', s.sel.length === 2 && s.listSelected === 2, JSON.stringify(s.sel));
  check('Propriétés : « 2 planches sélectionnées »', s.propsText.includes('2 planches sélectionnées'), s.propsText);
  await page.keyboard.down('Shift');
  await page.click(`#board-list li[data-id="${ids[0]}"]`);
  await page.keyboard.up('Shift'); await settle();
  s = await state();
  check('Maj+clic sur une planche sélectionnée la retire', JSON.stringify(s.sel) === JSON.stringify([ids[1]]), JSON.stringify(s.sel));
  await blurAll();
  await shortcut('a');
  s = await state();
  check('Ctrl+A sélectionne tout', s.sel.length === 2);
  await press('Escape');
  s = await state();
  check('Échap vide la sélection', s.sel.length === 0 && s.propsText.includes('Aucune planche sélectionnée'));
  check('la sélection ne crée pas d\'entrée d\'historique', s.past === pastBeforeSel, `past=${pastBeforeSel} → ${s.past}`);

  // ================================================================ 4. sélection (vue 3D)
  begin('Sélection : clic dans la vue 3D');
  await frame();
  let pt = await screenPointOf(ids[0]);
  await clickAt(pt);
  s = await state();
  check('clic sur une planche la sélectionne', JSON.stringify(s.sel) === JSON.stringify([ids[0]]), `sel=${JSON.stringify(s.selNames)} pt=${JSON.stringify(pt)}`);
  pt = await screenPointOf(ids[1]);
  await clickAt(pt, { shift: true });
  s = await state();
  check('Maj+clic sur une autre planche l\'ajoute', s.sel.length === 2 && s.sel[1] === ids[1], JSON.stringify(s.selNames));
  await clickAt(pt, { shift: true });
  s = await state();
  knownBug('Maj+clic au centre de la planche principale la retire', JSON.stringify(s.sel) === JSON.stringify([ids[0]]),
    `sélection inchangée ${JSON.stringify(s.selNames)} : la poignée centrale « XYZ » du gizmo recouvre le centre de la planche principale et editor.ts (bindViewport, onGizmo) ignore le clic`);
  // Clic hors des poignées du gizmo (côté -X de la planche).
  await clickAt(await screenPointOf(ids[1], 'top', -0.35), { shift: true });
  s = await state();
  check('Maj+clic (hors poignées du gizmo) la rajoute', s.sel.length === 2 && s.sel[1] === ids[1], JSON.stringify(s.selNames));
  await clickAt(await screenPointOf(ids[1], 'top', -0.35), { shift: true });
  s = await state();
  check('Maj+clic (hors poignées du gizmo) de nouveau la retire', JSON.stringify(s.sel) === JSON.stringify([ids[0]]), JSON.stringify(s.selNames));
  await clickAt(await emptyPoint(), { shift: true });
  s = await state();
  check('Maj+clic dans le vide conserve la sélection', s.sel.length === 1, JSON.stringify(s.selNames));
  await clickAt(await emptyPoint());
  s = await state();
  check('clic dans le vide désélectionne', s.sel.length === 0, JSON.stringify(s.selNames));
  // Un glisser (orbite) ne doit pas changer la sélection.
  await page.click(`#board-list li[data-id="${ids[0]}"]`); await settle();
  const e0 = await emptyPoint();
  await page.mouse.move(e0.x, e0.y); await page.mouse.down();
  await page.mouse.move(e0.x + 40, e0.y + 10, { steps: 5 }); await page.mouse.up(); await sleep(150);
  s = await state();
  check('un glisser dans la vue (orbite) ne désélectionne pas', s.sel.length === 1, JSON.stringify(s.selNames));

  // ================================================================ 5. saisie numérique
  begin('Saisie numérique (panneau Propriétés)');
  await page.click(`#board-list li[data-id="${ids[0]}"]`); await settle();
  let past0 = (await state()).past;
  await typeProp(1, '450,5');
  let b = await boardById(ids[0]);
  check('largeur « 450,5 » (virgule) acceptée', b.size[0] === 450.5, JSON.stringify(b.size));
  check('une entrée d\'historique par validation', (await state()).past === past0 + 1);
  check('la liste affiche les nouvelles dimensions', (await page.$eval(`#board-list li[data-id="${ids[0]}"] .dims`, (e) => e.textContent)) === '450.5×18×300');
  await typeProp(5, '125.25');
  b = await boardById(ids[0]);
  check('position Y « 125.25 » (point) acceptée', b.position[1] === 125.25, JSON.stringify(b.position));
  await typeProp(4, '-1 200');
  b = await boardById(ids[0]);
  check('position X négative avec espace « -1 200 »', b.position[0] === -1200, JSON.stringify(b.position));
  await typeProp(9, '45');
  b = await boardById(ids[0]);
  check('rotation Z = 45°', b.rotation[2] === 45, JSON.stringify(b.rotation));
  await typeProp(9, '0');
  await typeProp(0, 'Étagère haute');
  b = await boardById(ids[0]);
  check('renommage par le champ Nom', b.name === 'Étagère haute', b.name);
  check('le nom est répercuté dans la liste', (await page.$eval(`#board-list li[data-id="${ids[0]}"] .name`, (e) => e.textContent)) === 'Étagère haute');

  past0 = (await state()).past;
  await typeProp(2, 'abc');
  s = await state(); b = await boardById(ids[0]);
  check('hauteur « abc » refusée', b.size[1] === 18, JSON.stringify(b.size));
  check('message d\'erreur en rouge dans la barre d\'état', s.statusError && s.status.includes('Dimension invalide'), s.status);
  check('aucune entrée d\'historique pour une saisie invalide', s.past === past0);
  await typeProp(2, '0');
  check('hauteur 0 refusée', (await boardById(ids[0])).size[1] === 18);
  await typeProp(2, '-5');
  check('hauteur négative refusée', (await boardById(ids[0])).size[1] === 18);
  await typeProp(6, 'douze');
  s = await state();
  check('position « douze » refusée avec message', (await boardById(ids[0])).position[2] === 0 && s.status.includes('Valeur invalide'), s.status);

  // Champ resté invalide puis saisie dans un autre champ.
  await typeProp(2, 'abc');
  await typeProp(3, '250');
  b = await boardById(ids[0]);
  knownBug('après une saisie invalide, la saisie suivante dans un autre champ est appliquée', b.size[2] === 250,
    `profondeur restée à ${b.size[2]} sans message (le champ Hauteur garde « ${await propValue(2)} » et commitVec abandonne en silence : properties.ts, commitVec, test « current.some(!isFinite) »)`);
  check('le champ invalide reprend la valeur du modèle', (await propValue(2)) === '18', await propValue(2));
  // Rétablir un état propre du panneau : resélection.
  await press('Escape'); await blurAll(); await press('Escape');
  await page.click(`#board-list li[data-id="${ids[0]}"]`); await settle();
  check('après resélection, le champ Hauteur affiche la vraie valeur', (await propValue(2)) === '18', await propValue(2));

  // Champ vide.
  const posXBefore = (await boardById(ids[0])).position[0];
  await typeProp(4, '');
  b = await boardById(ids[0]);
  knownBug('vider le champ Position X est refusé (pas de déplacement à 0)', b.position[0] === posXBefore,
    `position X passée de ${posXBefore} à ${b.position[0]} (parseNumber('') renvoie 0 : dom.ts parseNumber)`);
  await typeProp(1, '');
  check('vider le champ Largeur est refusé (0 n\'est pas une dimension)', (await boardById(ids[0])).size[0] === 450.5);

  // Perte de précision sur les autres axes.
  await page.evaluate((i) => window.meuble3d.updateBoard(i, { position: [10.123, 9, 0] }), ids[0]);
  await settle();
  await page.click(`#board-list li[data-id="${ids[1]}"]`); await settle();
  await page.click(`#board-list li[data-id="${ids[0]}"]`); await settle();
  await typeProp(6, '5');
  b = await boardById(ids[0]);
  knownBug('modifier Z ne modifie pas X (précision conservée)', b.position[0] === 10.123,
    `X = ${b.position[0]} au lieu de 10.123 : properties.ts commitVec relit les champs arrondis à 2 décimales`);

  // Ctrl+Z dans un champ : ne doit pas annuler le projet.
  past0 = (await state()).past;
  const inputs = await page.$$('#properties input');
  await inputs[1].click();
  await shortcut('z');
  check('Ctrl+Z dans un champ de saisie n\'annule pas le projet', (await state()).past === past0);
  await blurAll();
  await press('Escape');

  // ================================================================ 6. annuler / rétablir
  begin('Annuler / rétablir (Ctrl+Z / Ctrl+Y)');
  await page.click(`#board-list li[data-id="${ids[1]}"]`); await settle();
  await typeProp(1, '700');
  await typeProp(1, '800');
  await blurAll();
  check('largeur 800', (await boardById(ids[1])).size[0] === 800);
  await shortcut('z');
  check('Ctrl+Z revient à 700', (await boardById(ids[1])).size[0] === 700, (await boardById(ids[1])).size[0]);
  s = await state();
  check('statut « Annulé. » et Rétablir activé', s.status === 'Annulé.' && !s.redoDisabled, s.status);
  check('les champs Propriétés suivent l\'annulation', (await propValue(1)) === '700', await propValue(1));
  await shortcut('z');
  check('Ctrl+Z revient à 600', (await boardById(ids[1])).size[0] === 600);
  await shortcut('y');
  check('Ctrl+Y rétablit 700', (await boardById(ids[1])).size[0] === 700);
  check('statut « Rétabli. »', (await state()).status === 'Rétabli.');
  await shortcut('z', { shift: true });
  check('Ctrl+Maj+Z rétablit 800', (await boardById(ids[1])).size[0] === 800);
  await shortcut('y');
  check('Ctrl+Y sans futur : sans effet', (await boardById(ids[1])).size[0] === 800 && (await state()).redoDisabled);
  await shortcut('z');
  await click('#btn-add');
  s = await state();
  check('nouvelle action après annulation : Rétablir désactivé', s.redoDisabled && s.future === 0, JSON.stringify({ r: s.redoDisabled, f: s.future }));
  await click('#btn-undo');
  check('bouton « Annuler » retire la planche ajoutée', (await state()).n === 2);
  await click('#btn-redo');
  check('bouton « Rétablir » la remet', (await state()).n === 3);
  await click('#btn-undo');
  // Tout annuler jusqu'au début.
  for (let i = 0; i < 60 && !(await state()).undoDisabled; i++) await shortcut('z');
  s = await state();
  check('tout annuler revient au projet vide', s.n === 0 && s.undoDisabled, `n=${s.n}`);
  for (let i = 0; i < 60 && !(await state()).redoDisabled; i++) await shortcut('y');
  s = await state();
  check('tout rétablir revient au dernier état (avec la planche ajoutée puis annulée)', s.n === 3 && s.redoDisabled && (await boardById(ids[1])).size[0] === 700, `n=${s.n}`);

  await shortcut('z');
  check('retour à 2 planches', (await state()).n === 2);

  // ================================================================ 7. gabarits
  begin('Gabarits');
  const nBefore = (await state()).n;
  await openTpl('caisson');
  check('le dialogue Caisson s\'ouvre', (await page.$eval('dialog[open] h3', (e) => e.textContent)) === 'Gabarit : Caisson');
  await blurAll();
  await press('Delete');
  check('raccourcis clavier inactifs pendant le dialogue', (await state()).n === nBefore);
  // la touche Suppr a pu fermer le focus : on rouvre proprement si besoin
  if (!(await dialogOpen())) await openTpl('caisson');
  await submitTpl();
  s = await state();
  check('Caisson par défaut : 5 planches insérées et sélectionnées', s.n === nBefore + 5 && s.sel.length === 5, `n=${s.n} sel=${s.sel.length}`);
  check('dialogue fermé', !(await dialogOpen()));
  check('statut « Caisson inséré (5 planches). »', s.status.includes('Caisson inséré (5 planches)'), s.status);
  const bounds = (names) => page.evaluate((ns) => {
    const bs = window.meuble3d.project.boards.filter((b) => ns.includes(b.name));
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const b of bs) for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], b.position[i] - b.size[i] / 2);
      max[i] = Math.max(max[i], b.position[i] + b.size[i] / 2);
    }
    return { size: max.map((v, i) => +(v - min[i]).toFixed(3)), minY: min[1], count: bs.length };
  }, names);
  let bb = await bounds(s.selNames);
  check('encombrement 600×720×560 posé au sol', JSON.stringify(bb.size) === '[600,720,560]' && bb.minY === 0, JSON.stringify(bb));
  await shortcut('z');
  check('un seul Ctrl+Z retire tout le caisson', (await state()).n === nBefore);

  // Valeurs invalides.
  await openTpl('etagere');
  await typeTpl('largeur', 'abc');
  await submitTpl();
  check('largeur « abc » : erreur « nombre invalide », dialogue ouvert', (await dialogOpen()) && (await dialogError()) === '« Largeur (L) » : nombre invalide.', await dialogError());
  await typeTpl('largeur', '0');
  await submitTpl();
  check('largeur 0 : erreur explicite', (await dialogError()) === 'La largeur doit être un nombre strictement positif.', await dialogError());
  await typeTpl('largeur', '-800');
  await submitTpl();
  check('largeur négative : refusée', (await dialogOpen()) && (await dialogError())?.includes('strictement positif'), await dialogError());
  await typeTpl('largeur', '800,5');
  await typeTpl('tablettes', '60');
  await submitTpl();
  check('60 tablettes : refusé', (await dialogError()) === 'Le nombre de tablettes doit être compris entre 0 et 50.', await dialogError());
  await typeTpl('tablettes', '3');
  await typeTpl('hauteur', '80');
  await submitTpl();
  check('hauteur insuffisante : refusée', (await dialogError()) === 'La hauteur est insuffisante pour ce nombre de tablettes.', await dialogError());
  check('aucune planche insérée pendant les erreurs', (await state()).n === nBefore);
  await typeTpl('hauteur', '1200');
  await page.keyboard.press('Enter'); // Entrée valide le formulaire
  await settle();
  s = await state();
  check('Entrée valide : étagère 3 tablettes = 7 planches', !(await dialogOpen()) && s.n === nBefore + 7, `n=${s.n}`);
  bb = await bounds(s.selNames);
  check('largeur décimale « 800,5 » respectée', JSON.stringify(bb.size) === '[800.5,1200,300]', JSON.stringify(bb));
  const etagereMinX = await page.evaluate((ns) => Math.min(...window.meuble3d.project.boards.filter((b) => ns.includes(b.name)).map((b) => b.position[0] - b.size[0] / 2)), s.selNames);
  const othersMaxX = await page.evaluate((ns) => Math.max(...window.meuble3d.project.boards.filter((b) => !ns.includes(b.name)).map((b) => b.position[0] + b.size[0] / 2)), s.selNames);
  check('le gabarit est posé à droite du contenu existant (+100 mm)', Math.abs(etagereMinX - othersMaxX - 100) < 1e-6, `${etagereMinX} vs ${othersMaxX}`);

  await openTpl('etagere');
  check('le dialogue reprend les dernières valeurs saisies', (await page.$eval('dialog[open] #tpl-largeur', (e) => e.value)) === '800.5', await page.$eval('dialog[open] #tpl-largeur', (e) => e.value));
  await page.click('dialog[open] button:not(.primary)'); await settle();
  check('« Annuler » ferme sans rien insérer', !(await dialogOpen()) && (await state()).n === nBefore + 7);

  await openTpl('tiroir');
  await page.keyboard.press('Escape'); await settle();
  check('Échap ferme le dialogue sans insérer', !(await dialogOpen()) && (await state()).n === nBefore + 7);
  check('Échap dans le dialogue ne vide pas la sélection de l\'éditeur', (await state()).sel.length === 7);

  await openTpl('tiroir');
  await typeTpl('hauteur', '5');
  await submitTpl();
  check('tiroir hauteur = fond : refusé', (await dialogError()) === "La hauteur doit dépasser l'épaisseur du fond.", await dialogError());
  await typeTpl('hauteur', '160');
  await typeTpl('profondeur', '40');
  await submitTpl();
  check('tiroir profondeur insuffisante : refusé', (await dialogError()) === 'La profondeur est insuffisante.', await dialogError());
  await typeTpl('profondeur', '450');
  await submitTpl();
  s = await state();
  check('tiroir valide : 5 planches', s.n === nBefore + 12 && s.status.includes('Tiroir inséré (5 planches)'), `${s.n} ${s.status}`);

  await openTpl('caisson');
  await typeTpl('epaisseurFond', '12');
  await submitTpl();
  check('caisson fond 12 mm : refusé', (await dialogError()) === "L'épaisseur du fond doit être comprise entre 3 et 8 mm.", await dialogError());
  await page.click('dialog[open] #tpl-fond'); await settle();
  check('décocher le fond désactive son épaisseur', await page.$eval('dialog[open] #tpl-epaisseurFond', (e) => e.disabled));
  await submitTpl();
  s = await state();
  check('caisson sans fond (épaisseur ignorée) : 4 planches', !(await dialogOpen()) && s.n === nBefore + 16, `n=${s.n} err=${await dialogError()}`);
  if (await dialogOpen()) { await page.click('dialog[open] button:not(.primary)'); await settle(); }

  await openTpl('caisson');
  if (!(await page.$eval('dialog[open] #tpl-fond', (e) => e.checked))) { await page.click('dialog[open] #tpl-fond'); await settle(); }
  await typeTpl('epaisseurFond', 'abc');
  await page.click('dialog[open] #tpl-fond'); await settle(); // décoche : le champ « abc » devient grisé
  check('champ épaisseur du fond grisé et contenant « abc »', await page.$eval('dialog[open] #tpl-epaisseurFond', (e) => e.disabled && e.value === 'abc'));
  await submitTpl();
  const errFond = await dialogError();
  knownBug('caisson sans fond : une épaisseur de fond non numérique (champ désactivé) est ignorée', !(await dialogOpen()),
    `erreur affichée : « ${errFond} » alors que le champ est grisé (templateDialog.ts, submit : les champs désactivés sont quand même validés)`);
  if (await dialogOpen()) { await page.click('dialog[open] button:not(.primary)'); await settle(); }
  else await shortcut('z');

  // ================================================================ 8. vues
  begin('Vues et outils');
  const VIEWS = { orbit: 'PerspectiveCamera', face: 'OrthographicCamera', dessus: 'OrthographicCamera', cote: 'OrthographicCamera' };
  for (const [view, camType] of Object.entries(VIEWS)) {
    await click(`[data-view="${view}"]`);
    await sleep(200);
    const v = await page.evaluate(() => ({
      view: window.meuble3d.viewer.view,
      cam: window.meuble3d.viewer.camera.type,
      gizmoCam: window.meuble3d.gizmo.controls.camera.type,
      active: [...document.querySelectorAll('.view-buttons [data-view].active')].map((e) => e.dataset.view),
      help: document.getElementById('view-help').textContent,
      dir: window.meuble3d.viewer.camera.getWorldDirection(new window.meuble3d.viewer.camera.position.constructor()).toArray().map((x) => Math.round(x * 1000) / 1000),
    }));
    check(`vue « ${view} » : caméra ${camType}, bouton actif, aide`, v.view === view && v.cam === camType && JSON.stringify(v.active) === JSON.stringify([view]) && v.help.length > 0, JSON.stringify(v));
    check(`vue « ${view} » : le gizmo suit la caméra active`, v.gizmoCam === camType, v.gizmoCam);
    const expectedDir = { face: [0, 0, -1], dessus: [0, -1, 0], cote: [-1, 0, 0] }[view];
    if (expectedDir) check(`vue « ${view} » : direction de regard ${JSON.stringify(expectedDir)}`, JSON.stringify(v.dir.map((x) => x + 0)) === JSON.stringify(expectedDir), JSON.stringify(v.dir));
  }
  // Sélection par clic en vue orthographique (de face).
  await click('[data-view="face"]'); await sleep(200);
  await press('Escape');
  const target = (await state()).ids[0];
  const tName = await page.evaluate(() => window.meuble3d.project.boards.find((b) => b.name.includes('Façade'))?.id);
  pt = await screenPointOf(tName ?? target, 'front');
  await clickAt(pt);
  s = await state();
  check('vue de face : un clic sélectionne la planche visée', s.sel.length === 1 && s.sel[0] === (tName ?? target), `${JSON.stringify(s.selNames)}`);
  await click('[data-view="orbit"]');
  await click('#btn-mode-rotate');
  check('bouton « Pivoter » : mode rotation', await page.evaluate(() => window.meuble3d.gizmo.mode === 'rotate' && document.getElementById('btn-mode-rotate').classList.contains('active')));
  await blurAll(); await press('g');
  check('touche G : mode déplacement', await page.evaluate(() => window.meuble3d.gizmo.mode === 'translate' && document.getElementById('btn-mode-translate').classList.contains('active')));
  await press('r');
  check('touche R : mode rotation', await page.evaluate(() => window.meuble3d.gizmo.mode === 'rotate'));
  await press('g');
  // Pas de grille invalide.
  await fillNumber('#snap-step', '0'); await page.keyboard.press('Tab'); await settle();
  check('pas de grille 0 refusé (revient à 10)', await page.evaluate(() => window.meuble3d.snap.gridStep === 10 && document.getElementById('snap-step').value === '10'));
  await fillNumber('#snap-step', '5'); await page.keyboard.press('Tab'); await settle();
  check('pas de grille 5 accepté', await page.evaluate(() => window.meuble3d.snap.gridStep === 5));
  await page.click('#snap-grid'); await settle();
  check('décocher Grille désactive le pas', await page.evaluate(() => !window.meuble3d.snap.grid && document.getElementById('snap-step').disabled));
  await page.click('#snap-grid'); await settle();
  await fillNumber('#snap-step', '10'); await page.keyboard.press('Tab'); await settle();

  // ================================================================ 9. gizmo : glisser réel avec magnétisme
  begin('Gizmo : glisser avec magnétisme');
  await blurAll(); await press('Escape');
  await click('#btn-add');
  await frame();
  const g = await page.evaluate(() => {
    const ed = window.meuble3d;
    const b = ed.selectedBoards()[0];
    const cam = ed.viewer.camera;
    const r = ed.viewer.canvas.getBoundingClientRect();
    const V = ed.viewer.camera.position.constructor;
    const toScreen = (x, y, z) => { const v = new V(x, y, z).project(cam); return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height]; };
    const o = toScreen(...b.position);
    const a = toScreen(b.position[0] + 100, b.position[1], b.position[2]);
    const len = Math.hypot(a[0] - o[0], a[1] - o[1]);
    return { id: b.id, o, dir: [(a[0] - o[0]) / len, (a[1] - o[1]) / len], pxPerMm: len / 100, past: ed.history.past.length, x0: b.position[0] };
  });
  const hx = g.o[0] + g.dir[0] * 70, hy = g.o[1] + g.dir[1] * 70;
  await page.mouse.move(hx, hy); await page.mouse.move(hx + 1, hy); await sleep(100);
  const axis = await page.evaluate(() => window.meuble3d.gizmo.controls.axis);
  check('la poignée X du gizmo est survolée', axis === 'X', `axis=${axis}`);
  await page.mouse.down();
  const dist = 333 * g.pxPerMm; // ≈ 333 mm vers +X
  for (let i = 1; i <= 15; i++) await page.mouse.move(hx + g.dir[0] * dist * i / 15, hy + g.dir[1] * dist * i / 15);
  await page.mouse.up(); await sleep(200);
  const gb = await boardById(g.id);
  s = await state();
  check('le glisser déplace la planche en X', gb.position[0] > g.x0 + 100, `${g.x0} → ${gb.position[0]}`);
  check('magnétisme grille : coin minimum sur un multiple de 10 mm', Math.abs(((gb.position[0] - gb.size[0] / 2) % 10 + 10) % 10) < 1e-6, `xmin=${gb.position[0] - gb.size[0] / 2}`);
  check('Y et Z inchangés par un glisser sur X', gb.position[1] === 9 && gb.position[2] === 0, JSON.stringify(gb.position));
  check('un glisser = une seule entrée d\'historique', s.past === g.past + 1, `${g.past} → ${s.past}`);
  check('la sélection reste sur la planche après le glisser', JSON.stringify(s.sel) === JSON.stringify([g.id]));
  await blurAll(); await shortcut('z');
  check('Ctrl+Z annule le glisser en une fois', (await boardById(g.id)).position[0] === g.x0);

  await page.screenshot({ path: '/tmp/e2e-etape1-final.png' });
}

// ------------------------------------------------------------------ exécution
let fatal = null;
try {
  await run();
} catch (e) {
  fatal = e;
  results.push({ name: `${section} › exécution`, status: 'échec', detail: e?.stack ?? String(e) });
} finally {
  section = 'Console';
  if (browser) {
    console.log('\n■ Console');
    check('aucune erreur dans la console (ni exception de page)', consoleErrors.length === 0, consoleErrors.join(' | '));
    if (consoleWarnings.length) console.log(`  (avertissements : ${consoleWarnings.length})\n    ${consoleWarnings.slice(0, 10).join('\n    ')}`);
    await browser.close().catch(() => {});
  }
  stopServer();
}

const ok = results.filter((r) => r.status === 'ok').length;
const ko = results.filter((r) => r.status === 'échec');
const bugs = results.filter((r) => r.status === 'bug connu');
console.log('\n══════════════════ Récapitulatif e2e étape 1 ══════════════════');
console.log(`Vérifications : ${results.length} — réussies : ${ok} — échecs : ${ko.length} — bugs connus : ${bugs.length}`);
if (bugs.length) {
  console.log('\nBugs connus (n\'échouent qu\'avec STRICT=1) :');
  for (const r of bugs) console.log(`  ! ${r.name}\n      ${r.detail}`);
}
if (ko.length) {
  console.log('\nÉchecs :');
  for (const r of ko) console.log(`  ✗ ${r.name}\n      ${r.detail}`);
}
if (fatal) console.log(`\nErreur fatale : ${fatal.message}`);
console.log('Capture finale : /tmp/e2e-etape1-final.png');
process.exit(ko.length > 0 || (STRICT && bugs.length > 0) ? 1 : 0);
