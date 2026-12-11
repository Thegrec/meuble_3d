// Capture de vérification de l'étape 1 (Chrome headless + puppeteer-core).
// Usage : npx vite preview --host 127.0.0.1 --port 4199 &  puis  URL=http://127.0.0.1:4199 node scripts/capture-etape1.mjs [dossier_sortie]
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const out = process.argv[2] ?? '/tmp';
mkdirSync(out, { recursive: true });
const url = process.env.URL ?? 'http://localhost:4173';

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--no-proxy-server', '--window-size=1600,900'],
  defaultViewport: { width: 1600, height: 900 },
});
const page = await browser.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.meuble3d);

// 1. Gabarit caisson via l'interface (bouton + boîte de dialogue).
await page.click('#btn-tpl-caisson');
await page.waitForSelector('dialog[open]');
await page.click('dialog[open] button.primary');
await page.waitForFunction(() => !document.querySelector('dialog[open]'));

// 2. Une planche libre ajoutée à droite.
await page.click('#btn-add');
await page.click('#btn-frame');
await new Promise((r) => setTimeout(r, 600));

// 3. Sélection d'une planche du caisson par un vrai clic dans la vue (côté droit).
const pt = await page.evaluate(() => {
  const ed = window.meuble3d;
  const mesh = ed.viewer.boardsGroup.children.find((m) => m.name.includes('Côté droit'));
  const p = mesh.position.clone();
  p.z += 150; // un peu vers l'avant pour viser la face visible
  p.project(ed.viewer.camera);
  const r = ed.viewer.canvas.getBoundingClientRect();
  return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
});
await page.mouse.click(pt.x, pt.y);
await new Promise((r) => setTimeout(r, 500));
const selected = await page.evaluate(() => window.meuble3d.selectedBoards().map((b) => b.name));
console.log('Sélection après clic :', selected);
await page.screenshot({ path: `${out}/etape1.png` });

// 4. Vue de face orthographique.
await page.click('[data-view="face"]');
await new Promise((r) => setTimeout(r, 500));
await page.screenshot({ path: `${out}/etape1-face.png` });


// 6. Glisser réel de la poignée X du gizmo sur « Planche 1 » (nom unique : plus petit numéro libre) vers le caisson (magnétisme + 1 entrée d'historique).
await page.click('[data-view="orbit"]');
await page.evaluate(() => {
  const ed = window.meuble3d;
  ed.select(ed.project.boards.find((b) => b.name === 'Planche 1').id);
});
await new Promise((r) => setTimeout(r, 300));
const handle = await page.evaluate(() => {
  const ed = window.meuble3d;
  const b = ed.selectedBoards()[0];
  const cam = ed.viewer.camera;
  const r = ed.viewer.canvas.getBoundingClientRect();
  const P = ed.viewer.boardsGroup.children[0].position.clone();
  const toScreen = (x, y, z) => { const v = P.clone().set(x, y, z).project(cam); return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height]; };
  const o = toScreen(...b.position);
  const a = toScreen(b.position[0] + 100, b.position[1], b.position[2]);
  const len = Math.hypot(a[0] - o[0], a[1] - o[1]);
  return { o, dir: [(a[0] - o[0]) / len, (a[1] - o[1]) / len], pxPerMm: len / 100, past: ed.history.past.length, x0: b.position[0] };
});
const hx = handle.o[0] + handle.dir[0] * 70, hy = handle.o[1] + handle.dir[1] * 70;
await page.mouse.move(hx, hy);
await page.mouse.move(hx + 1, hy);
await new Promise((r) => setTimeout(r, 100));
const axis = await page.evaluate(() => window.meuble3d.gizmo.controls.axis);
await page.mouse.down();
// glisse vers -X d'environ (écart au caisson - 3 mm) : le magnétisme bord à bord doit coller la planche.
const target = await page.evaluate(() => {
  const ed = window.meuble3d; const b = ed.selectedBoards()[0];
  return (b.position[0] - b.size[0] / 2) - 300; // distance au flanc droit du caisson (x = 300)
});
const steps = 20, distPx = (target - 3) * handle.pxPerMm;
for (let i = 1; i <= steps; i++) {
  await page.mouse.move(hx - handle.dir[0] * distPx * i / steps, hy - handle.dir[1] * distPx * i / steps);
}
await page.mouse.up();
await new Promise((r) => setTimeout(r, 300));
const after = await page.evaluate(() => {
  const ed = window.meuble3d; const b = ed.selectedBoards()[0];
  return { past: ed.history.past.length, minX: b.position[0] - b.size[0] / 2, pos: b.position };
});
console.log('Poignée survolée :', axis, '| historique', handle.past, '->', after.past, '| bord gauche de la planche (x min) =', after.minX, '(attendu 300 = flanc droit du caisson)', after.pos);
await page.screenshot({ path: `${out}/etape1-drag.png` });

// 5. Annuler / rétablir : le glisser complet doit s'annuler en une fois.
const undoCheck = await page.evaluate(() => {
  const ed = window.meuble3d;
  const x = () => ed.project.boards.find((b) => b.name === 'Planche 1').position[0];
  const a = x(); ed.undo(); const b = x(); ed.redo(); const c = x();
  ed.undo(); ed.undo(); const n = ed.project.boards.length; ed.redo(); ed.redo();
  return { a, b, c, sansPlanche6: n, final: ed.project.boards.length };
});
console.log('Annuler/rétablir :', JSON.stringify(undoCheck));
console.log(errors.length ? `Console :\n${errors.join('\n')}` : 'Aucune erreur console.');
await browser.close();
