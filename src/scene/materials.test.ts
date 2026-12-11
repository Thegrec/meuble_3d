// Corrections de l'étape 2 : renommage reporté sur le matériau three, matériau de chant introuvable.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createBoard, type LibraryMaterial } from '../core/model';
import { MaterialResolver } from './materials';
import { BoardMeshes } from './boardMeshes';

const mat = (id: string, name: string): LibraryMaterial => ({
  id, name, maps: {}, normalDX: false, scaleMm: 1000, grainRotation: 0, source: 'image',
});

function setup() {
  const lib = [mat('m_a', 'Chêne'), mat('m_b', 'Noyer')];
  const provider = {
    get: (id: string | null | undefined) => lib.find((m) => m.id === id),
    readFile: async () => new Uint8Array(),
  };
  const renderer = { capabilities: { getMaxAnisotropy: () => 1, maxTextureSize: 4096 } } as unknown as THREE.WebGLRenderer;
  const resolver = new MaterialResolver(provider, renderer);
  const group = new THREE.Group();
  return { lib, resolver, meshes: new BoardMeshes(group, resolver) };
}

describe('MaterialResolver / BoardMeshes', () => {
  it('renommer un matériau met à jour material.name (export GLB)', () => {
    const { lib, resolver, meshes } = setup();
    const b = createBoard({ materialId: 'm_a' });
    meshes.sync([b], new Set());
    const main = (meshes.meshes()[0].material as THREE.Material[])[0];
    expect(main.name).toBe('Chêne');
    lib[0].name = 'Chêne massif';
    meshes.sync([b], new Set());
    expect(main.name).toBe('Chêne massif');
    expect(resolver.stats().materials).toBe(1);
  });

  it('matériau de chant introuvable : les chants reprennent le matériau principal', () => {
    const { resolver, meshes } = setup();
    const b = createBoard({ materialId: 'm_b', edgeMaterialId: 'disparu' });
    meshes.sync([b], new Set());
    const [main, edge] = meshes.meshes()[0].material as THREE.Material[];
    expect(edge).toBe(main);
    expect(edge).not.toBe(resolver.defaultEdge);
  });

  it('sans matériau du tout : bois clair par défaut (faces et chants)', () => {
    const { resolver, meshes } = setup();
    meshes.sync([createBoard({ edgeMaterialId: 'disparu' })], new Set());
    const [main, edge] = meshes.meshes()[0].material as THREE.Material[];
    expect(main).toBe(resolver.defaultFace);
    expect(edge).toBe(resolver.defaultEdge);
  });
});
