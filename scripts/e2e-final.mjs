// Test de bout en bout FINAL (agent TESTEUR) : un scénario utilisateur complet, par l'interface réelle,
// Chrome headless + puppeteer-core.
// Nouveau → gabarits caisson + étagère → import du ZIP fixture et de l'image → faces/chants par les
// boutons « Appliquer » et le panneau Propriétés → fil 90 et échelle → renommage → Enregistrer →
// modification → Nouveau (dialogue à 3 boutons : Annuler puis Continuer sans enregistrer) → Ouvrir →
// comparaison → CSV (contenu exact ligne à ligne) → PNG (taille, validité, sélection/gizmo absents)
// → GLB (relu par GLTFLoader DANS la page : nœuds, maillages, matériaux, textures, échelle 0,001).
// Aucune erreur console ni dialogue natif.
// Usage : node scripts/e2e-final.mjs        SKIP_BUILD=1 node scripts/e2e-final.mjs (réutilise dist/)
// Serveur : vite preview sur 127.0.0.1:4340 (doit être libre), arrêté à la fin. Code 0 si tout passe.
import puppeteer from 'puppeteer-core';
import JSZip from 'jszip';
import { spawn, execSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve, normalize } from 'node:path';
import { tmpdir } from 'node:os';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4340;
const ZIP = resolve(ROOT, 'tests/fixtures/Wood900_1K-JPG.zip');
const WALNUT = resolve(ROOT, 'tests/fixtures/noyer-teinte.jpg');
const THREE_DIR = resolve(ROOT, 'node_modules/three');
const DL = mkdtempSync(join(tmpdir(), 'm3d-final-dl-'));
const WORK = mkdtempSync(join(tmpdir(), 'm3d-final-work-'));
const PROJECT_NAME = 'Meuble final « été » ; n°1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
let section = '';
function check(name, cond, detail = '') {
  results.push({ name: `${section} › ${name}`, ok: !!cond, detail: cond ? '' : String(detail) });
  console.log(`${cond ? '  ✓' : '  ✗'} ${name}${cond ? '' : `  — ${detail}`}`);
}
function begin(t) { section = t; console.log(`\n■ ${t}`); }
/** Bug connu : reproduit → signalé sans faire échouer la suite ; disparu → signalé « corrigé ? ». */
const bugs = [];
function knownBug(name, reproduced, detail = '') {
  bugs.push({ name: `${section} › ${name}`, reproduced: !!reproduced, detail: String(detail) });
  console.log(reproduced ? `  ⚠ BUG reproduit : ${name} — ${detail}` : `  ✓ (bug connu non reproduit, corrigé ?) ${name}`);
}

// ------------------------------------------------------------------ serveur
let server = null;
async function isUp(url) { try { return (await fetch(url)).ok; } catch { return false; } }
async function startServer() {
  const url = `http://127.0.0.1:${PORT}/`;
  if (await isUp(url)) throw new Error(`Le port ${PORT} est déjà occupé.`);
  if (process.env.SKIP_BUILD !== '1') {
    console.log('Construction (npm run build)…');
    execSync('npm run build', { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
  }
  server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { cwd: ROOT, detached: true, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) { if (await isUp(url)) return url; await sleep(200); }
  throw new Error('vite preview ne répond pas.');
}
function stopServer() {
  if (server && server.exitCode === null) { try { process.kill(-server.pid, 'SIGTERM'); } catch { /* déjà arrêté */ } }
  server = null;
}
process.on('SIGINT', () => { stopServer(); process.exit(130); });

// ------------------------------------------------------------------ téléchargements (CDP)
async function setupDownloads(browser) {
  const cdp = await browser.target().createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL, eventsEnabled: true });
  const seen = new Set(readdirSync(DL));
  let count = 0;
  const waiters = [];
  const done = [];
  cdp.on('Browser.downloadProgress', (e) => {
    if (e.state !== 'completed') return;
    for (const f of readdirSync(DL).filter((x) => !seen.has(x) && !x.endsWith('.crdownload'))) {
      const dest = join(WORK, `dl${++count}-${f}`);
      renameSync(join(DL, f), dest);
      const item = { name: f, path: dest };
      const w = waiters.shift();
      if (w) w(item); else done.push(item);
    }
  });
  return {
    next(timeout = 30000) {
      if (done.length) return Promise.resolve(done.shift());
      return new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('Téléchargement non reçu.')), timeout);
        waiters.push((item) => { clearTimeout(t); res(item); });
      });
    },
  };
}

/** PNG valide : signature, IHDR en premier, CRC de chaque bloc, IEND final. */
function pngCheck(buf) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  if (!buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { valid: false, why: 'signature' };
  let o = 8; let first = null; let ihdr = null; let last = null; let badCrc = 0;
  while (o + 12 <= buf.length) {
    const len = buf.readUInt32BE(o); const type = buf.toString('latin1', o + 4, o + 8);
    if (o + 12 + len > buf.length) return { valid: false, why: 'bloc tronqué' };
    if (crc(buf.subarray(o + 4, o + 8 + len)) !== buf.readUInt32BE(o + 8 + len)) badCrc++;
    first ??= type; last = type;
    if (type === 'IHDR') ihdr = { width: buf.readUInt32BE(o + 8), height: buf.readUInt32BE(o + 12), colorType: buf[o + 17] };
    o += 12 + len;
    if (type === 'IEND') break;
  }
  return { valid: first === 'IHDR' && last === 'IEND' && badCrc === 0 && o === buf.length, ...ihdr, badCrc };
}

// ------------------------------------------------------------------ CSV attendu (calculé à la main
// depuis les gabarits par défaut : caisson 600 × 720 × 560, ép. 18, fond 5 ; étagère 800 × 1800 × 300,
// ép. 18, 4 tablettes. Caisson : faces Wood900, chants noyer ; « Caisson — Dessus » fil 90.
// Étagère : faces noyer. Totaux : noyer 2 × 1,8 × 0,3 + 6 × 0,764 × 0,3 = 2,4552 m² ;
// Wood900 2 × 0,72 × 0,555 + 2 × 0,564 × 0,555 + 0,72 × 0,6 = 1,85724 m².)
const EXPECTED_CSV = [
  'Nom;Longueur (mm);Largeur (mm);Épaisseur (mm);Matériau;Chants;Sens du fil;Quantité',
  'Étagère — Montant gauche, Étagère — Montant droit;1800;300;18;noyer-teinte;Identique aux faces;Long;2',
  'Étagère — Dessous, Étagère — Dessus, Étagère — Tablette 1, Étagère — Tablette 2, Étagère — Tablette 3, Étagère — Tablette 4;764;300;18;noyer-teinte;Identique aux faces;Long;6',
  'Caisson — Côté gauche, Caisson — Côté droit;720;555;18;Wood900;noyer-teinte;Long;2',
  'Caisson — Dessous;564;555;18;Wood900;noyer-teinte;Long;1',
  'Caisson — Dessus;555;564;18;Wood900;noyer-teinte;Travers (90°);1',
  'Caisson — Fond;720;600;5;Wood900;noyer-teinte;Long;1',
  '',
  'Matériau;Surface (m²);Pièces',
  'noyer-teinte;2,455;8',
  'Wood900;1,857;5',
  '',
];

// ------------------------------------------------------------------ parcours
let browser = null;
const consoleErrors = [];
function watch(page, label) {
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`[${label}] ${m.text()}`); });
  page.on('pageerror', (e) => consoleErrors.push(`[${label}] [pageerror] ${e.message}`));
  page.on('dialog', async (d) => { consoleErrors.push(`[${label}] [dialogue natif interdit] ${d.type()} : ${d.message()}`); await d.dismiss(); });
}

/** Sert three (build + examples/jsm) sous /__three/ pour charger GLTFLoader dans la page. */
async function serveThree(page, url) {
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith(`${url}__three/`)) { void req.continue(); return; }
    const rel = decodeURIComponent(u.slice(`${url}__three/`.length).split('?')[0]);
    const file = normalize(join(THREE_DIR, rel));
    if (!file.startsWith(THREE_DIR) || !existsSync(file)) { void req.respond({ status: 404, body: '' }); return; }
    let body = readFileSync(file, 'utf8');
    body = body.replace(/from\s+(['"])three\1/g, `from '${url}__three/build/three.module.js'`);
    void req.respond({ status: 200, contentType: 'text/javascript; charset=utf-8', body });
  });
}

async function run() {
  const url = await startServer();
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME ?? '/usr/bin/google-chrome',
    headless: 'new',
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--no-proxy-server', '--window-size=1400,900'],
    defaultViewport: { width: 1400, height: 900, deviceScaleFactor: 1 },
    env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' },
  });
  const downloads = await setupDownloads(browser);
  const page = await browser.newPage();
  watch(page, 'final');
  await serveThree(page, url);
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.meuble3d);
  await page.evaluate(() => window.meuble3d.ready);

  const ed = (fn, ...args) => page.evaluate(fn, ...args);
  const boards = () => ed(() => JSON.parse(JSON.stringify(window.meuble3d.project.boards)));
  const lib = () => ed(() => JSON.parse(JSON.stringify(window.meuble3d.library.materials)));
  const title = () => page.title();
  const menu = async (id) => {
    await page.click('#btn-file-menu');
    await page.waitForSelector(`#${id}`, { visible: true });
    await page.click(`#${id}`);
  };
  const typeInto = async (sel, text) => {
    await page.click(sel, { clickCount: 3 });
    await page.$eval(sel, (e) => e.select());
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
    await sleep(80);
  };
  /** Sélection par la liste des planches : clic, puis Maj+clic sur les suivantes. */
  const selectByList = async (predicateSrc) => {
    const ids = await ed((src) => window.meuble3d.project.boards.filter(new Function('b', `return ${src}`)).map((b) => b.id), predicateSrc);
    for (const [i, id] of ids.entries()) {
      if (i) await page.keyboard.down('Shift');
      await page.click(`#board-list li[data-id="${id}"]`);
      if (i) await page.keyboard.up('Shift');
    }
    return ids;
  };
  const selection = () => ed(() => [...window.meuble3d.selection]);

  // -------------------------------------------------------------- 1. Nouveau + gabarits
  begin('Nouveau, gabarits');
  await menu('menu-new');
  await sleep(100);
  check('Nouveau sur un projet vierge : aucun dialogue', !(await page.$('dialog[open]')));
  check('titre « Sans titre — Meuble3D »', (await title()) === 'Sans titre — Meuble3D', await title());
  for (const btn of ['#btn-tpl-caisson', '#btn-tpl-etagere']) {
    await page.click(btn);
    await page.waitForSelector('dialog[open]');
    await page.click('dialog[open] button.primary');
    await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  }
  const B0 = await boards();
  check('caisson (5) + étagère (8) = 13 planches, liste à jour', B0.length === 13 && (await page.$$('#board-list li[data-id]')).length === 13, B0.length);
  check('rotations nulles (gabarits)', B0.every((b) => b.rotation.every((r) => r === 0)));

  // -------------------------------------------------------------- 2. matériaux
  begin('Import du ZIP fixture et de l\'image');
  await page.click('#tab-btn-materials');
  for (const f of [ZIP, WALNUT]) {
    const n0 = (await lib()).length;
    const [chooser] = await Promise.all([page.waitForFileChooser({ timeout: 5000 }), page.click('#btn-import-material')]);
    await chooser.accept([f]);
    await page.waitForFunction((n) => window.meuble3d.library.materials.length > n, { timeout: 20000 }, n0);
    await page.waitForFunction(() => document.querySelector('.mat-busy')?.hidden, { timeout: 20000 });
  }
  const L0 = await lib();
  const wood = L0.find((m) => m.name === 'Wood900');
  const walnut = L0.find((m) => m.name === 'noyer-teinte');
  check('Wood900 (cartes) et noyer-teinte (teinte) importés', wood && walnut && wood.maps.color && wood.maps.normal && walnut.maps.color, JSON.stringify(L0.map((m) => [m.name, Object.keys(m.maps)])));
  check('vignettes « __thumb.png »', wood?.thumb === '__thumb.png' && walnut?.thumb === '__thumb.png', `${wood?.thumb} ${walnut?.thumb}`);
  check('tuiles affichées', (await page.$$('#mat-grid .mat-tile')).length === 2);

  begin('Application faces / chants (interface)');
  const cais = await selectByList("b.name.startsWith('Caisson')");
  check('sélection des 5 planches du caisson par la liste (Maj+clic)', JSON.stringify(await selection()) === JSON.stringify(cais) && cais.length === 5, JSON.stringify(await selection()));
  await page.click(`#mat-grid .mat-tile[data-id="${wood.id}"]`);
  await page.waitForSelector('[data-apply="main-selection"]:not([disabled])');
  await page.click('[data-apply="main-selection"]');
  await page.click(`#mat-grid .mat-tile[data-id="${walnut.id}"]`);
  await page.waitForSelector('[data-apply="edge-selection"]:not([disabled])');
  await page.click('[data-apply="edge-selection"]');
  const eta = await selectByList("b.name.startsWith('Étagère')");
  // Double-clic sur une vignette NON active = faces de la sélection (le panneau Propriétés ne gère
  // qu'une planche). Le premier clic change la vignette active (la grille est reconstruite).
  await page.click(`#mat-grid .mat-tile[data-id="${wood.id}"]`);
  await page.click(`#mat-grid .mat-tile[data-id="${walnut.id}"]`, { count: 2 });
  await sleep(100);
  const B1 = await boards();
  check('caisson : faces Wood900 + chants noyer', B1.filter((b) => cais.includes(b.id)).every((b) => b.materialId === wood.id && b.edgeMaterialId === walnut.id));
  check('étagère : faces noyer (double-clic sur la vignette, sélection multiple), chants par défaut', B1.filter((b) => eta.includes(b.id)).every((b) => b.materialId === walnut.id && b.edgeMaterialId === null));

  begin('Réglages fil et échelle');
  const top = B1.find((b) => b.name === 'Caisson — Dessus');
  await page.click(`#board-list li[data-id="${top.id}"]`);
  await page.click('#tab-btn-props');
  await page.waitForSelector('#prop-grain');
  check('panneau Propriétés : matériaux de la planche affichés', (await page.$eval('#prop-material', (e) => e.value)) === wood.id && (await page.$eval('#prop-edge-material', (e) => e.value)) === walnut.id);
  await page.select('#prop-grain', '90');
  await sleep(50);
  await typeInto('#prop-scale', '500');
  await page.click('#tab-btn-materials');
  await page.click(`#mat-grid .mat-tile[data-id="${walnut.id}"]`);
  await page.waitForSelector('#mat-scale');
  await typeInto('#mat-scale', '600');
  const topNow = (await boards()).find((b) => b.id === top.id);
  check('« Caisson — Dessus » : fil 90, échelle 500 mm', topNow.grain === 90 && topNow.texScaleMm === 500, JSON.stringify(topNow));
  check('noyer-teinte : échelle 600 mm dans la bibliothèque', (await lib()).find((m) => m.id === walnut.id).scaleMm === 600);
  await ed(() => window.meuble3d.resolver.idle());
  await page.click('#project-name', { clickCount: 3 });
  await page.$eval('#project-name', (e) => e.select());
  await page.keyboard.type(PROJECT_NAME);
  await page.keyboard.press('Enter');
  await sleep(80);
  check('projet renommé, titre marqué *', (await title()) === `${PROJECT_NAME}* — Meuble3D`, await title());

  // -------------------------------------------------------------- 3. enregistrer
  begin('Enregistrer');
  await ed(() => window.meuble3d.select(null));
  await menu('menu-save');
  const saved = await downloads.next();
  const savedBoards = await boards();
  const savedLib = await lib();
  check('fichier « Meuble final « été » ; n°1.meuble3d »', saved.name === `${PROJECT_NAME}.meuble3d`, saved.name);
  await page.waitForFunction(() => !document.title.includes('*'), { timeout: 5000 }).catch(() => {});
  check('titre sans * après enregistrement', (await title()) === `${PROJECT_NAME} — Meuble3D`, await title());
  const zip = await JSZip.loadAsync(readFileSync(saved.path));
  const pj = JSON.parse(await zip.file('project.json').async('string'));
  check('project.json : 13 planches identiques, 2 matériaux, échelle 600 du noyer', JSON.stringify(pj.boards) === JSON.stringify(savedBoards) && pj.materials.length === 2 && pj.materials.find((m) => m.id === walnut.id)?.scaleMm === 600);

  // -------------------------------------------------------------- 4. Nouveau avec confirmation
  begin('Nouveau : confirmation à 3 boutons');
  await page.click('#btn-add');
  check('modification → *', (await title()).includes('*'));
  await menu('menu-new');
  await page.waitForSelector('.confirm-dialog[open]');
  const btns = await page.$$eval('.confirm-dialog[open] .actions button', (bs) => bs.map((b) => [b.id, b.textContent]));
  check('3 boutons : Annuler / Continuer sans enregistrer / Enregistrer', JSON.stringify(btns) === JSON.stringify([['discard-cancel', 'Annuler'], ['discard-ok', 'Continuer sans enregistrer'], ['discard-save', 'Enregistrer']]), JSON.stringify(btns));
  check('message nomme le projet', (await page.$eval('.confirm-dialog[open]', (e) => e.textContent)).includes(`« ${PROJECT_NAME} »`));
  await page.click('#discard-cancel');
  await sleep(100);
  check('Annuler : 14 planches conservées', (await boards()).length === 14);
  await menu('menu-new');
  await page.waitForSelector('.confirm-dialog[open]');
  await page.keyboard.press('Escape');
  await sleep(100);
  check('Échap = Annuler', !(await page.$('.confirm-dialog[open]')) && (await boards()).length === 14);
  await menu('menu-new');
  await page.waitForSelector('.confirm-dialog[open]');
  await page.click('#discard-ok');
  await sleep(150);
  check('Continuer sans enregistrer : projet vide « Sans titre », historique vide', (await boards()).length === 0 && (await title()) === 'Sans titre — Meuble3D' && await ed(() => !window.meuble3d.history.canUndo && !window.meuble3d.history.canRedo), await title());

  // -------------------------------------------------------------- 5. ouvrir et comparer
  begin('Ouvrir et comparer');
  await page.click('#btn-file-menu');
  await page.waitForSelector('#menu-open', { visible: true });
  {
    const [chooser] = await Promise.all([page.waitForFileChooser({ timeout: 8000 }), page.click('#menu-open')]);
    await chooser.accept([saved.path]);
  }
  await page.waitForFunction(() => window.meuble3d.project.boards.length > 0, { timeout: 20000 });
  await ed(() => window.meuble3d.resolver.idle());
  await sleep(200);
  check('aucun avertissement à l\'ouverture', !(await page.$('.info-dialog[open]')));
  check('planches identiques (ids, dimensions, positions, matériaux, fil, échelle)', JSON.stringify(await boards()) === JSON.stringify(savedBoards));
  check('nom restauré, titre sans *', (await ed(() => window.meuble3d.project.name)) === PROJECT_NAME && (await title()) === `${PROJECT_NAME} — Meuble3D`, await title());
  check('bibliothèque inchangée (matériaux réutilisés)', JSON.stringify(await lib()) === JSON.stringify(savedLib), JSON.stringify((await lib()).map((m) => m.id)));
  const rendered = await ed((w, n) => {
    const ms = window.meuble3d.viewer.boardsGroup.children.filter((x) => x.isMesh);
    const side = ms.find((x) => x.name === 'Caisson — Côté gauche');
    const shelf = ms.find((x) => x.name === 'Étagère — Tablette 1');
    return { n: ms.length, side: [side.material[0].name, !!side.material[0].map, side.material[1].name], shelf: shelf.material[0].name };
  }, wood.id, walnut.id);
  check('scène : 13 maillages, textures appliquées', rendered.n === 13 && rendered.side[0] === 'Wood900' && rendered.side[1] && rendered.side[2] === 'noyer-teinte' && rendered.shelf === 'noyer-teinte', JSON.stringify(rendered));

  // -------------------------------------------------------------- 6. CSV
  begin('Export CSV (contenu exact)');
  await menu('menu-csv');
  await page.waitForSelector('.cutlist-dialog[open]');
  const preview = await page.$$eval('#cutlist-table tbody tr', (rows) => rows.map((r) => [...r.cells].map((c) => c.textContent).join(';')));
  check('aperçu HTML = lignes du CSV', JSON.stringify(preview) === JSON.stringify(EXPECTED_CSV.slice(1, 7)), JSON.stringify(preview));
  await page.click('#btn-cutlist-export');
  const csvDl = await downloads.next();
  const csvBuf = readFileSync(csvDl.path);
  check('nom « … - découpe.csv »', csvDl.name === `${PROJECT_NAME} - découpe.csv`, csvDl.name);
  check('BOM UTF-8 (EF BB BF) unique', csvBuf[0] === 0xef && csvBuf[1] === 0xbb && csvBuf[2] === 0xbf && csvBuf.indexOf(Buffer.from([0xef, 0xbb, 0xbf]), 3) === -1);
  const csv = csvBuf.toString('utf8').slice(1);
  check('fins de ligne CRLF uniquement', !/\r(?!\n)|(?<!\r)\n/.test(csv));
  const lines = csv.split('\r\n');
  check(`${EXPECTED_CSV.length} lignes`, lines.length === EXPECTED_CSV.length, lines.length);
  for (let i = 0; i < Math.max(lines.length, EXPECTED_CSV.length); i++) {
    check(`ligne ${i + 1}`, lines[i] === EXPECTED_CSV[i], `reçu ${JSON.stringify(lines[i])} attendu ${JSON.stringify(EXPECTED_CSV[i])}`);
  }

  // -------------------------------------------------------------- 7. PNG
  begin('Export PNG');
  const base = await ed(() => window.meuble3d.viewer.viewPixelSize());
  // Sélection active + gizmo affichés à l'écran.
  await page.click(`#board-list li[data-id="${savedBoards.find((b) => b.name === 'Caisson — Côté gauche').id}"]`);
  await ed(() => window.meuble3d.select(window.meuble3d.project.boards.find((b) => b.name === 'Étagère — Montant gauche').id, true));
  await sleep(300);
  const canvasBox = await (await page.$('#viewport canvas')).boundingBox();
  const shotSel = await page.screenshot({ clip: canvasBox, encoding: 'base64' });
  const exportPng = async (size) => {
    await menu('menu-png');
    await page.waitForSelector('.png-dialog[open]');
    await page.click(`#png-size-${size}`);
    // Fond opaque, sol inclus (état par défaut ; décoché si une exécution précédente l'a changé).
    if (await page.$eval('#png-transparent', (e) => e.checked)) await page.click('#png-transparent');
    if (!(await page.$eval('#png-ground', (e) => e.checked))) await page.click('#png-ground');
    await page.click('#btn-png-export');
    const dl = await downloads.next(60000);
    return { name: dl.name, buf: readFileSync(dl.path) };
  };
  const pngSel = await exportPng(1);
  check('sélection (2 planches) et gizmo toujours actifs après l\'export', (await selection()).length === 2 && await ed(() => window.meuble3d.gizmo.controls.getHelper().visible !== false));
  await ed(() => window.meuble3d.select(null));
  await sleep(300);
  const shotNone = await page.screenshot({ clip: canvasBox, encoding: 'base64' });
  const pngNone = await exportPng(1);
  const png2 = await exportPng(2);
  const info1 = pngCheck(pngSel.buf);
  const info2 = pngCheck(png2.buf);
  check('nom « ….png »', pngSel.name === `${PROJECT_NAME}.png`, pngSel.name);
  check('PNG valides (signature, IHDR, CRC de tous les blocs, IEND final)', info1.valid && info2.valid && pngCheck(pngNone.buf).valid, JSON.stringify([info1, info2]));
  check(`1× = taille de la vue (${base.width} × ${base.height})`, info1.width === base.width && info1.height === base.height, `${info1.width} × ${info1.height}`);
  check(`2× = ${base.width * 2} × ${base.height * 2}`, info2.width === base.width * 2 && info2.height === base.height * 2, `${info2.width} × ${info2.height}`);
  check('capture écran de même taille que la vue (comparaison possible)', canvasBox.width === base.width && canvasBox.height === base.height, JSON.stringify(canvasBox));
  const px = await ed(async (imgs) => {
    const load = async (b64) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const g = c.getContext('2d');
      g.drawImage(bmp, 0, 0);
      return g.getImageData(0, 0, bmp.width, bmp.height).data;
    };
    const [sSel, sNone, eSel, eNone] = await Promise.all(imgs.map(load));
    // Orange du contour/voile de sélection (0xffa040 / 0xff8a1f) ; rouge/vert/bleu saturés du gizmo.
    const orange = (d) => { let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 220 && d[i + 1] > 100 && d[i + 1] < 190 && d[i + 2] < 110) n++; return n; };
    const gizmo = (d) => { let n = 0; for (let i = 0; i < d.length; i += 4) { const [r, g, b] = [d[i], d[i + 1], d[i + 2]]; if ((r > 200 && g < 70 && b < 70) || (g > 200 && r < 90 && b < 90) || (b > 200 && r < 90 && g < 120)) n++; } return n; };
    let diff = 0; let maxDelta = 0;
    for (let i = 0; i < eSel.length; i += 4) {
      const d = Math.max(Math.abs(eSel[i] - eNone[i]), Math.abs(eSel[i + 1] - eNone[i + 1]), Math.abs(eSel[i + 2] - eNone[i + 2]));
      if (d > 8) diff++;
      maxDelta = Math.max(maxDelta, d);
    }
    const corner = (d) => [d[0], d[1], d[2], d[3]];
    return {
      orange: { shotSel: orange(sSel), shotNone: orange(sNone), exportSel: orange(eSel), exportNone: orange(eNone) },
      gizmo: { shotSel: gizmo(sSel), shotNone: gizmo(sNone), exportSel: gizmo(eSel), exportNone: gizmo(eNone) },
      diff, maxDelta, cornerExport: corner(eSel), cornerShot: corner(sNone),
    };
  }, [shotSel, shotNone, pngSel.buf.toString('base64'), pngNone.buf.toString('base64')]);
  console.log('    pixels :', JSON.stringify(px));
  check('à l\'écran : la sélection est bien visible (pixels orange)', px.orange.shotSel > px.orange.shotNone + 200, JSON.stringify(px.orange));
  check('à l\'écran : le gizmo est bien visible (axes saturés)', px.gizmo.shotSel > px.gizmo.shotNone + 100, JSON.stringify(px.gizmo));
  check('PNG exporté avec sélection : aucun pixel orange de sélection en plus', px.orange.exportSel <= px.orange.exportNone + 5, JSON.stringify(px.orange));
  check('PNG exporté avec sélection : aucun pixel du gizmo en plus', px.gizmo.exportSel <= px.gizmo.exportNone + 5, JSON.stringify(px.gizmo));
  check('PNG avec sélection ≈ PNG sans sélection (pixels différents < 0,1 %)', px.diff < (base.width * base.height) / 1000, `${px.diff} pixels, écart max ${px.maxDelta}`);
  check('pixel connu : coin = couleur de fond de la vue (opaque)', px.cornerExport[3] === 255 && px.cornerExport.slice(0, 3).every((v, i) => Math.abs(v - px.cornerShot[i]) <= 3), `${px.cornerExport} / ${px.cornerShot}`);
  check('taille du canvas restaurée', JSON.stringify(await ed(() => window.meuble3d.viewer.viewPixelSize())) === JSON.stringify(base));

  // -------------------------------------------------------------- 8. GLB relu dans la page
  begin('Export GLB (relecture GLTFLoader dans la page)');
  await menu('menu-glb');
  const glbDl = await downloads.next(60000);
  check('nom « ….glb »', glbDl.name === `${PROJECT_NAME}.glb`, glbDl.name);
  const glbB64 = readFileSync(glbDl.path).toString('base64');
  const g = await ed(async (b64, threeBase) => {
    const THREE = await import(`${threeBase}build/three.module.js`);
    const { GLTFLoader } = await import(`${threeBase}examples/jsm/loaders/GLTFLoader.js`);
    const buf = await (await fetch(`data:model/gltf-binary;base64,${b64}`)).arrayBuffer();
    const gltf = await new Promise((res, rej) => new GLTFLoader().parse(buf, '', res, rej));
    const scene = gltf.scene;
    scene.updateMatrixWorld(true);
    const root = scene.children[0];
    const meshes = [];
    scene.traverse((o) => { if (o.isMesh) meshes.push(o); });
    // Nœuds de planches : enfants directs de la racine (un groupe par planche : 2 primitives).
    const boardNodes = root.children.map((n) => {
      const box = new THREE.Box3().setFromObject(n);
      const s = box.getSize(new THREE.Vector3());
      const c = box.getCenter(new THREE.Vector3());
      const prims = n.isMesh ? [n] : n.children.filter((x) => x.isMesh);
      return {
        name: n.userData.name ?? n.name,
        size: [s.x, s.y, s.z], center: [c.x, c.y, c.z],
        mats: prims.map((p) => p.material.name),
      };
    });
    const mats = {};
    for (const m of meshes) {
      const x = m.material;
      mats[x.name] = {
        type: x.type, map: !!x.map?.image, normalMap: !!x.normalMap?.image, roughnessMap: !!x.roughnessMap?.image,
        metalnessMap: !!x.metalnessMap?.image, aoMap: !!x.aoMap?.image, mapSize: x.map?.image ? [x.map.image.width, x.map.image.height] : null,
        normalScale: x.normalScale ? [x.normalScale.x, x.normalScale.y] : null, colorSpace: x.map?.colorSpace,
      };
    }
    const all = new THREE.Box3().setFromObject(scene).getSize(new THREE.Vector3());
    return {
      rootName: root.userData.name ?? root.name, rootScale: [root.scale.x, root.scale.y, root.scale.z], sceneCount: scene.children.length,
      meshCount: meshes.length, boardNodes, mats, total: [all.x, all.y, all.z], textures: gltf.parser.json.textures?.length ?? 0,
      images: (gltf.parser.json.images ?? []).map((i) => i.mimeType),
      primitivesPerMesh: (gltf.parser.json.meshes ?? []).map((m) => m.primitives.length),
      woodNormalScale: (() => { const m = gltf.parser.json.materials.find((x) => x.name === 'Wood900'); return m?.normalTexture ? (m.normalTexture.scale ?? 1) : null; })(),
    };
  }, glbB64, `${url}__three/`);
  const near = (a, b, eps = 1e-5) => Math.abs(a - b) <= eps;
  check('racine unique nommée comme le projet', g.sceneCount === 1 && g.rootName === PROJECT_NAME, `${g.sceneCount} ${g.rootName}`);
  check('échelle racine 0,001', g.rootScale.every((s) => near(s, 0.001, 1e-9)), JSON.stringify(g.rootScale));
  check('13 nœuds de planches, chacun avec ses maillages (primitives)', g.boardNodes.length === 13 && g.meshCount >= 13 && g.meshCount <= 26, `${g.boardNodes.length} / ${g.meshCount}`);
  // Corrigé (était un bug connu) : groupes de même matériau fusionnés → 2 primitives par planche
  // (faces, chants), ou 1 quand faces et chants ont le même matériau.
  check('1 ou 2 primitives par planche (faces, chants ; 1 si même matériau)', g.primitivesPerMesh.length === 13 && g.primitivesPerMesh.every((n) => n === 1 || n === 2), `primitives par maillage : ${g.primitivesPerMesh.join(', ')}`);
  check('noms des nœuds = noms des planches', JSON.stringify(g.boardNodes.map((n) => n.name).sort()) === JSON.stringify(savedBoards.map((b) => b.name).sort()), JSON.stringify(g.boardNodes.map((n) => n.name)));
  let dimsOk = true; let dimsDetail = '';
  for (const b of savedBoards) {
    const n = g.boardNodes.find((x) => x.name === b.name);
    const okSize = n && n.size.every((v, i) => near(v, b.size[i] / 1000));
    const okPos = n && n.center.every((v, i) => near(v, b.position[i] / 1000));
    if (!okSize || !okPos) { dimsOk = false; dimsDetail += `${b.name}: ${JSON.stringify(n?.size)} @ ${JSON.stringify(n?.center)} ; `; }
  }
  check('dimensions et positions de chaque planche en mètres (mm × 0,001)', dimsOk, dimsDetail);
  const minX = Math.min(...savedBoards.map((b) => b.position[0] - b.size[0] / 2));
  const maxX = Math.max(...savedBoards.map((b) => b.position[0] + b.size[0] / 2));
  const maxY = Math.max(...savedBoards.map((b) => b.position[1] + b.size[1] / 2));
  const minY = Math.min(...savedBoards.map((b) => b.position[1] - b.size[1] / 2));
  check(`encombrement total en mètres (${((maxX - minX) / 1000).toFixed(3)} × ${((maxY - minY) / 1000).toFixed(3)})`, near(g.total[0], (maxX - minX) / 1000) && near(g.total[1], (maxY - minY) / 1000) && near(g.total[1], 1.8), JSON.stringify(g.total));
  const sideNode = g.boardNodes.find((n) => n.name === 'Caisson — Côté gauche');
  const shelfNode = g.boardNodes.find((n) => n.name === 'Étagère — Tablette 1');
  const uniq = (a) => [...new Set(a ?? [])].sort();
  check('matériaux des primitives : côté = Wood900 (faces) + noyer-teinte (chants), tablette = noyer-teinte seul', JSON.stringify(uniq(sideNode?.mats)) === '["Wood900","noyer-teinte"]' && JSON.stringify(uniq(shelfNode?.mats)) === '["noyer-teinte"]', JSON.stringify([sideNode?.mats, shelfNode?.mats]));
  const w = g.mats.Wood900;
  check('Wood900 : MeshStandardMaterial avec couleur, normale, rugosité/métal, AO texturées', w && /MeshStandardMaterial|MeshPhysicalMaterial/.test(w.type) && w.map && w.normalMap && w.roughnessMap && w.aoMap, JSON.stringify(w));
  // GLTFLoader inverse lui-même normalScale.y (convention three sans tangentes) : on vérifie le JSON.
  check('Wood900 : texture couleur 1K décodée, sRGB ; normalTexture.scale positive ou absente dans le JSON', w?.mapSize?.[0] === 1024 && w.colorSpace === 'srgb' && g.woodNormalScale !== null && g.woodNormalScale > 0, JSON.stringify({ w, s: g.woodNormalScale }));
  check('noyer-teinte : texture couleur embarquée', g.mats['noyer-teinte']?.map, JSON.stringify(g.mats['noyer-teinte']));
  check('images embarquées en JPEG (sources JPG)', g.images.length >= 4 && g.images.includes('image/jpeg'), JSON.stringify(g.images));

  begin('Console');
  const relevant = consoleErrors.filter((e) => !/favicon/.test(e));
  check('aucune erreur console ni dialogue natif', relevant.length === 0, relevant.join(' | '));
}

let code = 0;
try {
  await run();
} catch (e) {
  console.error('\nERREUR :', e);
  results.push({ name: 'exécution', ok: false, detail: String(e) });
} finally {
  await browser?.close().catch(() => {});
  stopServer();
  for (const d of [DL, WORK]) if (existsSync(d)) rmSync(d, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} vérifications OK`);
for (const f of failed) console.log(`  ✗ ${f.name} — ${f.detail}`);
const repro = bugs.filter((b) => b.reproduced);
console.log(`Bugs connus reproduits : ${repro.length}/${bugs.length}`);
for (const b of repro) console.log(`  ⚠ ${b.name} — ${b.detail}`);
code = failed.length ? 1 : 0;
process.exit(code);
