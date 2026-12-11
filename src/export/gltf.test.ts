import { describe, expect, it } from 'vitest';
import { flipGreen } from './gltf';

describe('flipGreen (normale DirectX → OpenGL pour glTF)', () => {
  it('inverse seulement le canal vert', () => {
    const d = new Uint8ClampedArray([10, 20, 30, 255, 128, 0, 255, 7]);
    flipGreen(d);
    expect([...d]).toEqual([10, 235, 30, 255, 128, 255, 255, 7]);
  });
});
