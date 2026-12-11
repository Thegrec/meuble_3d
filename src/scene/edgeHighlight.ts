/**
 * Surbrillance des arêtes pendant « Joindre » : arête survolée (jaune) et arête déjà choisie (vert).
 * Lignes épaisses en pixels (LineSegments2), dessinées par-dessus les planches.
 */
import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import type { Edge } from '../core/edges';

export type EdgeSlot = 'hover' | 'picked';

export class EdgeHighlight {
  private readonly lines = new Map<EdgeSlot, LineSegments2>();

  constructor(scene: THREE.Scene, private readonly canvas: HTMLCanvasElement) {
    const make = (slot: EdgeSlot, color: number, width: number, order: number) => {
      const mat = new LineMaterial({ color, linewidth: width, depthTest: false, transparent: true });
      const line = new LineSegments2(new LineSegmentsGeometry(), mat);
      line.renderOrder = order;
      line.visible = false;
      line.frustumCulled = false;
      line.raycast = () => {};
      line.name = slot === 'hover' ? 'Arête survolée' : 'Arête choisie';
      scene.add(line);
      this.lines.set(slot, line);
    };
    make('picked', 0x33d17a, 6, 30);
    make('hover', 0xffd43b, 5, 31);
  }

  set(slot: EdgeSlot, edge: Edge | null): void {
    const line = this.lines.get(slot)!;
    if (!edge) { line.visible = false; return; }
    (line.material as LineMaterial).resolution.set(this.canvas.clientWidth || 1, this.canvas.clientHeight || 1);
    line.geometry.setPositions([...edge.a, ...edge.b]);
    line.visible = true;
  }

  clear(): void {
    this.set('hover', null);
    this.set('picked', null);
  }

  /** Objets à masquer pendant un export PNG. */
  objects(): THREE.Object3D[] {
    return [...this.lines.values()];
  }
}
