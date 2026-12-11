/**
 * Gizmo de transformation (TransformControls) appliqué à la sélection via un pivot.
 * Le pivot est placé sur la planche principale (dernière sélectionnée). Pendant le glisser,
 * la transformation relative du pivot est appliquée à toutes les planches sélectionnées,
 * puis le magnétisme (grille + bord à bord) corrige la translation.
 */
import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import type { Board, Vec3 } from '../core/model';
import { round } from '../core/model';
import { boardAabb, computeSnap, unionAabb, type SnapOptions } from '../core/snap';
import type { Viewer } from './viewer';

const DEG = Math.PI / 180;

export type GizmoMode = 'translate' | 'rotate';

export interface GizmoHost {
  selectedBoards(): Board[];
  otherBoards(): Board[];
  snapOptions(): SnapOptions;
  /** Appelé à chaque mouvement (modèle déjà modifié en place). */
  onLiveChange(): void;
  /** Appelé à la fin d'un glisser qui a modifié quelque chose. */
  onCommit(): void;
}

function boardMatrix(b: Board): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(b.rotation[0] * DEG, b.rotation[1] * DEG, b.rotation[2] * DEG, 'XYZ'));
  return new THREE.Matrix4().compose(new THREE.Vector3(...b.position), q, new THREE.Vector3(1, 1, 1));
}

export class Gizmo {
  readonly controls: TransformControls;
  private readonly pivot = new THREE.Object3D();
  private starts: { board: Board; matrix: THREE.Matrix4 }[] = [];
  private pivotStartInv = new THREE.Matrix4();
  private changed = false;
  private _mode: GizmoMode = 'translate';

  constructor(viewer: Viewer, private readonly host: GizmoHost) {
    this.pivot.name = 'Pivot de sélection';
    viewer.scene.add(this.pivot);
    const tc = new TransformControls(viewer.camera, viewer.canvas);
    // Taille réduite : la poignée centrale masque moins la planche (Maj+clic la traverse, voir editor.ts).
    tc.setSize(0.75);
    // API three ≥ 0.169 : le contrôleur n'est plus un Object3D, on ajoute son assistant.
    viewer.scene.add(tc.getHelper());
    this.controls = tc;

    tc.addEventListener('dragging-changed', (e) => {
      viewer.setNavigationEnabled(!e.value);
    });
    tc.addEventListener('mouseDown', () => this.begin());
    tc.addEventListener('objectChange', () => this.update());
    tc.addEventListener('mouseUp', () => this.end());
    viewer.onCameraChange((cam) => {
      tc.camera = cam;
    });
  }

  get dragging(): boolean {
    return this.controls.dragging;
  }

  /** Le pointeur survole-t-il une poignée du gizmo ? */
  get hovering(): boolean {
    return this.controls.axis !== null;
  }

  get mode(): GizmoMode {
    return this._mode;
  }

  setMode(mode: GizmoMode): void {
    this._mode = mode;
    this.controls.setMode(mode);
    this.controls.setSpace(mode === 'rotate' ? 'local' : 'world');
  }

  setRotationSnap(deg: number | null): void {
    this.controls.setRotationSnap(deg ? deg * DEG : null);
  }

  /** Rattache le gizmo à la sélection (ou le détache si vide). */
  attach(boards: Board[]): void {
    if (this.dragging) return;
    const primary = boards[boards.length - 1];
    if (!primary) {
      this.controls.detach();
      return;
    }
    this.pivot.position.set(...primary.position);
    this.pivot.rotation.set(primary.rotation[0] * DEG, primary.rotation[1] * DEG, primary.rotation[2] * DEG, 'XYZ');
    this.pivot.updateMatrixWorld(true);
    if (this.controls.object !== this.pivot) this.controls.attach(this.pivot);
  }

  private begin(): void {
    this.pivot.updateMatrix();
    this.pivotStartInv.copy(this.pivot.matrix).invert();
    this.starts = this.host.selectedBoards().map((b) => ({ board: b, matrix: boardMatrix(b) }));
    this.changed = false;
  }

  private applyPivot(): void {
    this.pivot.updateMatrix();
    const delta = new THREE.Matrix4().multiplyMatrices(this.pivot.matrix, this.pivotStartInv);
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const e = new THREE.Euler();
    for (const { board, matrix } of this.starts) {
      new THREE.Matrix4().multiplyMatrices(delta, matrix).decompose(p, q, s);
      e.setFromQuaternion(q, 'XYZ');
      board.position = [round(p.x, 3), round(p.y, 3), round(p.z, 3)];
      board.rotation = [round(e.x / DEG, 3), round(e.y / DEG, 3), round(e.z / DEG, 3)];
    }
  }

  private update(): void {
    if (!this.controls.dragging || this.starts.length === 0) return;
    this.applyPivot();
    if (this._mode === 'translate') {
      const axisName = this.controls.axis ?? 'XYZ';
      const axes: [boolean, boolean, boolean] = [axisName.includes('X'), axisName.includes('Y'), axisName.includes('Z')];
      const moving = unionAabb(this.starts.map((s) => boardAabb(s.board)));
      const others = this.host.otherBoards().map(boardAabb);
      if (moving) {
        const { delta } = computeSnap(moving, others, this.host.snapOptions(), axes);
        if (delta[0] !== 0 || delta[1] !== 0 || delta[2] !== 0) {
          this.pivot.position.add(new THREE.Vector3(...(delta as Vec3)));
          this.applyPivot();
        }
      }
    }
    this.changed = true;
    this.host.onLiveChange();
  }

  private end(): void {
    if (this.changed) this.host.onCommit();
    this.starts = [];
    this.changed = false;
  }
}
