import { describe, expect, it } from 'vitest';
import { fitSize, imageSize } from './imageSize';

const { readFileSync } = (await import(/* @vite-ignore */ `node:${'fs'}`)) as { readFileSync(p: URL): Uint8Array };
const FIXTURES = new URL('../../tests/fixtures/', import.meta.url);

describe('imageSize', () => {
  it('JPEG réel (fixture)', () => {
    const s = imageSize(new Uint8Array(readFileSync(new URL('noyer-teinte.jpg', FIXTURES))));
    expect(s).not.toBeNull();
    expect(s!.width).toBeGreaterThan(0);
    expect(s!.height).toBeGreaterThan(0);
  });
  it('PNG : IHDR', () => {
    const b = new Uint8Array(24);
    b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(b.buffer).setUint32(16, 8192);
    new DataView(b.buffer).setUint32(20, 4096);
    expect(imageSize(b)).toEqual({ width: 8192, height: 4096 });
  });
  it('JPEG synthétique : APP0 puis SOF0', () => {
    const b = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0x10, 0x00, 0x20, 0x00, 3, 0, 0, 0, 0]);
    expect(imageSize(b)).toEqual({ width: 8192, height: 4096 });
  });
  it('données inconnues ou tronquées : null', () => {
    expect(imageSize(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(imageSize(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 200]))).toBeNull();
  });
});

describe('fitSize', () => {
  it('réduit le plus grand côté à max, proportions conservées', () => {
    expect(fitSize(8192, 4096, 4096)).toEqual({ width: 4096, height: 2048 });
    expect(fitSize(2048, 2048, 4096)).toEqual({ width: 2048, height: 2048 });
  });
});
