import { describe, expect, it } from 'vitest';
import { exportSize } from './exportSize';
import { parseGlb } from './glb';

describe('taille de l\'export PNG', () => {
  const base = { width: 1000, height: 600 };
  it('multiplicateurs', () => {
    expect(exportSize(base, 1)).toEqual({ width: 1000, height: 600, clamped: false });
    expect(exportSize(base, 2)).toEqual({ width: 2000, height: 1200, clamped: false });
    expect(exportSize(base, 4)).toEqual({ width: 4000, height: 2400, clamped: false });
  });
  it('largeur personnalisée (rapport conservé)', () => {
    expect(exportSize(base, 'custom', 1920)).toEqual({ width: 1920, height: 1152, clamped: false });
    expect(() => exportSize(base, 'custom', 0)).toThrow();
    expect(() => exportSize(base, 'custom', Number.NaN)).toThrow();
  });
  it('limite 8192 et limite GPU', () => {
    expect(exportSize(base, 'custom', 10000)).toEqual({ width: 8192, height: 4915, clamped: true });
    expect(exportSize({ width: 600, height: 1000 }, 'custom', 6000)).toEqual({ width: 4915, height: 8192, clamped: true });
    expect(exportSize(base, 4, undefined, 2048)).toEqual({ width: 2048, height: 1229, clamped: true });
  });
});

function makeGlb(json: object, bin = new Uint8Array(0)): Uint8Array {
  let j = new TextEncoder().encode(JSON.stringify(json));
  const pad = (4 - (j.length % 4)) % 4;
  j = Uint8Array.from([...j, ...Array(pad).fill(0x20)]);
  const binPad = (4 - (bin.length % 4)) % 4;
  const hasBin = bin.length > 0;
  const total = 12 + 8 + j.length + (hasBin ? 8 + bin.length + binPad : 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, j.length, true); dv.setUint32(16, 0x4e4f534a, true); out.set(j, 20);
  if (hasBin) {
    const o = 20 + j.length;
    dv.setUint32(o, bin.length + binPad, true); dv.setUint32(o + 4, 0x004e4942, true); out.set(bin, o + 8);
  }
  return out;
}

describe('lecture GLB', () => {
  it('lit en-tête, JSON et bloc binaire', () => {
    const info = parseGlb(makeGlb({ asset: { version: '2.0' }, nodes: [{ name: 'a' }] }, new Uint8Array([1, 2, 3, 4])));
    expect(info.version).toBe(2);
    expect(info.json.nodes?.[0].name).toBe('a');
    expect(info.binLength).toBe(4);
  });
  it('refuse les fichiers invalides', () => {
    expect(() => parseGlb(new Uint8Array(10))).toThrow(/court/);
    const g = makeGlb({ asset: {} });
    const bad = g.slice(); bad[0] = 0;
    expect(() => parseGlb(bad)).toThrow(/magique/);
    expect(() => parseGlb(g.slice(0, g.length - 4))).toThrow(/incohérente/);
  });
});
