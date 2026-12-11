// Fabrique des fixtures de matériaux réalistes pour tester l'import de bout en bout :
//  - tests/fixtures/Wood900_1K-JPG.zip : ZIP au format ambientCG actuel (cartes Color avec veines,
//    NormalGL, NormalDX, Roughness, AmbientOcclusion, Displacement en JPG 1024 px, vignette Wood900.png,
//    fichiers .usda et .mtlx), bois procédural à fil VERTICAL (convention ambientCG).
//  - tests/fixtures/noyer-teinte.jpg : image simple (teinte noyer foncé) pour un matériau de chant.
// Les images sont générées par canvas dans Chrome headless (puppeteer-core), le ZIP par JSZip.
// Usage : node scripts/make-fixture-zip.mjs
import puppeteer from 'puppeteer-core';
import JSZip from 'jszip';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'tests/fixtures');
mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--no-proxy-server'],
});
try {
  const page = await browser.newPage();
  await page.goto('about:blank');
  const maps = await page.evaluate(() => {
    const N = 1024;
    // Bruit de valeur 2D lissé, périodique (texture raccordable).
    function makeNoise(seed, period) {
      const g = new Float32Array(period * period);
      let s = seed;
      for (let i = 0; i < g.length; i++) { s = (s * 16807) % 2147483647; g[i] = s / 2147483647; }
      const at = (x, y) => g[((y % period + period) % period) * period + ((x % period + period) % period)];
      return (x, y) => {
        const xi = Math.floor(x), yi = Math.floor(y);
        const fx = x - xi, fy = y - yi;
        const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
        const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
        return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
      };
    }
    const n1 = makeNoise(12345, 8);
    const n2 = makeNoise(777, 32);
    const n3 = makeNoise(4242, 64);
    // Hauteur : cernes verticaux (fil le long de Y) déformés par le bruit + pores fins.
    const H = new Float32Array(N * N);
    const ring = new Float32Array(N * N);
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const u = x / N, v = y / N;
        const warp = n1(u * 8, v * 2) * 1.6 + n2(u * 32, v * 4) * 0.35;
        const r = (u * 14 + warp) % 1;
        const rings = Math.pow(Math.abs(Math.sin(r * Math.PI)), 6);
        const pores = n3(u * 64, v * 6) > 0.78 ? 0.35 : 0;
        ring[y * N + x] = rings;
        H[y * N + x] = 0.6 - rings * 0.35 - pores * 0.4 + n2(u * 32, v * 32) * 0.08;
      }
    }
    const canvas = document.createElement('canvas');
    canvas.width = N; canvas.height = N;
    const ctx = canvas.getContext('2d');
    const out = {};
    const emit = (name, fn, type = 'image/jpeg') => {
      const img = ctx.createImageData(N, N);
      for (let i = 0; i < N * N; i++) {
        const [r, g, b] = fn(i % N, Math.floor(i / N), i);
        img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      out[name] = canvas.toDataURL(type, 0.86).split(',')[1];
    };
    const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
    // Couleur : chêne doré, cernes plus foncés.
    emit('Color', (x, y, i) => {
      const t = ring[i];
      const k = 0.85 + n2(x / N * 32, y / N * 8) * 0.25;
      return [clamp((196 - t * 80) * k), clamp((150 - t * 70) * k), clamp((98 - t * 55) * k)];
    });
    const h = (x, y) => H[((y + N) % N) * N + ((x + N) % N)];
    const normal = (dx) => (x, y) => {
      const sx = (h(x + 1, y) - h(x - 1, y)) * 6;
      const sy = (h(x, y + 1) - h(x, y - 1)) * 6;
      let nx = -sx, ny = dx ? -sy : sy, nz = 1;
      const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
      return [clamp((nx * 0.5 + 0.5) * 255), clamp((ny * 0.5 + 0.5) * 255), clamp((nz * 0.5 + 0.5) * 255)];
    };
    emit('NormalGL', normal(false));
    emit('NormalDX', normal(true));
    emit('Roughness', (x, y, i) => { const v = clamp(150 + ring[i] * 60 + n3(x / N * 64, y / N * 64) * 30); return [v, v, v]; });
    emit('AmbientOcclusion', (x, y, i) => { const v = clamp(255 - (1 - H[i]) * 110); return [v, v, v]; });
    emit('Displacement', (x, y, i) => { const v = clamp(H[i] * 255); return [v, v, v]; });
    // Vignette ambientCG (PNG 256, sphère éclairée simplifiée : ici un carré de couleur).
    const thumb = document.createElement('canvas');
    thumb.width = 256; thumb.height = 256;
    const tctx = thumb.getContext('2d');
    tctx.fillStyle = '#242424';
    tctx.fillRect(0, 0, 256, 256);
    tctx.save();
    tctx.beginPath(); tctx.arc(128, 128, 110, 0, Math.PI * 2); tctx.clip();
    tctx.drawImage(canvas, 0, 0, 1024, 1024, 0, 0, 256, 256); // dernière carte dessinée = Displacement
    tctx.restore();
    // Repeint la vignette avec la couleur.
    const col = new Image();
    return new Promise((resolve) => {
      col.onload = () => {
        tctx.save();
        tctx.beginPath(); tctx.arc(128, 128, 110, 0, Math.PI * 2); tctx.clip();
        tctx.drawImage(col, 0, 0, 1024, 1024, 18, 18, 220, 220);
        const grad = tctx.createRadialGradient(90, 80, 10, 128, 128, 130);
        grad.addColorStop(0, 'rgba(255,255,255,0.25)');
        grad.addColorStop(1, 'rgba(0,0,0,0.45)');
        tctx.fillStyle = grad;
        tctx.fillRect(0, 0, 256, 256);
        tctx.restore();
        out.thumb = thumb.toDataURL('image/png').split(',')[1];
        // Teinte noyer (image simple) : bandes subtiles horizontales.
        const w = document.createElement('canvas');
        w.width = 512; w.height = 512;
        const wctx = w.getContext('2d');
        const img = wctx.createImageData(512, 512);
        for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
          const i = (y * 512 + x) * 4;
          const s = Math.sin(y / 512 * Math.PI * 22 + n1(x / 512 * 8, y / 512 * 8) * 4) * 0.5 + 0.5;
          img.data[i] = clamp(88 - s * 22); img.data[i + 1] = clamp(58 - s * 16); img.data[i + 2] = clamp(40 - s * 12); img.data[i + 3] = 255;
        }
        wctx.putImageData(img, 0, 0);
        out.walnut = w.toDataURL('image/jpeg', 0.88).split(',')[1];
        resolve(out);
      };
      col.src = `data:image/jpeg;base64,${out.Color}`;
    });
  });

  const id = 'Wood900';
  const prefix = `${id}_1K-JPG`;
  const zip = new JSZip();
  for (const k of ['Color', 'NormalGL', 'NormalDX', 'Roughness', 'AmbientOcclusion', 'Displacement']) {
    zip.file(`${prefix}_${k}.jpg`, Buffer.from(maps[k], 'base64'));
  }
  zip.file(`${id}.png`, Buffer.from(maps.thumb, 'base64'));
  zip.file(`${prefix}.usda`, `#usda 1.0\n(\n    defaultPrim = "${id}"\n)\n\ndef Material "${id}"\n{\n}\n`);
  zip.file(`${prefix}.mtlx`, `<?xml version="1.0"?>\n<materialx version="1.38">\n  <!-- ${id} (fixture Meuble3D) -->\n</materialx>\n`);
  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  writeFileSync(resolve(OUT, `${prefix}.zip`), bytes);
  writeFileSync(resolve(OUT, 'noyer-teinte.jpg'), Buffer.from(maps.walnut, 'base64'));
  console.log(`Écrit : tests/fixtures/${prefix}.zip (${(bytes.length / 1024).toFixed(0)} Ko), tests/fixtures/noyer-teinte.jpg`);
} finally {
  await browser.close();
}
