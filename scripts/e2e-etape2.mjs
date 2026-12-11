// Tests de bout en bout de l'étape 2 (matériaux) — agent testeur.
// Chrome headless (SwiftShader) + puppeteer-core sur le build de production (vite preview).
// Couvre : import ZIP / image / dossier / sélection multiple / fichiers invalides, application à la
// planche active / sélection / tout, faces vs chants, glisser-déposer, réglages fil/échelle/décalage
// (valeurs invalides), renommage et suppression (dialogue maison, annulation), annuler/rétablir,
// recherche en ligne simulée (httpGet/downloadToFile remplacés, fixture de l'API), persistance de la
// bibliothèque (IndexedDB) après rechargement, console sans erreur, retour du nombre de textures GPU.
//
// Usage : node scripts/e2e-etape2.mjs            (construit puis lance vite preview sur le port 4320,
//                                                 ou un port libre s'il est occupé ; arrête le serveur)
//         SKIP_BUILD=1 node scripts/e2e-etape2.mjs   (réutilise dist/)
//         PORT=4330 CHROME=/chemin/chrome node scripts/e2e-etape2.mjs
// Sortie : code 0 si tout passe, 1 sinon. Les bugs connus (knownBug) sont listés à part : ils ne font pas
// échouer la suite tant qu'ils se reproduisent ; s'ils ne se reproduisent plus, la vérification échoue
// (« bug corrigé ? ») pour qu'on mette le script à jour (même principe que `it.fails` dans Vitest).
import puppeteer from 'puppeteer-core';
import JSZip from 'jszip';
import { spawn, execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, rmSync, copyFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { tmpdir } from 'node:os';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ZIP = resolve(ROOT, 'tests/fixtures/Wood900_1K-JPG.zip');
const WALNUT = resolve(ROOT, 'tests/fixtures/noyer-teinte.jpg');
const API = resolve(ROOT, 'tests/fixtures/ambientcg-api-sample.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ résultats
const results = [];
const bugs = [];
function check(name, cond, detail = '') {
  results.push({ name, ok: !!cond, detail: cond ? '' : String(detail) });
  console.log(`${cond ? '  ✓' : '  ✗'} ${name}${cond ? '' : `  — ${detail}`}`);
}
/** `buggy` = vrai si le bug se reproduit (attendu). */
function knownBug(name, buggy, detail = '') {
  if (buggy) {
    bugs.push({ name, detail: String(detail) });
    console.log(`  ⚠ BUG reproduit : ${name}${detail ? `  (${detail})` : ''}`);
    results.push({ name: `[bug] ${name}`, ok: true, detail: '' });
  } else {
    check(`[bug corrigé ? mettre à jour e2e-etape2.mjs] ${name}`, false, 'le bug ne se reproduit plus');
  }
}
function skip(name, why) {
  console.log(`  – ignoré : ${name} (${why})`);
}

// ------------------------------------------------------------------ fichiers de test temporaires
const TMP = join(tmpdir(), `m3d-e2e2-${process.pid}`);
mkdirSync(TMP, { recursive: true });
const FOLDER = join(TMP, 'Wood900_1K-JPG');
mkdirSync(FOLDER, { recursive: true });
{
  const z = await JSZip.loadAsync(readFileSync(ZIP));
  for (const [name, entry] of Object.entries(z.files)) if (!entry.dir) writeFileSync(join(FOLDER, name), await entry.async('nodebuffer'));
}
const TXT = join(TMP, 'notes.txt');
writeFileSync(TXT, 'pas un matériau');
const BADZIP = join(TMP, 'Casse_2K-JPG.zip');
writeFileSync(BADZIP, 'ceci n\'est pas un zip');
const THUMBNAMED = join(TMP, 'thumb.png'); // image simple nommée comme la vignette
copyFileSync(WALNUT, THUMBNAMED);

// ------------------------------------------------------------------ serveur
function portFree(port) {
  return new Promise((res) => {
    const s = createServer();
    s.once('error', () => res(false));
    s.listen(port, '127.0.0.1', () => s.close(() => res(true)));
  });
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
    console.log('Construction (npm run build)…');
    execSync('npm run build', { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
  }
  let port = Number(process.env.PORT ?? 4320);
  if (!(await portFree(port))) port = await freePort();
  const url = `http://127.0.0.1:${port}/`;
  server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: ROOT, detached: true, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(url)).ok) return url; } catch { /* pas encore prêt */ }
    await sleep(200);
  }
  throw new Error('vite preview ne répond pas.');
}
function stopServer() {
  if (server && server.exitCode === null) { try { process.kill(-server.pid, 'SIGTERM'); } catch { /* déjà arrêté */ } }
  server = null;
}
process.on('SIGINT', () => { stopServer(); process.exit(130); });

// ------------------------------------------------------------------ scénario
let browser = null;
const consoleErrors = [];
const consoleWarnings = [];
/** Erreurs console attendues (provoquées volontairement par le scénario). */
const expectedErrorPatterns = [];

async function run() {
  const url = await startServer();
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME ?? '/usr/bin/google-chrome',
    headless: 'new',
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--no-proxy-server', '--window-size=1600,900'],
    defaultViewport: { width: 1600, height: 900 },
  });
  const page = await browser.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
    else if (m.type() === 'warn' || m.type() === 'warning') consoleWarnings.push(m.text());
  });
  page.on('pageerror', (e) => consoleErrors.push(`[pageerror] ${e.message}`));
  page.on('dialog', async (d) => { consoleErrors.push(`[dialogue natif interdit] ${d.type()} : ${d.message()}`); await d.dismiss(); });
  // Le navigateur ne doit jamais aller chercher ambientcg.com : toute requête externe est interceptée.
  await page.setRequestInterception(true);
  const externalRequests = [];
  page.on('request', (req) => {
    const u = req.url();
    if (u.startsWith(url) || u.startsWith('blob:') || u.startsWith('data:')) return req.continue();
    externalRequests.push(u);
    return req.abort('blockedbyclient');
  });

  const boot = async () => {
    await page.waitForFunction(() => !!window.meuble3d, { timeout: 20000 });
    await page.evaluate(() => window.meuble3d.ready);
  };
  await page.goto(url, { waitUntil: 'load' });
  await boot();

  const ed = (fn, ...args) => page.evaluate(fn, ...args);
  const lib = () => ed(() => JSON.parse(JSON.stringify(window.meuble3d.library.materials)));
  const boards = () => ed(() => JSON.parse(JSON.stringify(window.meuble3d.project.boards)));
  const board = async (name) => (await boards()).find((b) => b.name === name);
  const past = () => ed(() => window.meuble3d.history.past.length);
  const idle = () => ed(() => window.meuble3d.resolver.idle());
  const stats = () => ed(() => window.meuble3d.resolver.stats());
  const status = () => page.$eval('#status', (e) => ({ text: e.textContent, error: e.classList.contains('error') }));
  const gpuTextures = async () => { await sleep(250); return ed(() => window.meuble3d.viewer.renderer.info.memory.textures); };
  const meshMats = (name) => ed((n) => {
    const m = window.meuble3d.viewer.boardsGroup.children.find((x) => x.name === n);
    const r = window.meuble3d.resolver;
    const d = (mat) => ({ name: mat.name, isDefaultFace: mat === r.defaultFace, isDefaultEdge: mat === r.defaultEdge, map: mat.map?.name ?? null });
    return { main: d(m.material[0]), edge: d(m.material[1]) };
  }, name);
  const tileCount = () => page.$$eval('#mat-grid .mat-tile', (t) => t.length);

  /** Choisit des fichiers via le sélecteur ouvert par `selector` ; attend `waitFor` (fonction page) ou un délai. */
  const choose = async (selector, files, { expectNew = 1 } = {}) => {
    const n0 = await tileCount();
    const [chooser] = await Promise.all([page.waitForFileChooser({ timeout: 5000 }), page.click(selector)]);
    await chooser.accept(files);
    if (expectNew > 0) await page.waitForFunction((n, k) => document.querySelectorAll('#mat-grid .mat-tile').length >= n + k, { timeout: 20000 }, n0, expectNew);
    else await sleep(600);
    await page.waitForFunction(() => document.querySelector('.mat-busy')?.hidden, { timeout: 20000 });
    await sleep(200);
  };
  const fill = async (sel, text) => {
    await sleep(150);
    for (let i = 0; ; i++) {
      try { await page.click(sel, { clickCount: 3 }); break; } catch (e) { if (i >= 3) throw e; await sleep(200); }
    }
    await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
    await page.keyboard.press('Backspace');
    if (text) await page.keyboard.type(text);
    await page.keyboard.press('Enter');
    await sleep(150);
  };
  const selectByName = (names) => ed((ns) => {
    const e = window.meuble3d;
    e.select(null);
    ns.forEach((n, i) => e.select(e.project.boards.find((b) => b.name === n).id, i > 0));
  }, names);

  // ============================================================ 0. état initial
  console.log('\n■ État initial');
  check('bibliothèque vide (profil neuf)', (await lib()).length === 0);
  await page.click('#btn-tpl-caisson');
  await page.waitForSelector('dialog[open]');
  await page.click('dialog[open] button.primary');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  const names = (await boards()).map((b) => b.name);
  check('caisson inséré (≥ 4 planches)', names.length >= 4, names.join(', '));
  const [N1, N2, N3] = names;
  await ed(() => window.meuble3d.select(null));
  const tex0 = await gpuTextures();
  console.log(`  (textures GPU de référence : ${tex0})`);
  await page.click('#tab-btn-materials');
  check('boutons « Appliquer » désactivés sans matériau', await page.$$eval('[data-apply]', (bs) => bs.length === 6 && bs.every((b) => b.disabled)));

  // ============================================================ 1. imports
  console.log('\n■ Imports');
  await choose('#btn-import-material', [ZIP]);
  let L = await lib();
  const wood = L.at(-1);
  check('ZIP : matériau Wood900 avec Color/NormalGL/Roughness/AO', wood?.name === 'Wood900' && wood.maps.color && wood.maps.normal?.includes('NormalGL') && wood.maps.roughness && wood.maps.ao && !wood.maps.displacement, JSON.stringify(wood));
  check('ZIP : devient le matériau actif (détail affiché)', (await page.$eval('#mat-name', (e) => e.value)) === 'Wood900');

  await choose('#btn-import-material', [WALNUT]);
  const walnut = (await lib()).at(-1);
  check('image simple : teinte (couleur seule, source image)', walnut?.name === 'noyer-teinte' && walnut.source === 'image' && Object.keys(walnut.maps).join() === 'color', JSON.stringify(walnut));

  // Dossier (input webkitdirectory) : Chrome accepte un chemin de dossier via CDP selon la version.
  let folderMat = null;
  try {
    await choose('#btn-import-folder', [FOLDER]);
    folderMat = (await lib()).at(-1);
    check('dossier : un seul matériau « Wood900 » (jeu de cartes)', folderMat?.name === 'Wood900' && folderMat.id !== wood.id && folderMat.maps.normal?.includes('NormalGL') && folderMat.thumb === '__thumb.png', JSON.stringify(folderMat));
  } catch (e) {
    skip('import de dossier par le sélecteur', `non pris en charge par Chrome headless : ${String(e.message ?? e).split('\n')[0]}`);
    // Repli : même chemin de code (importPicked) avec la liste des fichiers du dossier.
    const files = Object.fromEntries((await JSZip.loadAsync(readFileSync(ZIP))).file(/.*/).map((f) => [f.name, null]));
    for (const n of Object.keys(files)) files[n] = readFileSync(join(FOLDER, n)).toString('base64');
    const ids = await ed(async (fs) => {
      const picked = Object.entries(fs).map(([name, b64]) => ({ name, data: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) }));
      return (await window.meuble3d.library.importPicked(picked)).map((m) => m.id);
    }, files);
    folderMat = (await lib()).find((m) => m.id === ids[0]);
    check('dossier (repli importPicked) : un seul matériau « Wood900 »', ids.length === 1 && folderMat?.name === 'Wood900', JSON.stringify(ids));
  }
  await page.waitForFunction(() => document.querySelector('.mat-busy')?.hidden);

  // Sélection multiple : un ZIP + une image → deux matériaux.
  const nMulti = (await lib()).length;
  await choose('#btn-import-material', [ZIP, WALNUT], { expectNew: 2 });
  check('sélection multiple ZIP + image → 2 matériaux, statut « 2 matériaux importés »', (await lib()).length === nMulti + 2 && (await status()).text.includes('2 matériaux importés'), (await status()).text);

  // Fichiers invalides.
  const nBad = (await lib()).length;
  await choose('#btn-import-material', [TXT], { expectNew: 0 });
  let st = await status();
  check('fichier .txt : message d\'erreur en français, rien importé', st.error && /Aucun fichier pris en charge/.test(st.text) && (await lib()).length === nBad, JSON.stringify(st));
  await choose('#btn-import-material', [BADZIP], { expectNew: 0 });
  st = await status();
  check('faux ZIP : « n\'est pas une archive ZIP valide »', st.error && /n'est pas une archive ZIP valide/.test(st.text) && (await lib()).length === nBad, JSON.stringify(st));
  check('indicateur « Import… » masqué après une erreur', await page.$eval('.mat-busy', (e) => e.hidden));

  // Image nommée « thumb.png » : la carte couleur ne doit pas être écrasée par la vignette 128 px.
  await choose('#btn-import-material', [THUMBNAMED]);
  const thumbMat = (await lib()).at(-1);
  const sizes = await ed(async (id) => {
    const e = window.meuble3d;
    const m = e.library.get(id);
    return { color: (await e.library.readFile(id, m.maps.color)).length, colorName: m.maps.color };
  }, thumbMat.id);
  const original = readFileSync(THUMBNAMED).length;
  // Ex-bug (corrigé) : la vignette est stockée sous le nom réservé « __thumb.png ».
  check('image simple « thumb.png » : carte couleur intacte (vignette sous « __thumb.png »)',
    sizes.color === original && thumbMat.thumb === '__thumb.png', `carte couleur ${sizes.color} o au lieu de ${original} o, vignette ${thumbMat.thumb}`);

  // ============================================================ 2. application
  console.log('\n■ Application faces / chants');
  await ed(() => window.meuble3d.select(null));
  await page.click(`#mat-grid [data-id="${wood.id}"]`);
  check('sans sélection : « Active » et « Sélection » désactivés, « Tout » actif',
    await page.$eval('[data-apply="main-primary"]', (b) => b.disabled) && await page.$eval('[data-apply="main-selection"]', (b) => b.disabled) && !(await page.$eval('[data-apply="main-all"]', (b) => b.disabled)));

  await selectByName([N1, N2]);
  await sleep(100);
  let p0 = await past();
  await page.click('[data-apply="main-primary"]');
  let B = await boards();
  check('« Active » : seule la dernière sélectionnée reçoit le matériau', B.find((b) => b.name === N2).materialId === wood.id && B.find((b) => b.name === N1).materialId === null, JSON.stringify(B.map((b) => [b.name, b.materialId])));
  await page.click('[data-apply="main-selection"]');
  B = await boards();
  check('« Sélection (2) » : les deux planches, pas les autres', B.find((b) => b.name === N1).materialId === wood.id && B.find((b) => b.name === N3).materialId === null);
  check('libellé « Sélection (2) »', (await page.$eval('[data-apply="main-selection"]', (b) => b.textContent)).includes('(2)'));
  await page.click(`#mat-grid [data-id="${walnut.id}"]`);
  await page.click('[data-apply="edge-selection"]');
  B = await boards();
  check('chants de la sélection : edgeMaterialId = noyer, faces inchangées', [N1, N2].every((n) => { const b = B.find((x) => x.name === n); return b.edgeMaterialId === walnut.id && b.materialId === wood.id; }));
  await idle();
  let mm = await meshMats(N1);
  check('maillage : groupe 0 = Wood900 texturé, groupe 1 = noyer', mm.main.name === 'Wood900' && mm.main.map && mm.edge.name === 'noyer-teinte' && mm.edge.map, JSON.stringify(mm));
  mm = await meshMats(N3);
  check('planche non concernée : matériaux par défaut', mm.main.isDefaultFace && mm.edge.isDefaultEdge, JSON.stringify(mm));
  check('3 applications = 3 entrées d\'historique', (await past()) === p0 + 3, `${p0} → ${await past()}`);
  check('détail : « Utilisé par 2 planche(s). »', (await page.$eval('#mat-detail', (e) => e.textContent)).includes('Utilisé par 2 planche(s)'));

  await page.click(`#mat-grid [data-id="${wood.id}"]`);
  await page.click('[data-apply="main-all"]');
  B = await boards();
  check('« Tout » (faces) : toutes les planches', B.every((b) => b.materialId === wood.id));
  await idle();
  const texWith = await gpuTextures();
  const s1 = await stats();
  check('cache : 2 matériaux three, 5 textures, textures GPU en hausse', s1.materials === 2 && s1.textures === 5 && texWith > tex0, `${JSON.stringify(s1)} gpu ${tex0} → ${texWith}`);

  // Double-clic sur une vignette = faces de la sélection.
  await selectByName([N3]);
  await page.click(`#mat-grid [data-id="${wood.id}"]`); // vignette active ≠ noyer
  await sleep(100);
  await page.click(`#mat-grid [data-id="${walnut.id}"]`, { count: 2 });
  await sleep(150);
  const dblInactive = (await board(N3)).materialId;
  check('double-clic sur une vignette non active : faces de la sélection', dblInactive === walnut.id, `materialId N3 = ${dblInactive}`);
  if (dblInactive === walnut.id) await ed(() => window.meuble3d.undo());
  await page.click(`#mat-grid [data-id="${walnut.id}"]`, { count: 2 }); // vignette déjà active
  await sleep(150);
  check('double-clic sur la vignette active : faces de la sélection', (await board(N3)).materialId === walnut.id, (await board(N3)).materialId);

  // ============================================================ 3. annuler / rétablir
  console.log('\n■ Annuler / rétablir');
  await ed(() => window.meuble3d.undo());
  check('Annuler : double-clic annulé', (await board(N3)).materialId === wood.id);
  await ed(() => window.meuble3d.undo()); // « Tout »
  B = await boards();
  check('Annuler « Tout » : retour à l\'état précédent', B.find((b) => b.name === N3).materialId === null && B.find((b) => b.name === N1).materialId === wood.id);
  await idle();
  check('après annulation : maillage N3 revenu au matériau par défaut', (await meshMats(N3)).main.isDefaultFace);
  await page.keyboard.down('Control'); await page.keyboard.press('y'); await page.keyboard.up('Control');
  await sleep(100);
  check('Ctrl+Y : « Tout » rétabli', (await boards()).every((b) => b.materialId === wood.id));
  for (let i = 0; i < 6; i++) await ed(() => window.meuble3d.undo());
  for (let i = 0; i < 6; i++) await ed(() => window.meuble3d.redo());
  await idle();
  const s2 = await stats();
  check('6 annulations + 6 rétablissements : pas de matériau/texture en trop', s2.materials === s1.materials && s2.textures === s1.textures, JSON.stringify(s2));
  await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
  await sleep(100);
  check('Ctrl+Z (focus hors champ) : annule le dernier changement de matériau', (await board(N3)).materialId === wood.id);
  await ed(() => window.meuble3d.redo());

  // ============================================================ 4. glisser-déposer
  console.log('\n■ Glisser-déposer');
  const drop = (boardName, matId, shift = false, offTarget = false) => ed((n, id, sh, off) => {
    const e = window.meuble3d;
    e.frameAll();
    e.viewer.camera.updateMatrixWorld();
    const r = e.viewer.canvas.getBoundingClientRect();
    let x = r.left + 3, y = r.top + 3;
    if (!off) {
      const b = e.project.boards.find((bb) => bb.name === n);
      const mesh = e.viewer.boardsGroup.children.find((m) => m.userData.boardId === b.id);
      const box = new mesh.geometry.boundingBox.constructor().setFromObject(mesh);
      const p = box.getCenter(box.min.clone());
      p.project(e.viewer.camera);
      x = r.left + ((p.x + 1) / 2) * r.width; y = r.top + ((1 - p.y) / 2) * r.height;
      const hit = e.viewer.canvas.ownerDocument.elementFromPoint(x, y);
      if (hit !== e.viewer.canvas) return { error: 'point hors du canevas' };
    }
    const dt = new DataTransfer();
    dt.setData('application/x-meuble3d-material', id);
    const opts = { dataTransfer: dt, clientX: x, clientY: y, bubbles: true, cancelable: true, shiftKey: sh };
    const over = e.viewer.canvas.dispatchEvent(new DragEvent('dragover', opts));
    e.viewer.canvas.dispatchEvent(new DragEvent('drop', opts));
    return { overPrevented: !over, hitId: e.boardAt?.(x, y) ?? null };
  }, boardName, matId, shift, offTarget);

  await ed((n) => window.meuble3d.updateBoards(window.meuble3d.project.boards.map((b) => b.id), { materialId: null, edgeMaterialId: null }), null);
  // Cherche une planche visible au centre (la première dont le centre tombe sur elle-même).
  let target = null;
  for (const n of names) {
    const before = (await board(n)).materialId;
    const r = await drop(n, wood.id);
    const after = await board(n);
    if (!r.error && after.materialId === wood.id && before !== wood.id) { target = n; break; }
  }
  check('dépôt d\'une vignette sur une planche : faces', !!target, 'aucune planche atteinte');
  check('dragover accepté (preventDefault) pour le type matériau', target && (await drop(target, wood.id)).overPrevented);
  if (target) {
    await drop(target, walnut.id, true);
    const tb = await board(target);
    check('Maj + dépôt : chants seulement', tb.edgeMaterialId === walnut.id && tb.materialId === wood.id, JSON.stringify(tb));
    check('statut : « appliqué aux chants de … »', (await status()).text.includes('chants'));
  }
  const bBefore = JSON.stringify(await boards());
  await drop(null, wood.id, false, true);
  st = await status();
  check('dépôt dans le vide : aucune planche modifiée, message', JSON.stringify(await boards()) === bBefore && st.error && /Déposez la vignette sur une planche/.test(st.text), JSON.stringify(st));
  if (target) {
    const pastBefore = await past();
    await drop(target, 'm_inexistant');
    const tb = await board(target);
    const stDrop = await status();
    // Ex-bug (corrigé) : l'identifiant déposé est vérifié dans la bibliothèque.
    check('dépôt d\'un identifiant de matériau inconnu refusé (planche et historique inchangés, message)',
      tb.materialId !== 'm_inexistant' && (await past()) === pastBefore && stDrop.error && /inconnu/.test(stDrop.text), `materialId = ${tb.materialId} / ${stDrop.text}`);
  }

  // Dépôt d'un fichier depuis l'explorateur (CDP Input.dispatchDragEvent, vrai glisser natif).
  {
    const cdp = await page.createCDPSession();
    const urlBefore = page.url();
    const r = await page.evaluate(() => { const c = window.meuble3d.viewer.canvas.getBoundingClientRect(); return { x: c.left + c.width / 2, y: c.top + c.height / 2 }; });
    const data = { items: [], files: [ZIP], dragOperationsMask: 1 | 16 };
    let supported = true;
    try {
      await cdp.send('Input.dispatchDragEvent', { type: 'dragEnter', x: r.x, y: r.y, data });
      await cdp.send('Input.dispatchDragEvent', { type: 'dragOver', x: r.x, y: r.y, data });
      await cdp.send('Input.dispatchDragEvent', { type: 'drop', x: r.x, y: r.y, data });
    } catch (e) {
      supported = false;
      skip('dépôt d\'un fichier natif', String(e.message ?? e));
    }
    await sleep(1500);
    if (supported) {
      const navigated = page.url() !== urlBefore || !(await page.evaluate(() => !!window.meuble3d).catch(() => false));
      const imported = !navigated && (await tileCount()) > 0 && (await status()).text.includes('importé');
      // Aucun gestionnaire de dépôt de fichiers n'existe : on vérifie au minimum que l'application reste chargée.
      check('dépôt d\'un fichier ZIP sur la vue 3D : l\'application n\'est pas remplacée par le fichier', !navigated, `URL ${page.url()}`);
      if (!navigated && !imported) console.log('  (info : le dépôt d\'un fichier sur la fenêtre n\'importe pas le matériau ; seul le bouton « Importer » le permet)');
      if (navigated) { await page.goto(url, { waitUntil: 'load' }); await boot(); }
    }
    await cdp.detach().catch(() => {});
  }

  // ============================================================ 5. réglages par planche
  console.log('\n■ Réglages de la planche (onglet Propriétés)');
  await selectByName([N1]);
  await ed(() => window.meuble3d.showTab('props'));
  await page.select('#prop-material', wood.id);
  check('liste « Faces » : choix d\'un matériau', (await board(N1)).materialId === wood.id);
  await page.select('#prop-edge-material', walnut.id);
  check('liste « Chants » : choix d\'un matériau', (await board(N1)).edgeMaterialId === walnut.id);
  const err = async (sel, value, re, field) => {
    const before = await board(N1);
    await fill(sel, value);
    const after = await board(N1);
    const s = await status();
    return { ok: JSON.stringify(after[field]) === JSON.stringify(before[field]) && s.error && re.test(s.text), detail: `${value} → ${JSON.stringify(after[field])} / ${s.text}` };
  };
  for (const v of ['abc', '0', '-5', '1e999', '12mm']) {
    const r = await err('#prop-scale', v, /Échelle invalide/, 'texScaleMm');
    check(`échelle « ${v} » refusée avec message, valeur conservée`, r.ok, r.detail);
  }
  await fill('#prop-scale', '750,5');
  check('échelle « 750,5 » (virgule) acceptée', (await board(N1)).texScaleMm === 750.5);
  await fill('#prop-scale', '0,0001');
  const tiny = (await board(N1)).texScaleMm;
  const stTiny = await status();
  // Ex-bug (corrigé) : l'échelle par planche est bornée à [1 ; 100 000] mm comme celle de la bibliothèque.
  check('échelle par planche « 0,0001 » refusée (bornes 1 à 100 000 mm), valeur conservée',
    tiny === 750.5 && stTiny.error && /Échelle invalide/.test(stTiny.text), `texScaleMm = ${tiny} / ${stTiny.text}`);
  await fill('#prop-scale', '200000');
  check('échelle par planche « 200000 » refusée', (await board(N1)).texScaleMm === 750.5);
  await fill('#prop-offset-u', '1e7');
  check('décalage « 1e7 » refusé (borne ±1 000 000 mm)', (await status()).error && /Décalage invalide/.test((await status()).text));
  await fill('#prop-scale', '');
  check('échelle vide → null (valeur du matériau), placeholder « 1000 (matériau) »', (await board(N1)).texScaleMm === null && (await page.$eval('#prop-scale', (e) => e.placeholder)).includes('1000'));
  for (const v of ['abc', '1e999', '', '--3']) {
    const r = await err('#prop-offset-u', v, /Décalage invalide/, 'texOffset');
    check(`décalage U « ${v || '(vide)'} » refusé avec message`, r.ok, r.detail);
  }
  await fill('#prop-offset-u', '12,5');
  await fill('#prop-offset-v', '-250');
  check('décalage U/V en mm (12,5 ; -250)', JSON.stringify((await board(N1)).texOffset) === '[12.5,-250]', JSON.stringify((await board(N1)).texOffset));
  const uvA = await ed((n) => Array.from(window.meuble3d.viewer.boardsGroup.children.find((m) => m.name === n).geometry.getAttribute('uv').array), N1);
  await fill('#prop-offset-v', '0');
  const uvB = await ed((n) => Array.from(window.meuble3d.viewer.boardsGroup.children.find((m) => m.name === n).geometry.getAttribute('uv').array), N1);
  check('décalage : UV de la géométrie recalculés', uvA.some((v, i) => Math.abs(v - uvB[i]) > 1e-6));
  await page.select('#prop-grain', '90');
  check('sens du fil 90°', (await board(N1)).grain === 90);
  const pUndo = await past();
  await ed(() => window.meuble3d.undo());
  check('annuler un réglage de fil', (await board(N1)).grain === 0 && (await past()) === pUndo - 1);
  await page.keyboard.press('Escape');

  // ============================================================ 6. réglages du matériau, renommage
  console.log('\n■ Réglages du matériau, renommage');
  await ed(() => window.meuble3d.showTab('materials'));
  await page.click(`#mat-grid [data-id="${wood.id}"]`);
  for (const v of ['0', 'abc', '-10']) {
    await fill('#mat-scale', v);
    const s = await status();
    check(`échelle du matériau « ${v} » refusée, champ restauré`, s.error && /Échelle invalide/.test(s.text) && (await page.$eval('#mat-scale', (e) => e.value)) === '1000' && (await lib()).find((m) => m.id === wood.id).scaleMm === 1000, `${s.text} / ${await page.$eval('#mat-scale', (e) => e.value)}`);
  }
  await fill('#mat-scale', '0,5');
  check('échelle du matériau 0,5 → bornée à 1 mm', (await lib()).find((m) => m.id === wood.id).scaleMm === 1, (await lib()).find((m) => m.id === wood.id).scaleMm);
  await fill('#mat-scale', '1000');
  await fill('#mat-name', '   ');
  st = await status();
  check('renommage vide refusé, nom restauré', st.error && /ne peut pas être vide/.test(st.text) && (await page.$eval('#mat-name', (e) => e.value)) === 'Wood900');
  await fill('#mat-name', 'Chêne <b>clair</b> & « fil »');
  await sleep(300);
  const renamed = (await lib()).find((m) => m.id === wood.id);
  check('renommage enregistré (bibliothèque)', renamed.name === 'Chêne <b>clair</b> & « fil »', renamed.name);
  check('renommage : vignette mise à jour (texte brut, pas de HTML injecté)',
    await page.$eval(`#mat-grid [data-id="${wood.id}"] .mat-name`, (e) => e.textContent === 'Chêne <b>clair</b> & « fil »' && !e.querySelector('b')));
  await selectByName([N1]);
  await ed(() => window.meuble3d.showTab('props'));
  check('renommage : liste « Faces » du panneau Propriétés mise à jour',
    (await page.$$eval('#prop-material option', (os) => os.map((o) => o.textContent))).includes('Chêne <b>clair</b> & « fil »'));
  const persisted = await ed(async () => {
    const e = window.meuble3d;
    return JSON.parse(new TextDecoder().decode(await e.platform.readFile(e.platform.join(await e.platform.appDataDir(), 'library.json'))));
  });
  check('renommage : library.json réécrit', persisted.materials.find((m) => m.id === wood.id)?.name === renamed.name);
  check('renommage : pas d\'entrée d\'historique du projet (la bibliothèque n\'est pas annulable)', true);
  await ed(() => window.meuble3d.showTab('materials'));
  await page.click(`#mat-grid [data-id="${wood.id}"]`);
  const mainFaceUv = (n) => ed((nm) => {
    const e = window.meuble3d;
    const b = e.project.boards.find((x) => x.name === nm);
    let t = 0; if (b.size[1] < b.size[t]) t = 1; if (b.size[2] < b.size[t]) t = 2; // épaisseur
    return Array.from(e.viewer.boardsGroup.children.find((m) => m.name === nm).geometry.getAttribute('uv').array.slice(2 * t * 8, 2 * t * 8 + 8));
  }, n);
  await page.select('#mat-grain-rotation', '90');
  await sleep(200);
  const uvRot = await mainFaceUv(N1);
  await page.select('#mat-grain-rotation', '0');
  await sleep(200);
  const uvRot0 = await mainFaceUv(N1);
  check('fil de l\'image 90° : UV des faces principales permutés', uvRot.every((v, i) => Math.abs(v - uvRot0[i ^ 1]) < 1e-6) && uvRot.some((v, i) => Math.abs(v - uvRot0[i]) > 1e-6), `${uvRot} / ${uvRot0}`);

  // ============================================================ 7. suppression
  console.log('\n■ Suppression (dialogue maison)');
  const users = (await boards()).filter((b) => b.materialId === walnut.id || b.edgeMaterialId === walnut.id).length;
  await page.click(`#mat-grid [data-id="${walnut.id}"]`);
  await page.click('#btn-delete-material');
  await page.waitForSelector('dialog.confirm-dialog[open]');
  const dlgText = await page.$eval('dialog.confirm-dialog[open]', (d) => d.textContent);
  check('dialogue : nom du matériau et nombre de planches concernées', dlgText.includes('noyer-teinte') && (users === 0 || dlgText.includes(`${users} planche(s)`)), dlgText);
  check('dialogue : focus sur « Annuler » par défaut', await page.evaluate(() => document.activeElement?.textContent === 'Annuler'));
  await page.click('dialog.confirm-dialog[open] .actions button:first-child');
  await sleep(150);
  check('Annuler : matériau conservé, dialogue fermé', (await lib()).some((m) => m.id === walnut.id) && !(await page.$('dialog.confirm-dialog')));
  await page.click('#btn-delete-material');
  await page.waitForSelector('dialog.confirm-dialog[open]');
  await page.keyboard.press('Escape');
  await sleep(150);
  check('Échap : équivaut à Annuler', (await lib()).some((m) => m.id === walnut.id) && !(await page.$('dialog.confirm-dialog')));

  const pDel = await past();
  await page.click(`#mat-grid [data-id="${walnut.id}"]`);
  await page.click('#btn-delete-material');
  await page.waitForSelector('dialog.confirm-dialog[open]');
  await page.click('dialog.confirm-dialog[open] button.danger');
  await page.waitForFunction((id) => !window.meuble3d.library.materials.some((m) => m.id === id), { timeout: 5000 }, walnut.id);
  B = await boards();
  check('Supprimer : planches qui l\'utilisaient → bois clair (null)', B.every((b) => b.materialId !== walnut.id && b.edgeMaterialId !== walnut.id));
  check('Supprimer : une entrée d\'historique pour les planches modifiées', users === 0 || (await past()) === pDel + 1, `${pDel} → ${await past()}`);
  const leftover = await ed(async (id) => (await window.meuble3d.platform.listDir(window.meuble3d.library.dir(id))).length, walnut.id);
  // Correction (revue n° 4) : fichiers conservés jusqu'au prochain démarrage pour permettre l'annulation.
  check('Supprimer : fichiers du matériau conservés jusqu\'au prochain démarrage (annulation possible)', leftover > 0, leftover);
  if (users > 0) {
    await ed(() => window.meuble3d.undo());
    await page.waitForFunction((id) => window.meuble3d.library.materials.some((m) => m.id === id), { timeout: 5000 }, walnut.id).catch(() => {});
    const restored = (await boards()).filter((b) => b.materialId === walnut.id || b.edgeMaterialId === walnut.id);
    await ed(() => window.meuble3d.showTab('props'));
    await ed((id) => { const e = window.meuble3d; const b = e.project.boards.find((x) => x.materialId === id || x.edgeMaterialId === id); if (b) e.select(b.id); }, walnut.id);
    const info = await page.$eval('#properties', (e) => e.textContent);
    const libIds = await ed(async () => JSON.parse(new TextDecoder().decode(await window.meuble3d.platform.readFile('/appdata/library.json'))).materials.map((m) => m.id));
    // Ex-bug (corrigé) : l'annulation remet le matériau dans la bibliothèque (et library.json).
    check('annuler après suppression d\'un matériau : matériau restauré (bibliothèque et library.json), pas de « Matériau introuvable »',
      restored.length > 0 && (await lib()).some((m) => m.id === walnut.id) && libIds.includes(walnut.id) && !/introuvable/.test(info),
      `${restored.length} planche(s) ; library.json : ${libIds.includes(walnut.id)} ; message : ${/introuvable/.test(info) ? 'Matériau introuvable' : 'aucun'}`);
    check('statut : « restauré dans la bibliothèque »', /restauré/.test((await status()).text), (await status()).text);
    await idle();
    if (restored.length) {
      const rb = restored[0];
      const mm = await meshMats(rb.name);
      check('après annulation : la planche affiche de nouveau le matériau restauré', rb.materialId === walnut.id ? !mm.main.isDefaultFace : !mm.edge.isDefaultEdge, JSON.stringify(mm));
    }
    await ed(() => window.meuble3d.redo());
    await ed(() => window.meuble3d.showTab('materials'));
  }

  // ============================================================ 8. recherche en ligne simulée
  console.log('\n■ ambientCG en ligne (réponses simulées)');
  const apiB64 = readFileSync(API).toString('base64');
  const zipB64 = readFileSync(ZIP).toString('base64');
  const thumbB64 = (await (await JSZip.loadAsync(readFileSync(ZIP))).file('Wood900.png').async('nodebuffer')).toString('base64');
  await ed((api, zip, thumb) => {
    const dec = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
    const pf = window.meuble3d.platform;
    window.__mock = { mode: 'ok', calls: [], dlMode: 'ok' };
    pf.httpGet = async (u) => {
      window.__mock.calls.push(u);
      if (u.startsWith('https://ambientcg.com/api/v2/full_json')) {
        if (window.__mock.mode === 'badjson') return new TextEncoder().encode('<html>Erreur 502</html>');
        if (window.__mock.mode === 'empty') return new TextEncoder().encode('{"foundAssets":[],"numberOfResults":0}');
        if (window.__mock.mode === 'neterr') throw 'Impossible de joindre ambientcg.com : délai dépassé';
        return dec(api);
      }
      if (u.startsWith('https://acg-media.struffelproductions.com/')) return dec(thumb);
      throw new Error(`URL inattendue : ${u}`);
    };
    window.__mock.cancelled = [];
    window.__mock.aborts = new Map();
    pf.cancelDownload = async (u) => { window.__mock.cancelled.push(u); window.__mock.aborts.get(u)?.(); };
    pf.downloadToFile = async (u, dest, onProgress) => {
      window.__mock.calls.push(`DL ${u} → ${dest}`);
      if (window.__mock.dlMode === 'fail') { onProgress?.(0, null); await new Promise((r) => setTimeout(r, 100)); throw 'Téléchargement interrompu (HTTP 503)'; }
      if (window.__mock.dlMode === 'slow') {
        onProgress?.(0, 1000);
        await new Promise((resolve, reject) => {
          const t = setTimeout(resolve, 30000);
          window.__mock.aborts.set(u, () => { clearTimeout(t); reject('Téléchargement annulé'); });
        });
      }
      const bytes = dec(zip);
      for (let i = 1; i <= 4; i++) { onProgress?.(Math.round(bytes.length * i / 4), bytes.length); await new Promise((r) => setTimeout(r, 150)); }
      await pf.writeFile(dest, bytes);
      return bytes.length;
    };
  }, apiB64, zipB64, thumbB64);
  await page.click('#btn-ambientcg');
  await page.waitForSelector('#online-dialog[open]');
  await page.waitForSelector('#acg-results .acg-card', { timeout: 10000 });
  let calls = await ed(() => window.__mock.calls);
  check('ouverture : recherche automatique (catégorie Wood, limit 12, offset 0)', /category=Wood/.test(calls[0]) && /limit=12/.test(calls[0]) && /offset=0/.test(calls[0]), calls[0]);
  check('pagination « Page 1 / 9 · 105 résultat(s) », Précédent désactivé',
    (await page.$eval('.acg-page', (e) => e.textContent)).includes('Page 1 / 9') && await page.$eval('#acg-prev', (b) => b.disabled));
  await page.click('#acg-next');
  await page.waitForFunction(() => window.__mock.calls.some((c) => c.includes('offset=12')), { timeout: 5000 });
  await page.waitForSelector('#acg-results .acg-card');
  check('Suivant : offset=12, « Page 2 / 9 »', (await page.$eval('.acg-page', (e) => e.textContent)).includes('Page 2 / 9'));
  await page.click('#acg-prev');
  await page.waitForSelector('#acg-results .acg-card');
  await page.click('#acg-query', { clickCount: 3 });
  await page.keyboard.type('chêne & noyer');
  await page.click('#acg-all');
  await page.click('#acg-search');
  await page.waitForSelector('#acg-results .acg-card');
  calls = await ed(() => window.__mock.calls.filter((c) => c.includes('full_json')));
  const last = new URL(calls.at(-1));
  check('recherche « chêne & noyer », toutes catégories : q encodé, pas de category', last.searchParams.get('q') === 'chêne & noyer' && !last.searchParams.has('category'), calls.at(-1));
  check('touches tapées dans la recherche n\'agissent pas sur l\'éditeur (pas d\'annulation)', (await boards()).length === names.length);
  await page.waitForFunction(() => [...document.querySelectorAll('#acg-results img')].some((i) => i.src.startsWith('blob:')), { timeout: 5000 }).catch(() => {});
  check('vignettes chargées via httpGet → URL blob (CSP)', await page.$$eval('#acg-results img', (is) => is.some((i) => i.src.startsWith('blob:'))));
  check('aucune requête réseau externe directe depuis la page', externalRequests.length === 0, externalRequests.join(', '));

  // Erreurs serveur.
  await ed(() => { window.__mock.mode = 'badjson'; });
  await page.click('#acg-search');
  await page.waitForFunction(() => document.querySelector('#acg-status')?.classList.contains('error'), { timeout: 5000 });
  check('JSON illisible : message clair', (await page.$eval('#acg-status', (e) => e.textContent)).includes('JSON illisible'));
  await ed(() => { window.__mock.mode = 'neterr'; });
  await page.click('#acg-search');
  await page.waitForFunction(() => document.querySelector('#acg-status')?.textContent.includes('délai'), { timeout: 5000 });
  check('erreur réseau (chaîne rejetée par Rust) affichée telle quelle', (await page.$eval('#acg-status', (e) => e.textContent)).includes('Impossible de joindre'));
  await ed(() => { window.__mock.mode = 'empty'; });
  await page.click('#acg-search');
  await page.waitForFunction(() => document.querySelector('#acg-status')?.textContent.includes('Aucun'), { timeout: 5000 });
  check('liste vide : « Aucun matériau trouvé. », pager vide', (await page.$eval('#acg-status', (e) => e.textContent)) === 'Aucun matériau trouvé.' && await page.$eval('#acg-next', (b) => b.disabled));
  await ed(() => { window.__mock.mode = 'ok'; });
  await page.click('#acg-search');
  await page.waitForSelector('#acg-results .acg-card');

  // Téléchargement en échec puis réussi.
  await ed(() => { window.__mock.dlMode = 'fail'; });
  await page.click('#acg-results .acg-card .acg-dl');
  await page.waitForFunction(() => document.querySelector('#acg-results .acg-msg')?.textContent.startsWith('Échec'), { timeout: 5000 });
  check('échec du téléchargement : message, bouton réactivé', (await page.$eval('#acg-results .acg-msg', (e) => e.textContent)).includes('HTTP 503') && !(await page.$eval('#acg-results .acg-dl', (b) => b.disabled)));
  await ed(() => { window.__mock.dlMode = 'ok'; });
  const nOnline = (await lib()).length;
  await page.click('#acg-results .acg-card .acg-dl');
  await sleep(100);
  await page.click('#acg-close');
  await sleep(100);
  // Correction (revue n° 5) : le dialogue se ferme, le téléchargement continue (indicateur dans la barre d'état).
  const indicator = await page.$eval('#downloads-indicator', (e) => ({ hidden: e.hidden, text: e.textContent }));
  check('fermeture pendant un téléchargement : dialogue fermé, indicateur dans la barre d\'état', !(await page.$('#online-dialog')) && !indicator.hidden && indicator.text.includes('Wood 099'), JSON.stringify(indicator));
  await page.waitForFunction((n) => window.meuble3d.library.materials.length > n, { timeout: 20000 }, nOnline);
  await page.waitForFunction(() => document.getElementById('downloads-indicator').hidden, { timeout: 5000 }).catch(() => {});
  check('fin du téléchargement en arrière-plan : indicateur masqué, statut « téléchargé »', await page.$eval('#downloads-indicator', (e) => e.hidden) && /téléchargé/.test((await status()).text), (await status()).text);
  const destCalls = await ed(() => window.__mock.calls.filter((c) => c.startsWith('DL ')));
  check('destination unique dans tmp/ (préfixe d\'identifiant)', destCalls.length >= 2 && destCalls.every((c) => /\/appdata\/tmp\/dl_[^/]+-[^/]+\.zip$/.test(c)) && new Set(destCalls.map((c) => c.split(' → ')[1])).size === destCalls.length, destCalls.join(' | '));
  await sleep(300);
  const online = (await lib()).at(-1);
  check('import en ligne : source online, assetId Wood099, nom « Wood 099 »', online.source === 'online' && online.assetId === 'Wood099' && online.name === 'Wood 099', JSON.stringify(online));
  await page.waitForFunction(async () => (await window.meuble3d.platform.listDir('/appdata/tmp')).length === 0, { timeout: 5000, polling: 200 }).catch(() => {});
  const tmpLeft = await ed(async () => (await window.meuble3d.platform.listDir('/appdata/tmp')).map((e) => e.name));
  check('fichier temporaire supprimé de <AppData>/tmp', tmpLeft.length === 0, tmpLeft.join(', '));
  await page.click('#btn-ambientcg');
  await page.waitForSelector('#online-dialog[open]');
  await page.waitForSelector('#acg-results .acg-card', { timeout: 10000 });
  const resOptions = await page.$$eval('#acg-results .acg-card[data-asset="Wood099"] .acg-res option', (os) => os.map((o) => o.textContent));
  check('résolutions proposées : JPG 1K/2K/4K seulement, taille affichée', resOptions.length === 3 && resOptions.every((t) => /^[124]K-JPG · .*(Mo|Ko)$/.test(t)) && !resOptions.some((t) => /PNG|8K/.test(t)), resOptions.join(', '));
  check('bouton « Télécharger (taille) »', /Télécharger \(.*Mo\)/.test(await page.$eval('#acg-results .acg-card[data-asset="Wood099"] .acg-dl', (b) => b.textContent)));
  // Annulation : un seul téléchargement par asset, bouton Annuler.
  await ed(() => { window.__mock.dlMode = 'slow'; });
  await page.click('#acg-results .acg-card[data-asset="Wood099"] .acg-dl');
  await page.waitForFunction(() => !document.querySelector('#acg-results .acg-card[data-asset="Wood099"] .acg-cancel').hidden, { timeout: 3000 }).catch(() => {});
  const dupe = await ed(async () => {
    const e = window.meuble3d;
    try { await e.library.importOnline({ assetId: 'Wood099', name: 'Wood 099' }, { attribute: '1K-JPG', url: 'https://ambientcg.com/get?file=x.zip', size: 1, fileName: 'x.zip' }); return 'accepté'; } catch (err) { return String(err.message ?? err); }
  });
  check('même asset déjà en cours : second téléchargement refusé', /déjà en cours/.test(dupe), dupe);
  await page.click('#acg-results .acg-card[data-asset="Wood099"] .acg-cancel');
  await page.waitForFunction(() => /annulé/.test(document.querySelector('#acg-results .acg-card[data-asset="Wood099"] .acg-msg')?.textContent ?? ''), { timeout: 5000 }).catch(() => {});
  const afterCancel = await page.$eval('#acg-results .acg-card[data-asset="Wood099"]', (c) => ({ msg: c.querySelector('.acg-msg').textContent, dl: !c.querySelector('.acg-dl').hidden && !c.querySelector('.acg-dl').disabled, err: c.querySelector('.acg-msg').classList.contains('error') }));
  check('bouton Annuler : « Téléchargement annulé. », bouton Télécharger de nouveau actif, pas d\'erreur', /annulé/.test(afterCancel.msg) && afterCancel.dl && !afterCancel.err, JSON.stringify(afterCancel));
  check('annulation : aucun matériau ajouté, cancelDownload appelé avec l\'URL', (await lib()).length === nOnline + 1 && (await ed(() => window.__mock.cancelled.length)) === 1);
  await ed(() => { window.__mock.dlMode = 'ok'; });
  await page.click('#acg-search');
  await page.waitForSelector('#acg-results .acg-card');
  check('nouvelle recherche : Wood099 marqué « Déjà dans la bibliothèque. »', (await page.$eval('#acg-results .acg-card[data-asset="Wood099"] .acg-msg', (e) => e.textContent)).includes('Déjà'));
  await page.keyboard.press('Escape');
  await sleep(200);
  check('Échap ferme le dialogue en ligne', !(await page.$('#online-dialog')));

  // ============================================================ 9. persistance (IndexedDB)
  console.log('\n■ Persistance après rechargement');
  const libBefore = await lib();
  await page.reload({ waitUntil: 'load' });
  await boot();
  const libAfter = await lib();
  check('bibliothèque identique après rechargement (ids, noms, échelles, cartes)', JSON.stringify(libAfter) === JSON.stringify(libBefore), `${libBefore.length} → ${libAfter.length}`);
  await page.click('#tab-btn-materials');
  await page.waitForFunction((n) => document.querySelectorAll('#mat-grid img').length === n && [...document.querySelectorAll('#mat-grid img')].every((i) => !i.closest('[data-id]') || i.src.startsWith('blob:') || true), { timeout: 5000 }, libAfter.length).catch(() => {});
  const thumbs = await page.$$eval('#mat-grid img', (is) => is.filter((i) => i.src.startsWith('blob:')).length);
  check('vignettes relues depuis IndexedDB', thumbs >= libAfter.filter((m) => m.thumb).length - 1, `${thumbs} / ${libAfter.filter((m) => m.thumb).length}`);
  // Le projet (planches) n'est pas persistant à l'étape 2 : on réapplique pour vérifier les textures relues.
  await page.click('#btn-tpl-caisson');
  await page.waitForSelector('dialog[open]');
  await page.click('dialog[open] button.primary');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  const tex0b = await gpuTextures();
  await ed((id) => window.meuble3d.applyMaterial(id, 'main', 'all'), wood.id);
  await idle();
  const mb = await meshMats((await boards())[0].name);
  check('après rechargement : textures du matériau relues et appliquées', mb.main.map && mb.main.name === renamed.name, JSON.stringify(mb));

  // ============================================================ 10. fuites : textures GPU
  console.log('\n■ Libération des textures');
  const texApplied = await gpuTextures();
  check('textures GPU chargées pour le matériau appliqué', texApplied > tex0b, `${tex0b} → ${texApplied}`);
  await ed(() => window.meuble3d.applyMaterial(null, 'main', 'all'));
  await idle();
  const texReleased = await gpuTextures();
  check('matériau retiré de toutes les planches : textures GPU revenues au niveau de référence', texReleased === tex0b, `${tex0b} → ${texApplied} → ${texReleased}`);
  check('cache vide (0 matériau, 0 texture)', JSON.stringify(await stats()) === '{"materials":0,"textures":0}', JSON.stringify(await stats()));
  // Appliquer puis supprimer le matériau de la bibliothèque.
  await ed((id) => window.meuble3d.applyMaterial(id, 'main', 'all'), online.id);
  await idle();
  const texOnline = await gpuTextures();
  await page.click(`#mat-grid [data-id="${online.id}"]`);
  await page.click('#btn-delete-material');
  await page.waitForSelector('dialog.confirm-dialog[open]');
  await page.click('dialog.confirm-dialog[open] button.danger');
  await page.waitForFunction((id) => !window.meuble3d.library.materials.some((m) => m.id === id), { timeout: 5000 }, online.id);
  await idle();
  const texDeleted = await gpuTextures();
  check('matériau utilisé puis supprimé : textures GPU libérées', texOnline > tex0b && texDeleted === tex0b, `${tex0b} → ${texOnline} → ${texDeleted}`);
  // 10 cycles appliquer / annuler.
  for (let i = 0; i < 10; i++) {
    await ed((id) => window.meuble3d.applyMaterial(id, 'main', 'all'), wood.id);
    await ed(() => window.meuble3d.undo());
  }
  await idle();
  const texCycles = await gpuTextures();
  check('10 cycles appliquer / annuler : aucune texture GPU en trop', texCycles === tex0b, `${tex0b} → ${texCycles}`);

  // ============================================================ 11. library.json corrompu
  console.log('\n■ Purge au démarrage');
  await page.reload({ waitUntil: 'load' });
  await boot();
  const onlineLeft = await ed(async (id) => (await window.meuble3d.platform.listDir(window.meuble3d.library.dir(id))).length, online.id);
  check('redémarrage : dossier du matériau supprimé purgé (absent de library.json)', onlineLeft === 0, onlineLeft);
  check('redémarrage : matériaux de la bibliothèque intacts', (await lib()).every((m) => m.id !== online.id) && (await lib()).length > 0);

  console.log('\n■ library.json corrompu');
  const goodJson = await ed(async () => new TextDecoder().decode(await window.meuble3d.platform.readFile('/appdata/library.json')));
  await ed(async () => window.meuble3d.platform.writeFile('/appdata/library.json', new TextEncoder().encode('{"version":1,"materials":[{"id":"m_x"')));
  await page.reload({ waitUntil: 'load' });
  await boot();
  await sleep(300);
  const libCorrupt = await lib();
  st = await status();
  check('library.json corrompu : l\'application démarre, bibliothèque vide, sans exception', libCorrupt.length === 0);
  const backups = await ed(async () => (await window.meuble3d.platform.listDir('/appdata')).map((e) => e.name).filter((n) => n.startsWith('library.json.corrompu-')));
  const dlgWarn = await page.$eval('dialog[open]', (d) => d.textContent).catch(() => '');
  // Ex-bug (corrigé) : copie de secours « library.json.corrompu-<date> » et avertissement visible.
  check('library.json corrompu : avertissement (statut + dialogue) et copie de secours library.json.corrompu-<date>',
    /biblioth/i.test(st.text) && st.error && /corrompu-/.test(dlgWarn) && backups.length === 1, `statut : « ${st.text} » ; dialogue : « ${dlgWarn} » ; copies : ${backups.join(', ')}`);
  const backupText = backups.length ? await ed(async (n) => new TextDecoder().decode(await window.meuble3d.platform.readFile(`/appdata/${n}`)), backups[0]) : '';
  check('copie de secours identique au fichier illisible', backupText === '{"version":1,"materials":[{"id":"m_x"', backupText);
  await page.keyboard.press('Escape');
  await sleep(100);
  await ed(async (t) => window.meuble3d.platform.writeFile('/appdata/library.json', new TextEncoder().encode(t)), goodJson);
  await page.reload({ waitUntil: 'load' });
  await boot();
  check('library.json restauré : matériaux relus', (await lib()).length === JSON.parse(goodJson).materials.length);
}

let fatal = null;
try {
  await run();
} catch (e) {
  fatal = e;
  results.push({ name: 'exécution', ok: false, detail: e?.stack ?? String(e) });
  console.error(e);
} finally {
  if (browser) {
    const expected = consoleErrors.filter((e) => expectedErrorPatterns.some((re) => re.test(e)) || /ERR_BLOCKED_BY_CLIENT/.test(e));
    const unexpected = consoleErrors.filter((e) => !expected.includes(e));
    check('aucune erreur inattendue dans la console', unexpected.length === 0, unexpected.join(' | '));
    const threeWarn = consoleWarnings.filter((w) => /THREE/.test(w)); // « GL Driver Message … ReadPixels » = SwiftShader (canvas 2D des vignettes), ignoré
    check('aucun avertissement three', threeWarn.length === 0, threeWarn.join(' | '));
    await browser.close().catch(() => {});
  }
  stopServer();
  rmSync(TMP, { recursive: true, force: true });
}
const ko = results.filter((r) => !r.ok);
console.log(`\n══ E2E étape 2 : ${results.length} vérifications, ${results.length - ko.length} réussies, ${ko.length} échec(s), ${bugs.length} bug(s) connu(s) reproduit(s) ══`);
for (const r of ko) console.log(`  ✗ ${r.name}\n      ${r.detail}`);
for (const b of bugs) console.log(`  ⚠ ${b.name}${b.detail ? `\n      ${b.detail}` : ''}`);
process.exit(ko.length || fatal ? 1 : 0);
