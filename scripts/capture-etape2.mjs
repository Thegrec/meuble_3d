// Vérification de bout en bout + captures de l'étape 2 (matériaux), Chrome headless + puppeteer-core.
// Import réel par le sélecteur de fichiers (ZIP ambientCG factice tests/fixtures/Wood900_1K-JPG.zip et
// image simple tests/fixtures/noyer-teinte.jpg), application faces/chants, réglages, suppression,
// recherche en ligne (erreur CORS réelle, puis réponse simulée avec la fixture de l'API).
// Usage : node scripts/capture-etape2.mjs [dossier_sortie]   (construit, lance vite preview sur un port libre, arrête)
//         SKIP_BUILD=1 node scripts/capture-etape2.mjs …     (réutilise dist/)
// Fixtures : node scripts/make-fixture-zip.mjs (déjà générées dans tests/fixtures/).
import puppeteer from 'puppeteer-core';
import { spawn, execSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.argv[2] ?? '/tmp';
mkdirSync(OUT, { recursive: true });
const ZIP = resolve(ROOT, 'tests/fixtures/Wood900_1K-JPG.zip');
const WALNUT = resolve(ROOT, 'tests/fixtures/noyer-teinte.jpg');
const API = resolve(ROOT, 'tests/fixtures/ambientcg-api-sample.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, ok: !!cond, detail: cond ? '' : String(detail) });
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
    console.log('Construction (npm run build)…');
    execSync('npm run build', { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
  }
  const port = await freePort();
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

let browser = null;
const consoleErrors = [];
const consoleWarnings = [];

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
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.meuble3d);
  await page.evaluate(() => window.meuble3d.ready);

  const lib = () => page.evaluate(() => JSON.parse(JSON.stringify(window.meuble3d.library.materials)));
  const boards = () => page.evaluate(() => JSON.parse(JSON.stringify(window.meuble3d.project.boards)));
  const past = () => page.evaluate(() => window.meuble3d.history.past.length);
  const idle = () => page.evaluate(() => window.meuble3d.resolver.idle());
  const importVia = async (selector, file) => {
    const n0 = (await lib()).length;
    const [chooser] = await Promise.all([page.waitForFileChooser({ timeout: 5000 }), page.click(selector)]);
    await chooser.accept([file]);
    await page.waitForFunction((n) => document.querySelectorAll('#mat-grid .mat-tile').length > n, { timeout: 20000 }, n0);
    await page.waitForFunction(() => document.querySelector('.mat-busy')?.hidden, { timeout: 20000 });
    await sleep(200);
  };
  const meshInfo = (name) => page.evaluate((n) => {
    const m = window.meuble3d.viewer.boardsGroup.children.find((x) => x.name === n);
    const [a, b] = m.material;
    const t = (tex) => (tex ? { name: tex.name, cs: tex.colorSpace, wrap: tex.wrapS, aniso: tex.anisotropy } : null);
    return {
      main: { name: a.name, map: t(a.map), normal: t(a.normalMap), rough: t(a.roughnessMap), ao: t(a.aoMap), normalScaleY: a.normalScale?.y },
      edge: { name: b.name, map: t(b.map) },
      uv: Array.from(m.geometry.getAttribute('uv').array.slice(16, 24)),
      overlay: m.children.some((c) => c.isMesh && c.visible),
    };
  }, name);

  // ------------------------------------------------------------ 1. caisson + import
  console.log('\n■ Import');
  await page.click('#btn-tpl-caisson');
  await page.waitForSelector('dialog[open]');
  await page.click('dialog[open] button.primary');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  await page.click('#tab-btn-materials');
  check('onglet « Matériaux » affiché', await page.$eval('#tab-materials', (e) => !e.hidden));
  check('bibliothèque vide au départ', (await lib()).length === 0);

  await importVia('#btn-import-material', ZIP);
  let L = await lib();
  const wood = L[0];
  check('ZIP ambientCG importé (nom « Wood900 »)', wood?.name === 'Wood900', JSON.stringify(wood));
  check('cartes détectées : Color, NormalGL, Roughness, AO ; Displacement non copié', wood && wood.maps.color?.endsWith('_Color.jpg') && wood.maps.normal?.endsWith('_NormalGL.jpg')
    && wood.maps.roughness && wood.maps.ao && !wood.maps.displacement && wood.normalDX === false, JSON.stringify(wood?.maps));
  check('assetId, source, échelle par défaut 1000 mm, vignette', wood?.assetId === 'Wood900' && wood?.source === 'ambientcg' && wood?.scaleMm === 1000 && wood?.thumb === '__thumb.png', JSON.stringify(wood));
  const files = await page.evaluate(async (id) => {
    const ed = window.meuble3d;
    const entries = await ed.platform.listDir(ed.library.dir(id));
    const libJson = new TextDecoder().decode(await ed.platform.readFile(ed.platform.join(await ed.platform.appDataDir(), 'library.json')));
    return { names: entries.map((e) => e.name).sort(), libJson };
  }, wood.id);
  check('fichiers copiés dans <AppData>/materials/<id>/ (sans .usda/.mtlx/Displacement)', files.names.length === 5 && files.names.includes('__thumb.png') && !files.names.some((n) => /usda|mtlx|Displacement/.test(n)), files.names.join(', '));
  check('library.json écrit', JSON.parse(files.libJson).materials?.[0]?.id === wood.id);
  check('vignette affichée dans la grille', await page.waitForFunction(() => document.querySelector('#mat-grid img')?.src.startsWith('blob:'), { timeout: 5000 }).then(() => true, () => false));

  await importVia('#btn-import-material', WALNUT);
  L = await lib();
  const walnut = L.find((m) => m.name === 'noyer-teinte');
  check('image simple importée comme teinte (couleur seule)', walnut && walnut.source === 'image' && walnut.maps.color && !walnut.maps.normal, JSON.stringify(walnut));

  // ------------------------------------------------------------ 2. application
  console.log('\n■ Application');
  await page.click(`#mat-grid [data-id="${wood.id}"]`);
  let p0 = await past();
  await page.click('[data-apply="main-all"]');
  let B = await boards();
  check('« Tout » (faces) : toutes les planches ont Wood900', B.every((b) => b.materialId === wood.id), JSON.stringify(B.map((b) => b.materialId)));
  check('une seule entrée d\'historique pour 5 planches', (await past()) === p0 + 1, `${p0} → ${await past()}`);
  await page.click(`#mat-grid [data-id="${walnut.id}"]`);
  await page.click('[data-apply="edge-all"]');
  B = await boards();
  check('« Tout » (chants) : chants en noyer', B.every((b) => b.edgeMaterialId === walnut.id && b.materialId === wood.id));
  await idle();
  let mi = await meshInfo('Caisson — Côté droit');
  check('MeshStandardMaterial texturé : map sRGB + normal + roughness + AO', mi.main.map?.cs === 'srgb' && mi.main.normal && mi.main.rough && mi.main.ao && mi.main.normal.cs === '', JSON.stringify(mi.main));
  check('textures en RepeatWrapping, anisotropie max', mi.main.map?.wrap === 1000 && mi.main.map?.aniso >= 1, JSON.stringify(mi.main.map));
  check('NormalGL : normalScale.y = +1', mi.main.normalScaleY === 1, mi.main.normalScaleY);
  check('chants : matériau noyer distinct', mi.edge.name === 'noyer-teinte' && mi.edge.map, JSON.stringify(mi.edge));
  const stats = await page.evaluate(() => window.meuble3d.resolver.stats());
  check('cache : 2 matériaux three partagés, 5 textures', stats.materials === 2 && stats.textures === 5, JSON.stringify(stats));
  await page.evaluate(() => { window.meuble3d.undo(); });
  check('Ctrl+Z annule « Tout (chants) » en une fois', (await boards()).every((b) => b.edgeMaterialId === null));
  await page.evaluate(() => { window.meuble3d.redo(); });

  // Sélection : pas d'échange de matériau.
  await page.evaluate(() => { const ed = window.meuble3d; ed.select(ed.project.boards.find((b) => b.name === 'Caisson — Côté droit').id); });
  const sel = await meshInfo('Caisson — Côté droit');
  check('planche sélectionnée : texture conservée + voile de sélection', sel.main.map?.name === mi.main.map?.name && sel.overlay, JSON.stringify({ map: sel.main.map, overlay: sel.overlay }));

  // ------------------------------------------------------------ 3. propriétés par planche
  console.log('\n■ Propriétés « Matériau »');
  await page.click('#tab-btn-props');
  const fill = async (sel2, text) => {
    // Le panneau peut se reconstruire juste après une action asynchrone (enregistrement de la bibliothèque) :
    // on attend qu'il soit stable, puis on réessaie si l'élément a été remplacé.
    await sleep(150);
    for (let i = 0; ; i++) {
      try { await page.click(sel2, { clickCount: 3 }); break; } catch (e) { if (i >= 3) throw e; await sleep(200); }
    }
    await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
    await page.keyboard.press('Backspace');
    if (text) await page.keyboard.type(text);
    await page.keyboard.press('Enter');
    await sleep(120);
  };
  const side = async () => (await boards()).find((b) => b.name === 'Caisson — Côté droit');
  check('section Matériau : faces = Wood900, chants = noyer', await page.$eval('#prop-material', (e) => e.selectedOptions[0]?.textContent) === 'Wood900'
    && await page.$eval('#prop-edge-material', (e) => e.selectedOptions[0]?.textContent) === 'noyer-teinte');
  const uv0 = (await meshInfo('Caisson — Côté droit')).uv;
  await fill('#prop-scale', '500');
  check('échelle 500 mm appliquée à la planche', (await side()).texScaleMm === 500);
  const uv1 = (await meshInfo('Caisson — Côté droit')).uv;
  check('UV recalculés (×2 à 500 mm)', Math.abs((Math.max(...uv1) - Math.min(...uv1)) / (Math.max(...uv0) - Math.min(...uv0)) - 2) < 1e-3, `${uv0} / ${uv1}`);
  await fill('#prop-scale', '');
  check('échelle vide = valeur du matériau (null)', (await side()).texScaleMm === null);
  await fill('#prop-scale', 'abc');
  check('échelle invalide refusée, champ restauré', (await side()).texScaleMm === null && (await page.$eval('#prop-scale', (e) => e.value)) === '' && (await page.$eval('#status', (e) => e.textContent)).includes('Échelle invalide'));
  await fill('#prop-offset-u', '125,5');
  await fill('#prop-offset-v', '-40');
  check('décalage U/V en mm', JSON.stringify((await side()).texOffset) === '[125.5,-40]', JSON.stringify((await side()).texOffset));
  await page.select('#prop-grain', '90');
  check('sens du fil 90°', (await side()).grain === 90);
  await page.select('#prop-grain', '0');
  await page.select('#prop-edge-material', '');
  check('chant « identique aux faces »', (await side()).edgeMaterialId === null);
  await page.select('#prop-edge-material', walnut.id);
  await fill('#prop-offset-u', '0');
  await fill('#prop-offset-v', '0');

  // Échelle et fil de l'image au niveau du matériau.
  await page.click('#tab-btn-materials');
  await page.click(`#mat-grid [data-id="${wood.id}"]`);
  const uvA = (await meshInfo('Caisson — Dessus')).uv;
  await fill('#mat-scale', '2000');
  await sleep(200);
  const uvB = (await meshInfo('Caisson — Dessus')).uv;
  check('échelle du matériau 2000 mm : UV des planches reconstruits (÷2)', Math.abs((Math.max(...uvA) - Math.min(...uvA)) / (Math.max(...uvB) - Math.min(...uvB)) - 2) < 1e-3, `${uvA} / ${uvB}`);
  await page.select('#mat-grain-rotation', '90');
  await sleep(200);
  check('fil de l\'image 90° enregistré', (await lib()).find((m) => m.id === wood.id).grainRotation === 90);
  await page.select('#mat-grain-rotation', '0');
  await fill('#mat-scale', '1000');

  // Glisser-déposer d'une vignette sur une planche (événements HTML5 synthétiques).
  const dropped = await page.evaluate((wid) => {
    const ed = window.meuble3d;
    const target = ed.project.boards.find((b) => b.name === 'Caisson — Dessus');
    ed.updateBoards([target.id], { materialId: null });
    ed.frameAll();
    ed.viewer.camera.updateMatrixWorld();
    const mesh = ed.viewer.boardsGroup.children.find((m) => m.userData.boardId === target.id);
    const p = mesh.position.clone(); p.y += target.size[1] / 2; p.project(ed.viewer.camera);
    const r = ed.viewer.canvas.getBoundingClientRect();
    const x = r.left + ((p.x + 1) / 2) * r.width, y = r.top + ((1 - p.y) / 2) * r.height;
    const dt = new DataTransfer();
    dt.setData('application/x-meuble3d-material', wid);
    ed.viewer.canvas.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    ed.viewer.canvas.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    return ed.project.boards.find((b) => b.id === target.id).materialId === wid;
  }, wood.id);
  check('glisser-déposer d\'une vignette sur une planche', dropped);

  // ------------------------------------------------------------ 4. suppression (dialogue HTML)
  console.log('\n■ Suppression');
  await importVia('#btn-import-material', ZIP);
  L = await lib();
  const dup = L[L.length - 1];
  await page.click(`#mat-grid [data-id="${dup.id}"]`);
  await page.click('#btn-delete-material');
  await page.waitForSelector('dialog.confirm-dialog[open]');
  check('dialogue de confirmation HTML affiché', true);
  await page.click('dialog.confirm-dialog[open] .actions button:first-child'); // Annuler
  await sleep(150);
  check('Annuler : matériau conservé', (await lib()).some((m) => m.id === dup.id));
  await page.click('#btn-delete-material');
  await page.waitForSelector('dialog.confirm-dialog[open]');
  await page.click('dialog.confirm-dialog[open] button.danger');
  await page.waitForFunction((id) => !window.meuble3d.library.materials.some((m) => m.id === id), { timeout: 5000 }, dup.id);
  // Fichiers conservés jusqu'au prochain démarrage (annulation possible), purgés ensuite.
  const kept = await page.evaluate(async (id) => (await window.meuble3d.platform.listDir(window.meuble3d.library.dir(id))).length > 0, dup.id);
  const libIds = await page.evaluate(async () => JSON.parse(new TextDecoder().decode(await window.meuble3d.platform.readFile('/appdata/library.json'))).materials.map((m) => m.id));
  check('Supprimer : retiré de la bibliothèque et de library.json, fichiers conservés jusqu\'au redémarrage', kept && !libIds.includes(dup.id));
  check('aucun window.confirm/alert utilisé', !consoleErrors.some((e) => e.includes('dialogue natif')));

  // ------------------------------------------------------------ 5. capture « matériau »
  console.log('\n■ Captures');
  await page.evaluate(() => {
    const ed = window.meuble3d;
    ed.select(ed.project.boards.find((b) => b.name === 'Caisson — Côté droit').id);
    ed.showTab('props');
    ed.frameAll();
    const c = ed.viewer.perspective, t = ed.viewer.orbitPersp.target;
    c.position.sub(t).multiplyScalar(0.95).add(t);
    ed.viewer.orbitPersp.update();
  });
  await idle();
  await sleep(1200);
  await page.screenshot({ path: `${OUT}/etape2-materiau.png` });
  console.log(`  → ${OUT}/etape2-materiau.png`);

  // ------------------------------------------------------------ 6. recherche en ligne (CORS réel)
  console.log('\n■ ambientCG en ligne');
  await page.evaluate(() => { window.meuble3d.select(null); window.meuble3d.showTab('materials'); });
  await page.click(`#mat-grid [data-id="${wood.id}"]`);
  await page.click('#btn-ambientcg');
  await page.waitForSelector('#online-dialog[open]');
  await page.waitForFunction(() => document.querySelector('#acg-status')?.classList.contains('error'), { timeout: 20000 });
  const err = await page.$eval('#acg-status', (e) => e.textContent);
  check('navigateur : message clair (CORS / réseau) au lieu d\'une erreur brute', /CORS/.test(err) && /application de bureau/.test(err), err);
  check('licence CC0 mentionnée', (await page.$eval('#online-dialog .license', (e) => e.textContent)).includes('CC0'));
  await page.screenshot({ path: `${OUT}/etape2-bibliotheque.png` });
  console.log(`  → ${OUT}/etape2-bibliotheque.png`);

  // ------------------------------------------------------------ 7. recherche simulée (fixture API)
  const apiB64 = readFileSync(API).toString('base64');
  const zipB64 = readFileSync(ZIP).toString('base64');
  const { execSync: ex } = await import('node:child_process');
  const thumbB64 = ex(`python3 -c "import zipfile,base64,sys;sys.stdout.write(base64.b64encode(zipfile.ZipFile('${ZIP}').read('Wood900.png')).decode())"`).toString();
  await page.evaluate((api, zip, thumb) => {
    const dec = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
    const pf = window.meuble3d.platform;
    window.__calls = [];
    pf.httpGet = async (url) => {
      window.__calls.push(url);
      if (url.startsWith('https://ambientcg.com/api/v2/full_json')) return dec(api);
      if (url.startsWith('https://acg-media.struffelproductions.com/')) return dec(thumb);
      throw new Error(`URL inattendue : ${url}`);
    };
    pf.downloadToFile = async (url, dest, onProgress) => {
      window.__calls.push(`DL ${url} → ${dest}`);
      const bytes = dec(zip);
      for (let i = 1; i <= 5; i++) { onProgress?.(Math.round(bytes.length * i / 5), bytes.length); await new Promise((r) => setTimeout(r, 120)); }
      await pf.writeFile(dest, bytes);
      return bytes.length;
    };
  }, apiB64, zipB64, thumbB64);
  await page.click('#acg-search');
  await page.waitForSelector('#acg-results .acg-card', { timeout: 5000 });
  const cards = await page.$$eval('#acg-results .acg-card', (els) => els.map((e) => ({
    id: e.dataset.asset, res: e.querySelector('select').selectedOptions[0]?.textContent, opts: e.querySelectorAll('option').length,
  })));
  check('résultats simulés : carte Wood099, résolution par défaut 2K-JPG (JPG 1K/2K/4K seulement)', cards[0]?.id === 'Wood099' && cards[0]?.res.startsWith('2K-JPG') && cards[0]?.opts === 3, JSON.stringify(cards));
  const calls0 = await page.evaluate(() => window.__calls[0]);
  check('URL de recherche : catégorie Wood par défaut', calls0.includes('category=Wood') && calls0.includes('type=Material'), calls0);
  await page.waitForFunction(() => document.querySelector('#acg-results img')?.src.startsWith('blob:'), { timeout: 5000 }).catch(() => {});
  check('vignette distante chargée via httpGet → URL blob', await page.$eval('#acg-results img', (e) => e.src.startsWith('blob:')));
  check('pagination : « Page 1 / 9 · 105 résultat(s) »', (await page.$eval('#online-dialog .acg-page', (e) => e.textContent)).includes('105'));
  const n0 = (await lib()).length;
  await page.click('#acg-results .acg-card .acg-dl');
  await sleep(300);
  const progressSeen = await page.$eval('#acg-results .acg-card progress', (e) => !e.hidden);
  await page.waitForFunction((n) => window.meuble3d.library.materials.length > n, { timeout: 20000 }, n0);
  await sleep(300);
  await page.mouse.move(5, 5); // pas de survol sur la capture
  await page.screenshot({ path: `${OUT}/etape2-recherche-simulee.png` });
  console.log(`  → ${OUT}/etape2-recherche-simulee.png (réponse API SIMULÉE par la fixture)`);
  const online = (await lib()).at(-1);
  check('téléchargement : barre de progression puis import (source « online », Wood099)', progressSeen && online.source === 'online' && online.assetId === 'Wood099' && online.name === 'Wood 099', JSON.stringify(online));
  const dlCall = await page.evaluate(() => window.__calls.find((c) => c.startsWith('DL')));
  check('téléchargement 2K-JPG dans <AppData>/tmp puis fichier temporaire supprimé', dlCall.includes('Wood099_2K-JPG.zip') && dlCall.includes('/appdata/tmp/')
    && (await page.evaluate(async () => (await window.meuble3d.platform.listDir('/appdata/tmp')).length)) === 0, dlCall);
  check('carte marquée « Importé »', (await page.$eval('#acg-results .acg-msg', (e) => e.textContent)).includes('Importé'));
  await page.click('#acg-close');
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
    // La vraie requête à ambientcg.com depuis le navigateur échoue (CORS / pas de réseau) : erreur attendue.
    const expected = consoleErrors.filter((e) => /ERR_NAME_NOT_RESOLVED|ERR_FAILED|CORS|ambientcg/i.test(e));
    const unexpected = consoleErrors.filter((e) => !expected.includes(e));
    if (expected.length) console.log(`  (erreurs réseau attendues de la recherche réelle dans le navigateur : ${expected.length})`);
    check('aucune erreur inattendue dans la console', unexpected.length === 0, unexpected.join(' | '));
    check('aucun avertissement three (PCFSoftShadowMap…)', !consoleWarnings.some((w) => /THREE|WebGLShadowMap/.test(w)), consoleWarnings.join(' | '));
    await browser.close().catch(() => {});
  }
  stopServer();
}
const ko = results.filter((r) => !r.ok);
console.log(`\n══ Étape 2 : ${results.length} vérifications, ${results.length - ko.length} réussies, ${ko.length} échec(s) ══`);
for (const r of ko) console.log(`  ✗ ${r.name}\n      ${r.detail}`);
process.exit(ko.length || fatal ? 1 : 0);
