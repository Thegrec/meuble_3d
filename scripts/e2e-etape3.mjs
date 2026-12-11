// Tests de bout en bout de l'étape 3 (sorties), Chrome headless + puppeteer-core, par l'interface réelle.
// Parcours : caisson + étagère, matériaux de la fixture (ZIP ambientCG + teinte), renommage, Ctrl+S
// (téléchargement intercepté par CDP Browser.setDownloadBehavior), rechargement, réouverture (Ctrl+O),
// ouverture dans un profil vierge (import des matériaux), conflit d'id, liste de découpe CSV, PNG 2×
// (+ transparent), GLB, confirmation « non enregistré », aide des raccourcis, fichiers refusés.
// Usage : node scripts/e2e-etape3.mjs [dossier_captures] [dossier_exemples]
//         SKIP_BUILD=1 node scripts/e2e-etape3.mjs …   (réutilise dist/)
// Serveur : vite preview sur 127.0.0.1:4330 (doit être libre), arrêté à la fin. Code de sortie 0 si tout passe.
import puppeteer from 'puppeteer-core';
import JSZip from 'jszip';
import { spawn, execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4330;
const CAPTURES = process.argv[2] ?? null;
const EXAMPLES = process.argv[3] ?? null;
const ZIP = resolve(ROOT, 'tests/fixtures/Wood900_1K-JPG.zip');
const WALNUT = resolve(ROOT, 'tests/fixtures/noyer-teinte.jpg');
const DL = mkdtempSync(join(tmpdir(), 'm3d-e2e3-dl-'));
const WORK = mkdtempSync(join(tmpdir(), 'm3d-e2e3-work-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
let section = '';
function check(name, cond, detail = '') {
  results.push({ name: `${section} › ${name}`, ok: !!cond, detail: cond ? '' : String(detail) });
  console.log(`${cond ? '  ✓' : '  ✗'} ${name}${cond ? '' : `  — ${detail}`}`);
}
function begin(t) { section = t; console.log(`\n■ ${t}`); }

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
/** Intercepte les téléchargements du navigateur dans DL ; `next()` attend le prochain fichier terminé. */
async function setupDownloads(browser) {
  const cdp = await browser.target().createCDPSession();
  // « allow » : Chrome enregistre sous le nom final (attribut download du lien) ; le fichier terminé
  // est repéré par différence avec le contenu précédent du dossier.
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL, eventsEnabled: true });
  const seen = new Set(readdirSync(DL));
  let count = 0;
  const waiters = [];
  const done = [];
  cdp.on('Browser.downloadProgress', (e) => {
    if (e.state !== 'completed') return;
    const fresh = readdirSync(DL).filter((f) => !seen.has(f) && !f.endsWith('.crdownload'));
    for (const f of fresh) {
      // Déplacé hors du dossier : un téléchargement suivant du même nom sera bien « nouveau ».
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

// ------------------------------------------------------------------ PNG / GLB (Node)
function pngInfo(buf) {
  const sig = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (!sig) return { valid: false };
  let o = 8; let ihdr = null; const idat = []; let iend = false;
  while (o + 8 <= buf.length) {
    const len = buf.readUInt32BE(o); const type = buf.toString('latin1', o + 4, o + 8);
    const data = buf.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') ihdr = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), depth: data[8], colorType: data[9] };
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') { iend = true; break; }
    o += 12 + len;
  }
  let firstPixel = null;
  try {
    const raw = inflateSync(Buffer.concat(idat));
    const bpp = ihdr.colorType === 6 ? 4 : 3;
    firstPixel = [...raw.subarray(1, 1 + bpp)]; // premier pixel de la première ligne : identique quel que soit le filtre
  } catch { /* ignoré */ }
  return { valid: !!ihdr && iend, ...ihdr, firstPixel };
}
function glbInfo(buf) {
  if (buf.readUInt32LE(0) !== 0x46546c67 || buf.readUInt32LE(4) !== 2 || buf.readUInt32LE(8) !== buf.length) return { valid: false };
  const jl = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== 0x4e4f534a) return { valid: false };
  const json = JSON.parse(buf.toString('utf8', 20, 20 + jl));
  const o = 20 + jl;
  const binLen = o < buf.length ? buf.readUInt32LE(o) : 0;
  const binType = o < buf.length ? buf.readUInt32LE(o + 4) : 0;
  return { valid: binType === 0x004e4942 && o + 8 + binLen === buf.length, json, binLen };
}

// ------------------------------------------------------------------ parcours
let browser = null;
const consoleErrors = [];

function watch(page, label) {
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`[${label}] ${m.text()}`); });
  page.on('pageerror', (e) => consoleErrors.push(`[${label}] [pageerror] ${e.message}`));
  page.on('dialog', async (d) => { consoleErrors.push(`[${label}] [dialogue natif interdit] ${d.type()} : ${d.message()}`); await d.dismiss(); });
}

async function run() {
  const url = await startServer();
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME ?? '/usr/bin/google-chrome',
    headless: 'new',
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--no-proxy-server', '--window-size=1600,900'],
    defaultViewport: { width: 1600, height: 900 },
    // Sans locale UTF-8, Chrome Linux remplace les noms de téléchargement non ASCII par « download ».
    env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' },
  });
  const downloads = await setupDownloads(browser);
  let page = await browser.newPage();
  watch(page, 'p1');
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
  const importVia = async (file) => {
    const n0 = (await lib()).length;
    const [chooser] = await Promise.all([page.waitForFileChooser({ timeout: 5000 }), page.click('#btn-import-material')]);
    await chooser.accept([file]);
    await page.waitForFunction((n) => window.meuble3d.library.materials.length > n, { timeout: 20000 }, n0);
    await page.waitForFunction(() => document.querySelector('.mat-busy')?.hidden, { timeout: 20000 });
  };
  const fillInput = async (sel, text) => {
    await page.click(sel);
    await page.$eval(sel, (e) => e.select());
    await page.keyboard.type(text);
  };
  const insertTemplate = async (btn) => {
    await page.click(btn);
    await page.waitForSelector('dialog[open]');
    await page.click('dialog[open] button.primary');
    await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  };
  /** Fichier › Ouvrir… puis choix du fichier. (Ctrl+O est vérifié à part : dans Chrome, un raccourci
   *  réservé ne donne pas toujours l'« activation utilisateur » exigée par <input type=file>.) */
  const openFile = async (p, file) => {
    await p.click('#btn-file-menu');
    await p.waitForSelector('#menu-open', { visible: true });
    const [chooser] = await Promise.all([p.waitForFileChooser({ timeout: 8000 }), p.click('#menu-open')]);
    await chooser.accept([file]);
  };

  // -------------------------------------------------------------- 1. meuble
  begin('Meuble et matériaux');
  check('titre initial « Sans titre — Meuble3D » sans *', (await title()) === 'Sans titre — Meuble3D', await title());
  await insertTemplate('#btn-tpl-caisson');
  await insertTemplate('#btn-tpl-etagere');
  const B0 = await boards();
  check('caisson + étagère insérés', B0.length >= 9, B0.length);
  check('titre marqué * après modification', (await title()).startsWith('Sans titre*'), await title());
  check('pastille de modification visible', await page.$eval('#dirty-mark', (e) => !e.hidden));
  await page.click('#tab-btn-materials');
  await importVia(ZIP);
  await importVia(WALNUT);
  const L0 = await lib();
  const wood = L0.find((m) => m.name === 'Wood900');
  const walnut = L0.find((m) => m.name === 'noyer-teinte');
  check('fixture ZIP + teinte importées', wood && walnut, JSON.stringify(L0.map((m) => m.name)));
  // Caisson : faces Wood900, chants noyer. Étagère : noyer.
  await ed((w, n) => {
    const e = window.meuble3d;
    const cais = e.project.boards.filter((b) => b.name.startsWith('Caisson')).map((b) => b.id);
    const eta = e.project.boards.filter((b) => b.name.startsWith('Étagère')).map((b) => b.id);
    e.updateBoards(cais, { materialId: w, edgeMaterialId: n });
    e.updateBoards(eta, { materialId: n });
    e.select(null);
  }, wood.id, walnut.id);
  // Une planche pivotée avec fil à 90° pour la liste de découpe.
  await ed(() => {
    const e = window.meuble3d;
    const b = e.project.boards.find((x) => x.name.startsWith('Caisson') && /Dessus/.test(x.name));
    e.updateBoards([b.id], { grain: 90 });
  });
  await ed(() => window.meuble3d.resolver.idle());

  // Renommage du projet par le champ de la barre d'outils.
  await fillInput('#project-name', 'Buffet salon é');
  await page.keyboard.press('Enter');
  await sleep(100);
  check('nom du projet éditable', (await ed(() => window.meuble3d.project.name)) === 'Buffet salon é');
  check('titre « Buffet salon é* — Meuble3D »', (await title()) === 'Buffet salon é* — Meuble3D', await title());
  await ed(() => window.meuble3d.undo());
  check('renommage annulable (Ctrl+Z)', (await ed(() => window.meuble3d.project.name)) === 'Sans titre');
  await ed(() => window.meuble3d.redo());
  check('rétabli', (await page.$eval('#project-name', (e) => e.value)) === 'Buffet salon é');

  // -------------------------------------------------------------- 2. enregistrement
  begin('Enregistrer (Ctrl+S)');
  await page.click('#viewport canvas', { offset: { x: 5, y: 5 } }).catch(() => {});
  await ed(() => window.meuble3d.select(null));
  await page.keyboard.down('Control'); await page.keyboard.press('s'); await page.keyboard.up('Control');
  const saved = await downloads.next();
  check('téléchargement « Buffet salon é.meuble3d »', saved.name === 'Buffet salon é.meuble3d', saved.name);
  await page.waitForFunction(() => !document.title.includes('*'), { timeout: 5000 }).catch(() => {});
  check('titre sans * après enregistrement', (await title()) === 'Buffet salon é — Meuble3D', await title());
  const savedBoards = await boards();
  const zip = await JSZip.loadAsync(readFileSync(saved.path));
  const entries = Object.keys(zip.files).filter((k) => !zip.files[k].dir).sort();
  const pj = JSON.parse(await zip.file('project.json').async('string'));
  check('project.json : format meuble3d v1, nom, createdWith', pj.format === 'meuble3d' && pj.version === 1 && pj.name === 'Buffet salon é' && /^Meuble3D/.test(pj.createdWith), JSON.stringify({ f: pj.format, v: pj.version, n: pj.name, c: pj.createdWith }));
  check('project.json : planches identiques au modèle', JSON.stringify(pj.boards) === JSON.stringify(savedBoards));
  check('project.json : 2 matériaux référencés seulement', pj.materials.length === 2 && pj.materials.some((m) => m.id === wood.id) && pj.materials.some((m) => m.id === walnut.id), JSON.stringify(pj.materials.map((m) => m.name)));
  check('project.json : vue enregistrée', pj.view?.view === 'orbit' && pj.view.camera?.position?.length === 3, JSON.stringify(pj.view));
  const expectFiles = [...new Set([...Object.values(wood.maps), wood.thumb])].map((f) => `materials/${wood.id}/${f}`);
  check('archive : cartes + vignette de Wood900', expectFiles.every((f) => entries.includes(f)), `${expectFiles} / ${entries}`);
  check('archive : fichiers de la teinte', entries.includes(`materials/${walnut.id}/${walnut.maps.color}`) && entries.includes(`materials/${walnut.id}/__thumb.png`), entries.join(', '));
  const colorBytes = await zip.file(`materials/${wood.id}/${wood.maps.color}`).async('uint8array');
  const fixtureColor = await (await JSZip.loadAsync(readFileSync(ZIP))).file(/_Color\.jpg$/i)[0].async('uint8array');
  check('archive : carte Color identique à la fixture', Buffer.from(colorBytes).equals(Buffer.from(fixtureColor)));
  const projectFile = join(WORK, 'Buffet salon é.meuble3d');
  copyFileSync(saved.path, projectFile);

  // -------------------------------------------------------------- 3. CSV
  begin('Liste de découpe CSV');
  await menu('menu-csv');
  await page.waitForSelector('.cutlist-dialog[open]');
  const table = await page.$$eval('#cutlist-table tbody tr', (rows) => rows.map((r) => [...r.cells].map((c) => c.textContent)));
  check('aperçu : tableau HTML affiché', table.length > 0, table.length);
  const sides = table.find((r) => r[0] === 'Caisson — Côté gauche, Caisson — Côté droit');
  check('aperçu : côtés du caisson regroupés (Qté 2)', sides && sides[7] === '2', JSON.stringify(table.map((r) => r[0])));
  if (CAPTURES) {
    mkdirSync(CAPTURES, { recursive: true });
    await sleep(200);
    await page.screenshot({ path: join(CAPTURES, 'etape3-decoupe.png') });
  }
  await page.click('#btn-cutlist-export');
  const csvDl = await downloads.next();
  const csvBuf = readFileSync(csvDl.path);
  const csv = csvBuf.toString('utf8');
  check('nom « Buffet salon é - découpe.csv »', csvDl.name === 'Buffet salon é - découpe.csv', csvDl.name);
  check('UTF-8 avec BOM', csvBuf[0] === 0xef && csvBuf[1] === 0xbb && csvBuf[2] === 0xbf);
  const lines = csv.replace(/^﻿/, '').split('\r\n');
  check('en-tête exact', lines[0] === 'Nom;Longueur (mm);Largeur (mm);Épaisseur (mm);Matériau;Chants;Sens du fil;Quantité', lines[0]);
  const sideLine = lines.find((l) => l.startsWith('Caisson — Côté gauche, Caisson — Côté droit;'));
  check('ligne regroupée des côtés : 720 × 555 × 18, Wood900, chants noyer, Qté 2', sideLine === 'Caisson — Côté gauche, Caisson — Côté droit;720;555;18;Wood900;noyer-teinte;Long;2', sideLine);
  const topLine = lines.find((l) => /^Caisson — Dessus;/.test(l));
  check('fil 90 : longueur = petite dimension, « Travers (90°) »', topLine && topLine.split(';')[1] === '555' && topLine.split(';')[6] === 'Travers (90°)', topLine);
  const blank = lines.indexOf('');
  check('section totaux après une ligne vide', blank > 1 && lines[blank + 1] === 'Matériau;Surface (m²);Pièces' && /^noyer-teinte;\d+,\d{3};\d+$/.test(lines[blank + 2] ?? '') && /^Wood900;\d+,\d{3};\d+$/.test(lines[blank + 3] ?? ''), lines.slice(blank, blank + 4).join(' | '));
  check('décimales à virgule (pas de point)', !lines.slice(1, blank).some((l) => /;\d+\.\d/.test(l)));
  const csvFile = join(WORK, 'exemple-decoupe.csv');
  copyFileSync(csvDl.path, csvFile);

  // -------------------------------------------------------------- 4. PNG
  begin('Export PNG');
  const base = await ed(() => window.meuble3d.viewer.viewPixelSize());
  await ed(() => { const e = window.meuble3d; e.select(e.project.boards[0].id); });
  await menu('menu-png');
  await page.waitForSelector('.png-dialog[open]');
  await page.click('#png-size-2');
  const info = await page.$eval('#png-info', (e) => e.textContent);
  check('dialogue : taille 2× annoncée', info.includes(`${base.width * 2} × ${base.height * 2}`), info);
  await page.click('#btn-png-export');
  const pngDl = await downloads.next(60000);
  const png = pngInfo(readFileSync(pngDl.path));
  check('PNG valide', png.valid, JSON.stringify(png));
  check(`taille 2× de la vue (${base.width * 2} × ${base.height * 2})`, png.width === base.width * 2 && png.height === base.height * 2, `${png.width} × ${png.height}`);
  check('sélection et gizmo restaurés après le rendu', await ed(() => { const e = window.meuble3d; return e.selection.length === 1 && e.gizmo.controls.getHelper().visible !== false; }));
  check('taille du canvas restaurée', JSON.stringify(await ed(() => window.meuble3d.viewer.viewPixelSize())) === JSON.stringify(base));
  const pngFile = join(WORK, 'rendu-2x.png');
  copyFileSync(pngDl.path, pngFile);
  // Variante transparente, sans sol, largeur personnalisée.
  await menu('menu-png');
  await page.waitForSelector('.png-dialog[open]');
  await page.click('#png-size-custom');
  await fillInput('#png-custom-width', '640');
  await page.click('#png-transparent');
  await page.click('#png-ground');
  await page.click('#btn-png-export');
  const pngT = pngInfo(readFileSync((await downloads.next(60000)).path));
  check('largeur personnalisée 640 px, rapport conservé', pngT.width === 640 && Math.abs(pngT.height - Math.round(640 * base.height / base.width)) <= 1, `${pngT.width} × ${pngT.height}`);
  check('fond transparent : RGBA, coin alpha 0', pngT.colorType === 6 && pngT.firstPixel?.[3] === 0, JSON.stringify(pngT));
  check('rendu normal : coin opaque (fond)', png.firstPixel && (png.colorType !== 6 || png.firstPixel[3] === 255), JSON.stringify(png.firstPixel));

  // -------------------------------------------------------------- 5. GLB
  begin('Export GLB');
  await menu('menu-glb');
  const glbDl = await downloads.next(60000);
  const glbBuf = readFileSync(glbDl.path);
  const glb = glbInfo(glbBuf);
  check('nom « Buffet salon é.glb »', glbDl.name === 'Buffet salon é.glb', glbDl.name);
  check('en-tête glTF 2.0 valide + bloc binaire', glb.valid, JSON.stringify({ len: glbBuf.length }));
  const nodes = glb.json?.nodes ?? [];
  const rootIdx = glb.json?.scenes?.[0]?.nodes?.[0];
  const root = nodes[rootIdx];
  const rootScale = root?.scale ?? (root?.matrix ? [root.matrix[0], root.matrix[5], root.matrix[10]] : null);
  check('nœud racine = nom du projet, échelle 0,001 (mm → m)', root?.name === 'Buffet salon é' && JSON.stringify(rootScale) === '[0.001,0.001,0.001]', JSON.stringify(root));
  check(`nœuds = ${savedBoards.length} planches + racine`, nodes.length === savedBoards.length + 1 && root?.children?.length === savedBoards.length, nodes.length);
  const names = new Set(nodes.map((n) => n.name));
  check('noms des nœuds = noms des planches', savedBoards.every((b) => names.has(b.name)));
  check('pas d\'aides (sol, grille, gizmo) dans le GLB', !nodes.some((n) => /Sol|Grid|Pivot|Gizmo/i.test(n.name ?? '')));
  const mats = glb.json?.materials ?? [];
  check('matériaux PBR : Wood900 + noyer-teinte', mats.some((m) => m.name === 'Wood900') && mats.some((m) => m.name === 'noyer-teinte') && mats.every((m) => m.pbrMetallicRoughness), JSON.stringify(mats.map((m) => m.name)));
  const woodMat = mats.find((m) => m.name === 'Wood900');
  check('Wood900 : couleur, normale, rugosité, AO texturées', woodMat?.pbrMetallicRoughness?.baseColorTexture && woodMat.normalTexture && woodMat.pbrMetallicRoughness.metallicRoughnessTexture && woodMat.occlusionTexture, JSON.stringify(woodMat));
  const images = glb.json?.images ?? [];
  check('images embarquées (bufferView, JPEG pour les cartes JPG)', images.length >= 4 && images.every((i) => i.bufferView !== undefined) && images.some((i) => i.mimeType === 'image/jpeg'), JSON.stringify(images));
  const posAcc = glb.json.accessors[glb.json.meshes[0].primitives[0].attributes.POSITION];
  check('sommets en mm (bornes > 1)', Math.max(...posAcc.max.map(Math.abs)) > 1, JSON.stringify(posAcc.max));
  const glbFile = join(WORK, 'exemple.glb');
  copyFileSync(glbDl.path, glbFile);

  // -------------------------------------------------------------- 6. réouverture après rechargement
  begin('Réouverture (même navigateur, bibliothèque conservée)');
  // Rechargement = nouvel onglet du même profil (même IndexedDB). page.reload() ne convient pas :
  // après une navigation, Chrome oublie l'interception du sélecteur de fichiers que Puppeteer croit active.
  await page.close();
  page = await browser.newPage();
  watch(page, 'p1b');
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.meuble3d);
  await page.evaluate(() => window.meuble3d.ready);
  check('après rechargement : projet vide', (await boards()).length === 0);
  await openFile(page, projectFile);
  await page.waitForFunction(() => window.meuble3d.project.boards.length > 0, { timeout: 20000 });
  await sleep(300);
  check('planches identiques (ids, dimensions, matériaux, fil…)', JSON.stringify(await boards()) === JSON.stringify(savedBoards));
  check('nom du projet restauré', (await ed(() => window.meuble3d.project.name)) === 'Buffet salon é');
  check('bibliothèque : matériaux réutilisés (pas de doublon)', (await lib()).length === 2, (await lib()).length);
  check('historique réinitialisé', await ed(() => !window.meuble3d.history.canUndo && !window.meuble3d.history.canRedo));
  check('titre sans *', (await title()) === 'Buffet salon é — Meuble3D', await title());
  await ed(() => window.meuble3d.resolver.idle());
  const tex = await ed(() => {
    const m = window.meuble3d.viewer.boardsGroup.children.find((x) => x.name === 'Caisson — Côté gauche');
    return { main: m.material[0].name, map: !!m.material[0].map, edge: m.material[1].name };
  });
  check('textures appliquées (faces Wood900, chants noyer)', tex.main === 'Wood900' && tex.map && tex.edge === 'noyer-teinte', JSON.stringify(tex));

  // -------------------------------------------------------------- 7. profil vierge : import des matériaux
  begin('Ouverture dans un profil vierge (import des matériaux)');
  const ctx = await browser.createBrowserContext();
  const page2 = await ctx.newPage();
  watch(page2, 'p2');
  await page2.setViewport({ width: 1600, height: 900 });
  await page2.goto(url, { waitUntil: 'load' });
  await page2.waitForFunction(() => !!window.meuble3d);
  await page2.evaluate(() => window.meuble3d.ready);
  check('bibliothèque vide au départ', (await page2.evaluate(() => window.meuble3d.library.materials.length)) === 0);
  await openFile(page2, projectFile);
  await page2.waitForFunction(() => window.meuble3d.project.boards.length > 0, { timeout: 20000 });
  await page2.evaluate(() => window.meuble3d.resolver.idle());
  const L2 = await page2.evaluate(() => JSON.parse(JSON.stringify(window.meuble3d.library.materials)));
  check('2 matériaux importés avec leurs ids', L2.length === 2 && L2.some((m) => m.id === wood.id) && L2.some((m) => m.id === walnut.id), JSON.stringify(L2.map((m) => m.id)));
  check('métadonnées identiques (cartes, échelle, assetId)', JSON.stringify(L2.find((m) => m.id === wood.id).maps) === JSON.stringify(wood.maps) && L2.find((m) => m.id === wood.id).assetId === 'Wood900');
  const f2 = await page2.evaluate(async (id) => { const e = window.meuble3d; return (await e.platform.listDir(e.library.dir(id))).map((x) => x.name).sort(); }, wood.id);
  check('fichiers écrits dans <AppData>/materials/<id>/', f2.length === 5 && f2.includes('__thumb.png'), f2.join(', '));
  check('planches identiques', JSON.stringify(await page2.evaluate(() => JSON.parse(JSON.stringify(window.meuble3d.project.boards)))) === JSON.stringify(savedBoards));
  check('vignettes affichées', await page2.evaluate(async () => { const e = window.meuble3d; return !!(await e.library.thumbUrl(e.library.materials[0].id)); }));
  // Conflit d'id : on modifie la teinte (sans assetId) dans la bibliothèque puis on rouvre le fichier.
  // La teinte est utilisée par le projet : sa copie enregistrée changerait, le projet est donc marqué
  // modifié (*) et l'ouverture demande confirmation. Wood900, inchangé, doit être réutilisé.
  await page2.evaluate((id) => window.meuble3d.library.update(id, { scaleMm: 500 }), walnut.id);
  check('matériau utilisé modifié dans la bibliothèque → projet marqué modifié (*)', (await page2.title()).includes('*'), await page2.title());
  await page2.click('#btn-file-menu');
  await page2.waitForSelector('#menu-open', { visible: true });
  await page2.click('#menu-open');
  await page2.waitForSelector('.confirm-dialog[open]');
  {
    const [chooser] = await Promise.all([page2.waitForFileChooser({ timeout: 8000 }), page2.click('#discard-ok')]);
    await chooser.accept([projectFile]);
  }
  await page2.waitForFunction(() => window.meuble3d.library.materials.length === 3, { timeout: 20000 }).catch(() => {});
  const L3 = await page2.evaluate(() => JSON.parse(JSON.stringify(window.meuble3d.library.materials)));
  const B3 = await page2.evaluate(() => JSON.parse(JSON.stringify(window.meuble3d.project.boards)));
  const newWalnut = L3.find((m) => m.name === 'noyer-teinte' && m.id !== walnut.id);
  check('conflit d\'id (contenu différent) → nouveau matériau, Wood900 réutilisé', L3.length === 3 && newWalnut && newWalnut.scaleMm === 1000 && L3.filter((m) => m.name === 'Wood900').length === 1, JSON.stringify(L3.map((m) => [m.name, m.id, m.scaleMm])));
  check('planches remappées vers le nouvel id (faces de l\'étagère, chants du caisson)', newWalnut
    && B3.filter((b) => b.name.startsWith('Étagère')).every((b) => b.materialId === newWalnut.id)
    && B3.filter((b) => b.name.startsWith('Caisson')).every((b) => b.edgeMaterialId === newWalnut.id && b.materialId === wood.id)
    && !B3.some((b) => b.materialId === walnut.id || b.edgeMaterialId === walnut.id), JSON.stringify(B3.map((b) => [b.materialId, b.edgeMaterialId])));
  await ctx.close();

  // -------------------------------------------------------------- 8. confirmation, nouveau, aide
  begin('Nouveau, confirmation, aide');
  await ed(() => window.meuble3d.addBoard());
  check('modification → *', (await title()).includes('*'));
  await menu('menu-new');
  await page.waitForSelector('.confirm-dialog[open]');
  const msg = await page.$eval('.confirm-dialog[open]', (e) => e.textContent);
  check('dialogue maison « Modifications non enregistrées »', msg.includes('Modifications non enregistrées'), msg);
  const btns = await page.$$eval('.confirm-dialog[open] .actions button', (bs) => bs.map((b) => b.textContent));
  check('dialogue : Annuler / Continuer sans enregistrer / Enregistrer', JSON.stringify(btns) === '["Annuler","Continuer sans enregistrer","Enregistrer"]', JSON.stringify(btns));
  await page.click('#discard-cancel');
  await sleep(100);
  check('Annuler : projet conservé', (await boards()).length === savedBoards.length + 1);
  await menu('menu-new');
  await page.waitForSelector('.confirm-dialog[open]');
  await page.click('.confirm-dialog[open] button.danger');
  await sleep(150);
  check('Continuer : projet vide, « Sans titre », historique vide', (await boards()).length === 0 && (await title()) === 'Sans titre — Meuble3D' && await ed(() => !window.meuble3d.history.canUndo), await title());
  const spied = await page.evaluate(async () => {
    const e = window.meuble3d;
    const calls = [];
    const orig = { o: e.openProject, s: e.saveProject };
    e.openProject = async () => { calls.push('open'); };
    e.saveProject = async (as) => { calls.push(as ? 'saveas' : 'save'); return true; };
    const key = (k, shift = false) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, ctrlKey: true, shiftKey: shift, bubbles: true }));
    key('o'); key('s'); key('S', true);
    // Pendant la saisie du nom : la saisie est validée puis Ctrl+S agit quand même.
    const input = document.getElementById('project-name');
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }));
    e.openProject = orig.o; e.saveProject = orig.s;
    return { calls, focused: document.activeElement === input };
  });
  check('raccourcis Ctrl+O, Ctrl+S, Ctrl+Maj+S (aussi pendant une saisie)', JSON.stringify(spied.calls) === '["open","save","saveas","save"]' && !spied.focused, JSON.stringify(spied));
  await page.keyboard.press('F1');
  await page.waitForSelector('.shortcuts-dialog[open]', { timeout: 3000 }).catch(() => {});
  const sc = await page.$eval('.shortcuts-dialog[open]', (e) => e.textContent).catch(() => '');
  check('F1 : dialogue des raccourcis (Ctrl+S, Ctrl+O…)', sc.includes('Ctrl+S') && sc.includes('Enregistrer sous') && sc.includes('Ctrl+O'), sc.slice(0, 80));
  await page.keyboard.press('Escape');
  await sleep(100);
  check('Échap ferme l\'aide', !(await page.$('.shortcuts-dialog[open]')));
  await page.click('#btn-help');
  check('bouton « ? » ouvre l\'aide', !!(await page.waitForSelector('.shortcuts-dialog[open]', { timeout: 3000 }).catch(() => null)));
  await page.keyboard.press('Escape');
  await sleep(100);

  // « Enregistrer » dans le dialogue de confirmation, puis protection de la fermeture de la fenêtre
  // (émulation navigateur de set_dirty / close-requested / confirm_close).
  begin('Enregistrer depuis la confirmation, fermeture de la fenêtre');
  await ed(() => { window.__dirtyCalls = []; const pf = window.meuble3d.platform; const o = pf.setDirty.bind(pf); pf.setDirty = (d) => { window.__dirtyCalls.push(d); o(d); }; });
  await ed(() => window.meuble3d.addBoard());
  check('modification → setDirty(true) signalé à la plateforme', JSON.stringify(await ed(() => window.__dirtyCalls)) === '[true]', JSON.stringify(await ed(() => window.__dirtyCalls)));
  await menu('menu-new');
  await page.waitForSelector('.confirm-dialog[open]');
  await page.click('#discard-save');
  const savedFromDialog = await downloads.next();
  await page.waitForFunction(() => !document.querySelector('.confirm-dialog[open]') && window.meuble3d.project.boards.length === 0, { timeout: 5000 }).catch(() => {});
  check('« Enregistrer » dans la confirmation : projet enregistré puis nouveau projet', /\.meuble3d$/.test(savedFromDialog.name) && (await boards()).length === 0, savedFromDialog.name);
  check('après enregistrement : setDirty(false)', (await ed(() => window.__dirtyCalls)).at(-1) === false, JSON.stringify(await ed(() => window.__dirtyCalls)));
  await ed(() => { window.__closed = 0; window.addEventListener('meuble3d-window-closed', () => { window.__closed++; }); });
  await ed(() => window.meuble3d.platform.requestClose());
  await sleep(100);
  check('fermeture sans modification : fermée sans dialogue', (await ed(() => window.__closed)) === 1 && !(await page.$('.confirm-dialog[open]')));
  await ed(() => window.meuble3d.addBoard());
  await ed(() => window.meuble3d.platform.requestClose());
  await page.waitForSelector('.confirm-dialog[open]', { timeout: 3000 }).catch(() => {});
  const closeBtns = await page.$$eval('.confirm-dialog[open] .actions button', (bs) => bs.map((b) => b.textContent)).catch(() => []);
  check('fermeture avec modifications : dialogue Annuler / Quitter sans enregistrer / Enregistrer', JSON.stringify(closeBtns) === '["Annuler","Quitter sans enregistrer","Enregistrer"]', JSON.stringify(closeBtns));
  await page.click('#discard-cancel');
  await sleep(100);
  check('Annuler : fenêtre non fermée, projet conservé', (await ed(() => window.__closed)) === 1 && (await boards()).length === 1);
  await ed(() => window.meuble3d.platform.requestClose());
  await page.waitForSelector('.confirm-dialog[open]', { timeout: 3000 });
  await page.click('#discard-ok');
  await sleep(100);
  check('« Quitter sans enregistrer » : confirm_close appelé', (await ed(() => window.__closed)) === 2);
  await ed(() => window.meuble3d.undo());

  // -------------------------------------------------------------- 9. fichiers refusés / corrigés
  begin('Fichiers invalides');
  const bad = async (name, entries) => {
    const z = new JSZip();
    for (const [k, v] of Object.entries(entries)) z.file(k, v);
    const p = join(WORK, name);
    writeFileSync(p, await z.generateAsync({ type: 'nodebuffer' }));
    return p;
  };
  const future = await bad('futur.meuble3d', { 'project.json': JSON.stringify({ format: 'meuble3d', version: 99, boards: [] }) });
  await openFile(page, future);
  await page.waitForSelector('.info-dialog[open]', { timeout: 10000 });
  const t1 = await page.$eval('.info-dialog[open]', (e) => e.textContent);
  check('version inconnue → message clair', t1.includes('version plus récente'), t1);
  await page.click('.info-dialog[open] button.primary');
  check('projet courant inchangé', (await boards()).length === 0);
  const holes = await bad('trous.meuble3d', {
    'project.json': JSON.stringify({ format: 'meuble3d', version: 1, name: 'Trous', boards: [{ name: 'A', materialId: 'disparu' }, { size: [100, 10, 50] }] }),
    '../evasion.txt': 'x',
  });
  await openFile(page, holes);
  await page.waitForSelector('.info-dialog[open]', { timeout: 10000 });
  const t2 = await page.$eval('.info-dialog[open]', (e) => e.textContent);
  check('matériau manquant → avertissement + bois par défaut', t2.includes('« disparu » introuvable') && (await boards()).every((b) => b.materialId === null), t2);
  check('entrée « ../ » ignorée et signalée', t2.includes('chemin dangereux'), t2);
  check('champs manquants complétés', (await boards()).length === 2 && (await boards())[1].name === 'Planche 1', JSON.stringify((await boards()).map((b) => b.name)));
  await page.click('.info-dialog[open] button.primary');

  if (CAPTURES) {
    copyFileSync(pngFile, join(CAPTURES, 'etape3-rendu.png'));
    console.log(`\nCaptures : ${CAPTURES}/etape3-decoupe.png, etape3-rendu.png`);
  }
  if (EXAMPLES) {
    mkdirSync(EXAMPLES, { recursive: true });
    copyFileSync(projectFile, join(EXAMPLES, 'exemple.meuble3d'));
    copyFileSync(csvFile, join(EXAMPLES, 'exemple-decoupe.csv'));
    copyFileSync(glbFile, join(EXAMPLES, 'exemple.glb'));
    console.log(`Exemples : ${EXAMPLES}/exemple.meuble3d, exemple-decoupe.csv, exemple.glb`);
  }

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
code = failed.length ? 1 : 0;
process.exit(code);
