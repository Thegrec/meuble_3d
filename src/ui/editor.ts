/**
 * Contrôleur de l'éditeur : état du projet, sélection, historique, bibliothèque de matériaux,
 * liaison UI ↔ scène.
 */
import * as THREE from 'three';
import {
  cloneBoard, createBoard, createProject, isCylinder, keepGrainAxis, newId, nextBoardName, normalizeTaper, round, truncateText,
  type Board, type Project, type Vec3,
} from '../core/model';
import { History } from '../core/history';
import { boardAabb, computeSnap, DEFAULT_SNAP, unionAabb, type SnapOptions } from '../core/snap';
import {
  cleanupGroups, elementCount, expandToGroups, linkBoards, nudgeAxes, nudgeStep, regroupCopies, unlinkBoards,
} from '../core/link';
import { Viewer, type ViewName } from '../scene/viewer';
import { BoardMeshes } from '../scene/boardMeshes';
import { MaterialResolver } from '../scene/materials';
import { Gizmo, type GizmoMode } from '../scene/gizmo';
import { EdgeHighlight } from '../scene/edgeHighlight';
import { HANDLE_SECTION, handleFor, hardwareList, setDoorAngle } from '../core/doors';
import { BISCUITS, DEFAULT_JOINT_OPTIONS, planJoinery, type JointKind, type JointOptions } from '../core/joinery';
import { describeGroove, grooveAt, grooveFits, normalizeGrooves, type BoardGroove } from '../core/grooves';
import { describeHole, holeFaceName, holePlaneAxes, normalizeHoles, type BoardHole, type HoleShape } from '../core/holes';
import {
  acceptedHoles, holeFits,
  describeProfiles, maxProfileSize, normalizeProfiles, profileLabel, rabbetAxes, setProfile, type EdgeProfileType,
} from '../core/profile';
import {
  boardEdges, edgeJoinDelta, normalizeAngle, pointSegmentDistance2D, rotateAboutLine, type Edge,
} from '../core/edges';

/** Arête désignée : planche + index dans boardEdges(). */
interface EdgeRef {
  boardId: string;
  index: number;
}

/**
 * Charnière proposée après une jonction : la pièce déplacée (et son groupe d'avant la jonction)
 * peut pivoter autour de l'arête collée. Valable tant que le projet n'a pas changé autrement.
 */
interface Hinge {
  /** Pose de chaque pièce pivotante à 0° (position de jonction). */
  origin: Map<string, { position: Vec3; rotation: Vec3 }>;
  point: Vec3;
  dir: Vec3;
  angle: number;
  name: string;
  /** Projet sérialisé après la dernière application : toute autre modification ferme la charnière. */
  snapshot: string;
}
import { IMPORT_EXTENSIONS, MaterialLibrary, type LibraryPatch } from '../materials/library';
import { isCancelled, platform, type Platform } from '../platform';
import { formatBytes } from '../core/ambientcg';
import { BoardList } from './boardList';
import { PropertiesPanel, type BoardPatch } from './properties';
import { LibraryPanel, MATERIAL_DRAG_TYPE, type ApplySlot, type ApplyTarget } from './libraryPanel';
import { openOnlineDialog } from './onlineDialog';
import { choiceDialog, confirmDialog } from './confirmDialog';
import { openTemplateDialog, type TemplateContext, type TemplateKind } from './templateDialog';
import { $, h, isTyping, parseNumber } from './dom';
import {
  buildProjectJson, nameFromFileName, planMaterialMerge, projectFileName, projectFingerprint, referencedMaterialIds, remapBoards,
  PROJECT_EXTENSION, ProjectFileError, ZIP_LIMITS, type ProjectView,
} from '../core/projectFile';
import { packProjectZip, rejectOversizedImages, unpackProjectZip } from '../core/projectZip';
import { buildCutList, cutListToCsv } from '../core/cutlist';
import { exportGlb } from '../export/gltf';
import { DropdownMenu } from './menu';
import { cutListDialog, infoDialog, pngDialog, shortcutsDialog } from './exportDialogs';

const VIEW_HELP: Record<ViewName, string> = {
  orbit: 'Clic gauche : tourner · Clic droit : déplacer · Molette : zoom · Clic molette sur une planche : la déplacer',
  face: 'Vue de face — Clic droit : déplacer · Molette : zoom · Clic molette sur une planche : la déplacer',
  dessus: 'Vue de dessus — Clic droit : déplacer · Molette : zoom · Clic molette sur une planche : la déplacer',
  cote: 'Vue de côté — Clic droit : déplacer · Molette : zoom · Clic molette sur une planche : la déplacer',
};

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

const AXIS_LABEL = ['X', 'Y', 'Z'] as const;

const PROJECT_FILTERS = [{ name: 'Projet Meuble3D', extensions: [PROJECT_EXTENSION] }];
/** Taille maximale d'un fichier .meuble3d lu (contenu ≤ ZIP_LIMITS.maxTotalBytes, plus une marge). */
const MAX_PROJECT_FILE_BYTES = ZIP_LIMITS.maxTotalBytes + 64 * 1024 ** 2;
/** Taille maximale d'un fichier choisi à l'import d'un matériau (ZIP ambientCG ou image). */
const MAX_IMPORT_FILE_BYTES = 1024 ** 3;

/** F5, Ctrl+F5, Ctrl+R, Ctrl+Maj+R (rechargement), Ctrl+P (impression), Ctrl+F (recherche). */
function isBrowserShortcut(e: KeyboardEvent): boolean {
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.key === 'F5' || e.key === 'BrowserRefresh') return true;
  const k = e.key.toLowerCase();
  return ctrl && !e.altKey && (k === 'r' || k === 'p' || k === 'f');
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

export class Editor {
  project: Project = createProject();
  /** Identifiants sélectionnés, dans l'ordre ; le dernier est la planche principale. */
  selection: string[] = [];
  readonly history: History<Project>;
  readonly snap: SnapOptions = { ...DEFAULT_SNAP };

  readonly platform: Platform = platform();
  readonly library: MaterialLibrary;
  readonly viewer: Viewer;
  readonly resolver: MaterialResolver;
  private readonly meshes: BoardMeshes;
  readonly gizmo: Gizmo;
  private readonly list: BoardList;
  private readonly props: PropertiesPanel;
  private readonly libraryPanel: LibraryPanel;
  private readonly raycaster = new THREE.Raycaster();
  private statusTimer = 0;
  /** Chargement initial de la bibliothèque (attendu par les tests et les captures). */
  readonly ready: Promise<void>;
  /** Chemin du fichier projet (Tauri) : réutilisé par « Enregistrer ». */
  filePath: string | null = null;
  /** Le chemin a déjà été écrit avec succès (autorisé par pick_save pour la session). */
  private filePathWritable = false;
  /** Nom du fichier projet courant (affichage, nom proposé à l'enregistrement). */
  fileName: string | null = null;
  /** Empreinte du projet au dernier enregistrement / ouverture (indicateur « * »). */
  private savedFingerprint: string;
  private fileMenu!: DropdownMenu;
  /** Opération de fichier en cours (évite les doubles déclenchements). */
  private busy = false;
  /** Dernier état « modifié » signalé à la plateforme (protection de la fermeture). */
  private reportedDirty = false;
  /** Dialogue de fermeture déjà affiché. */
  private closing = false;
  /** Dernier déplacement aux flèches (pour regrouper les appuis dans une seule annulation). */
  private lastNudge: { time: number; ids: string } | null = null;
  /** Mode « Joindre » (choix de deux arêtes). */
  private edgeMode = false;
  private edgeFirst: EdgeRef | null = null;
  private edgeHover: EdgeRef | null = null;
  private readonly edgeHighlight: EdgeHighlight;
  private hinge: Hinge | null = null;
  /** Mode « Profil d'arête » : clic sur une arête = quart de rond / chanfrein (ou retrait). */
  private profileMode = false;
  private profileType: EdgeProfileType | null = 'round';
  private profileSize = 6;
  /** Feuillure : largeur de l'entaille (longueur du tenon), en mm. */
  private profileWidth = 30;
  /** Mode « Percer » : clic sur une face = trou perpendiculaire à cette face. */
  private drillMode = false;
  private drillShape: HoleShape = 'round';
  private drillSize = 35;
  /** Profondeur en mm ; null = traversant. */
  private drillDepth: number | null = null;
  /** Mode « Rainurer » : clic sur une face = rainure parallèle au bord le plus proche. */
  private grooveMode = false;
  /** Panneau « Assembler » ouvert (agit sur la sélection, sans mode de clic). */
  private assembleOpen = false;
  private jointOpts: JointOptions = { ...DEFAULT_JOINT_OPTIONS };
  private grooveWidth = 8;
  private grooveDepth = 10;

  constructor() {
    this.history = new History(this.project);
    this.library = new MaterialLibrary(this.platform);
    this.savedFingerprint = this.fingerprint();
    this.viewer = new Viewer($('viewport'));
    this.resolver = new MaterialResolver(this.library, this.viewer.renderer, (msg) => this.status(msg, true));
    this.meshes = new BoardMeshes(this.viewer.boardsGroup, this.resolver);
    this.edgeHighlight = new EdgeHighlight(this.viewer.scene, this.viewer.canvas);
    this.gizmo = new Gizmo(this.viewer, {
      selectedBoards: () => this.selectedBoards(),
      otherBoards: () => this.project.boards.filter((b) => !this.selection.includes(b.id)),
      snapOptions: () => this.snap,
      onLiveChange: () => {
        this.meshes.updateTransforms(this.selectedBoards());
        this.props.render(this.selectedBoards());
      },
      onCommit: () => this.commit(),
    });
    this.list = new BoardList($('board-list'), $('board-count'), {
      select: (id, additive, single) => this.select(id, additive, single),
      rename: (id, name) => this.updateBoard(id, { name }),
    });
    this.props = new PropertiesPanel($('properties'), {
      apply: (id, patch) => this.updateBoard(id, patch),
      error: (msg) => this.status(msg, true),
      materials: () => this.library.materials,
      profileEdges: () => this.startProfile(),
      drill: () => this.startDrill(),
      groove: () => this.startGroove(),
      doorAngle: (id, angle) => this.setDoorOpening(id, angle),
      hasHandle: (id) => this.project.boards.some((b) => b.fixedTo === id),
      doorHandle: (id, on) => this.setDoorHandle(id, on),
    });
    this.libraryPanel = new LibraryPanel($('library'), this.library, {
      importFiles: () => void this.importMaterials(false),
      importFolder: () => void this.importMaterials(true),
      openOnline: () => openOnlineDialog(this.library, {
        imported: (m) => {
          this.libraryPanel.setActive(m.id);
          this.status(`Matériau « ${m.name} » téléchargé et ajouté à la bibliothèque.`);
        },
        failed: (name, e) => {
          if (isCancelled(e)) this.status(`Téléchargement de « ${name} » annulé.`);
          else this.status(`Téléchargement de « ${name} » impossible : ${errorText(e)}`, true);
        },
      }),
      apply: (id, slot, target) => this.applyMaterial(id, slot, target),
      update: (id, patch) => void this.updateMaterial(id, patch),
      remove: (id) => void this.removeMaterial(id),
      error: (msg) => this.status(msg, true),
      counts: () => ({ selected: this.selection.length, total: this.project.boards.length }),
      usage: (id) => this.project.boards.filter((b) => b.materialId === id || b.edgeMaterialId === id).length,
    });
    this.library.onChange(() => this.refresh());
    this.library.onDownloads(() => this.renderDownloads());
    this.bindToolbar();
    this.bindTabs();
    this.bindViewport();
    this.bindKeyboard();
    this.applySnapSettings();
    this.refresh();
    this.viewer.frame(null);
    this.ready = this.library.load().then(() => {
      if (this.library.warning) {
        this.status(this.library.warning, true);
        void infoDialog('Bibliothèque de matériaux', this.library.warning);
      }
    }, (e) => {
      this.status(`Bibliothèque de matériaux illisible : ${errorText(e)}`, true);
    });
    this.bindWindow();
  }

  // ------------------------------------------------------------------ état

  selectedBoards(): Board[] {
    return this.selection
      .map((id) => this.project.boards.find((b) => b.id === id))
      .filter((b): b is Board => !!b);
  }

  /** Valide l'état courant dans l'historique et rafraîchit l'interface. */
  commit(): void {
    this.lastNudge = null;
    this.history.commit(this.project);
    this.refresh();
  }

  refresh(): void {
    const ids = new Set(this.project.boards.map((b) => b.id));
    this.selection = this.selection.filter((id) => ids.has(id));
    const sel = new Set(this.selection);
    this.meshes.sync(this.project.boards, sel);
    this.list.render(this.project.boards, sel);
    this.props.render(this.selectedBoards());
    this.libraryPanel.render();
    // Mode Joindre : pas de gizmo (il intercepterait les clics sur les arêtes).
    this.gizmo.attach(this.edgeMode || this.profileMode || this.drillMode || this.grooveMode ? [] : this.selectedBoards());
    if (this.drillMode || this.grooveMode) {
      this.hinge = null;
      this.edgeHighlight.clear();
    } else if (this.profileMode) {
      this.hinge = null;
      this.edgeHighlight.set('picked', null);
      this.edgeHighlight.set('hover', this.edgeOf(this.edgeHover));
    } else if (this.edgeMode) {
      // Annuler/rétablir pendant le choix : l'arête choisie suit sa planche (ou disparaît avec elle).
      if (this.edgeFirst && !this.project.boards.some((b) => b.id === this.edgeFirst!.boardId)) this.edgeFirst = null;
      this.edgeHighlight.set('picked', this.edgeOf(this.edgeFirst));
      this.edgeHighlight.set('hover', this.edgeOf(this.edgeHover));
    } else {
      if (this.hinge && JSON.stringify(this.project) !== this.hinge.snapshot) this.hinge = null;
      const h = this.hinge;
      this.edgeHighlight.set('picked', h
        ? { a: h.point, b: [h.point[0] + h.dir[0], h.point[1] + h.dir[1], h.point[2] + h.dir[2]] }
        : null);
      this.edgeHighlight.set('hover', null);
    }
    this.renderHinge();
    this.renderProfilePanel();
    this.renderDrillPanel();
    this.renderGroovePanel();
    this.renderAssemblePanel();
    const box = this.contentBox();
    if (box) this.viewer.fitShadow(box);
    ($('btn-undo') as HTMLButtonElement).disabled = !this.history.canUndo;
    ($('btn-redo') as HTMLButtonElement).disabled = !this.history.canRedo;
    ($('btn-duplicate') as HTMLButtonElement).disabled = sel.size === 0;
    ($('btn-delete') as HTMLButtonElement).disabled = sel.size === 0;
    const elements = elementCount(this.project.boards, this.selection);
    ($('btn-link') as HTMLButtonElement).disabled = elements < 2;
    ($('btn-join') as HTMLButtonElement).disabled = this.project.boards.length < 2;
    ($('btn-unlink') as HTMLButtonElement).disabled = !this.selectedBoards().some((b) => b.groupId);
    this.updateTitle();
  }

  /** Le projet a-t-il des modifications non enregistrées ? */
  get dirty(): boolean {
    return this.fingerprint() !== this.savedFingerprint;
  }

  /** Empreinte du projet et des matériaux utilisés (leur copie est enregistrée dans le projet). */
  private fingerprint(): string {
    return projectFingerprint(this.project, this.library.materials);
  }

  /** Titre de la fenêtre « Nom* — Meuble3D », champ du nom et pastille de modification. */
  private updateTitle(): void {
    const dirty = this.dirty;
    const title = `${this.project.name}${dirty ? '*' : ''} — Meuble3D`;
    const input = $('project-name') as HTMLInputElement;
    if (document.activeElement !== input) input.value = this.project.name;
    input.title = this.fileName ? `Fichier : ${this.filePath ?? this.fileName}` : 'Projet non enregistré';
    $('dirty-mark').hidden = !dirty;
    if (dirty !== this.reportedDirty) {
      this.reportedDirty = dirty;
      this.platform.setDirty(dirty);
    }
    if (document.title !== title) {
      document.title = title;
      if (this.platform.kind === 'tauri') {
        // Nécessite la permission core:window:allow-set-title (sinon ignoré : le titre HTML reste à jour).
        import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow().setTitle(title)).catch(() => {});
      }
    }
  }

  status(msg: string, error = false): void {
    const el = $('status');
    el.textContent = msg;
    el.classList.toggle('error', error);
    window.clearTimeout(this.statusTimer);
    this.statusTimer = window.setTimeout(() => {
      el.textContent = 'Prêt.';
      el.classList.remove('error');
    }, error ? 8000 : 5000);
  }

  // ------------------------------------------------------------------ actions

  /**
   * Sélection d'une planche. Une planche liée entraîne tout son groupe, sauf avec `single`
   * (Alt+clic) qui ne prend que la planche visée (pour la modifier seule).
   */
  select(id: string | null, additive = false, single = false): void {
    if (this.gizmo.dragging || this.middleDragging) return;
    const group = (x: string) => (single ? [x] : expandToGroups(this.project.boards, [x]));
    if (id === null) {
      if (!additive) this.selection = [];
    } else if (additive) {
      const members = group(id);
      this.selection = this.selection.includes(id)
        ? this.selection.filter((s) => !members.includes(s))
        : [...this.selection.filter((s) => !members.includes(s)), ...members];
    } else {
      this.selection = group(id);
    }
    this.refresh();
  }

  /** Lie les planches sélectionnées (et leurs groupes) : elles se déplacent ensuite ensemble. */
  linkSelection(): void {
    if (elementCount(this.project.boards, this.selection) < 2) {
      this.status('Sélectionnez au moins deux planches (Maj+clic) pour les lier.', true);
      return;
    }
    const n = linkBoards(this.project.boards, this.selection, newId('g'));
    this.selection = expandToGroups(this.project.boards, this.selection);
    this.commit();
    this.status(`${n} planches liées : elles se déplacent maintenant ensemble (Alt+clic pour en sélectionner une seule).`);
  }

  unlinkSelection(): void {
    const n = unlinkBoards(this.project.boards, this.selection);
    if (n === 0) { this.status('Aucune planche liée dans la sélection.', true); return; }
    this.commit();
    this.status(`${n} planches déliées.`);
  }

  // ------------------------------------------------------------------ joindre par arêtes

  /** Mode « Joindre » : clic sur une arête de la pièce fixe, puis sur une arête de la pièce à déplacer. */
  startEdgeJoin(): void {
    if (this.project.boards.length < 2) {
      this.status('Joindre : il faut au moins deux planches.', true);
      return;
    }
    this.stopProfile(false);
    this.stopDrill(false);
    this.stopGroove(false);
    this.closeAssemble();
    this.edgeMode = true;
    this.hinge = null;
    this.edgeFirst = null;
    this.edgeHover = null;
    this.edgeHighlight.clear();
    $('btn-join').classList.add('active');
    this.viewer.canvas.classList.add('edge-mode');
    this.refresh();
    this.status('Joindre : cliquez sur l\'arête de la pièce FIXE (Échap pour annuler).');
  }

  cancelEdgeJoin(message = true): void {
    if (!this.edgeMode) return;
    this.edgeMode = false;
    this.edgeFirst = null;
    this.edgeHover = null;
    this.edgeHighlight.clear();
    $('btn-join').classList.remove('active');
    this.viewer.canvas.classList.remove('edge-mode');
    this.viewer.canvas.style.cursor = '';
    this.refresh();
    if (message) this.status('Joindre annulé.');
  }

  /** Arête la plus proche du pointeur (≤ 14 px), sur la planche survolée en priorité. */
  private edgeAt(clientX: number, clientY: number): EdgeRef | null {
    const rect = this.viewer.canvas.getBoundingClientRect();
    const p: [number, number] = [clientX - rect.left, clientY - rect.top];
    const cam = this.viewer.camera;
    const toScreen = (v: Vec3): [number, number] | null => {
      const s = new THREE.Vector3(...v).project(cam);
      if (s.z < -1 || s.z > 1) return null;
      return [(s.x + 1) / 2 * rect.width, (1 - s.y) / 2 * rect.height];
    };
    const best = (boards: Board[], limit: number): EdgeRef | null => {
      let found: EdgeRef | null = null;
      let bestD = limit;
      for (const b of boards) {
        boardEdges(b).forEach((edge, index) => {
          const a = toScreen(edge.a);
          const c = toScreen(edge.b);
          if (!a || !c) return;
          const d = pointSegmentDistance2D(p, a, c);
          if (d < bestD) { bestD = d; found = { boardId: b.id, index }; }
        });
      }
      return found;
    };
    const hitId = this.boardAt(clientX, clientY);
    const hit = hitId ? this.project.boards.find((b) => b.id === hitId) : undefined;
    return (hit && best([hit], 14)) || best(this.project.boards, 10);
  }

  private edgeOf(ref: EdgeRef | null): Edge | null {
    if (!ref) return null;
    const b = this.project.boards.find((x) => x.id === ref.boardId);
    return b ? boardEdges(b)[ref.index] ?? null : null;
  }

  private edgeHoverAt(clientX: number, clientY: number): void {
    this.edgeHover = this.edgeAt(clientX, clientY);
    this.edgeHighlight.set('hover', this.edgeOf(this.edgeHover));
    this.viewer.canvas.style.cursor = this.edgeHover ? 'pointer' : 'crosshair';
  }

  private edgeClick(clientX: number, clientY: number): void {
    const ref = this.edgeAt(clientX, clientY);
    if (!ref) {
      this.status('Aucune arête ici : visez une arête (elle s\'allume en jaune au survol).', true);
      return;
    }
    const first = this.edgeFirst && this.project.boards.some((b) => b.id === this.edgeFirst!.boardId) ? this.edgeFirst : null;
    const sameElement = first && expandToGroups(this.project.boards, [first.boardId]).includes(ref.boardId);
    if (!first || sameElement) {
      // Premier choix (ou nouveau choix sur la même pièce / le même groupe).
      this.edgeFirst = ref;
      this.edgeHighlight.set('picked', this.edgeOf(ref));
      const name = this.project.boards.find((b) => b.id === ref.boardId)?.name ?? '';
      this.status(`Arête de « ${name} » choisie (fixe). Cliquez maintenant sur l'arête de la pièce à DÉPLACER.`);
      return;
    }
    const fixedEdge = this.edgeOf(first)!;
    const movingEdge = this.edgeOf(ref)!;
    const delta = edgeJoinDelta(fixedEdge, movingEdge);
    const moving = new Set(expandToGroups(this.project.boards, [ref.boardId]));
    for (const b of this.project.boards) {
      if (!moving.has(b.id)) continue;
      b.position = [round(b.position[0] + delta[0], 3), round(b.position[1] + delta[1], 3), round(b.position[2] + delta[2], 3)];
    }
    linkBoards(this.project.boards, [first.boardId, ref.boardId], newId('g'));
    const fixedName = this.project.boards.find((b) => b.id === first.boardId)?.name ?? '';
    const movingName = this.project.boards.find((b) => b.id === ref.boardId)?.name ?? '';
    this.edgeMode = false;
    this.edgeFirst = null;
    this.edgeHover = null;
    this.edgeHighlight.clear();
    $('btn-join').classList.remove('active');
    this.viewer.canvas.classList.remove('edge-mode');
    this.viewer.canvas.style.cursor = '';
    this.selection = expandToGroups(this.project.boards, [ref.boardId]);
    this.commit();
    // Charnière : la pièce déplacée (et son ancien groupe) pivote autour de l'arête fixe.
    const origin = new Map<string, { position: Vec3; rotation: Vec3 }>();
    for (const b of this.project.boards) {
      if (moving.has(b.id)) origin.set(b.id, { position: [...b.position] as Vec3, rotation: [...b.rotation] as Vec3 });
    }
    this.hinge = {
      origin,
      point: [...fixedEdge.a] as Vec3,
      dir: [fixedEdge.b[0] - fixedEdge.a[0], fixedEdge.b[1] - fixedEdge.a[1], fixedEdge.b[2] - fixedEdge.a[2]],
      angle: 0,
      name: movingName,
      snapshot: JSON.stringify(this.project),
    };
    this.refresh();
    const moved = Math.hypot(...delta);
    this.status(`${moved > 0
      ? `« ${movingName} » déplacée de ${String(round(moved, 1)).replace('.', ',')} mm : arêtes collées à « ${fixedName} », pièces liées.`
      : `Arêtes déjà collées : « ${movingName} » et « ${fixedName} » liées.`} Panneau « Charnière » : faites-la pivoter autour de l'arête.`);
  }

  // ------------------------------------------------------------------ profils d'arêtes

  /** Mode « Profil d'arête » : chaque clic sur une arête lui applique le profil choisi dans le panneau. */
  startProfile(): void {
    if (this.project.boards.length === 0) {
      this.status('Profil d\'arête : ajoutez d\'abord une planche.', true);
      return;
    }
    this.cancelEdgeJoin(false);
    this.stopDrill(false);
    this.stopGroove(false);
    this.closeAssemble();
    this.hinge = null;
    this.profileMode = true;
    this.edgeHover = null;
    this.edgeHighlight.clear();
    $('btn-profile').classList.add('active');
    this.viewer.canvas.classList.add('edge-mode');
    this.refresh();
    this.status('Profil d\'arête : choisissez le profil et sa taille, puis cliquez sur les arêtes (Échap pour terminer).');
  }

  stopProfile(message = true): void {
    if (!this.profileMode) return;
    this.profileMode = false;
    this.edgeHover = null;
    this.edgeHighlight.clear();
    $('btn-profile').classList.remove('active');
    this.viewer.canvas.classList.remove('edge-mode');
    this.viewer.canvas.style.cursor = '';
    this.refresh();
    if (message) this.status('Profil d\'arête terminé.');
  }

  private profileClick(clientX: number, clientY: number): void {
    const ref = this.edgeAt(clientX, clientY);
    if (!ref) {
      this.status('Aucune arête ici : visez une arête (elle s\'allume en jaune au survol).', true);
      return;
    }
    const b = this.project.boards.find((x) => x.id === ref.boardId);
    if (!b) return;
    if (isCylinder(b)) {
      this.status('Les profils d\'arête ne s\'appliquent qu\'aux planches (pas aux pieds cylindriques).', true);
      return;
    }
    const current = b.profiles?.find((p) => p.edge === ref.index);
    const type = this.profileType;
    let size: number;
    let width: number | undefined;
    if (type === 'rabbet') {
      const { depthAxis, widthAxis } = rabbetAxes(b.size, ref.index);
      size = Math.min(this.profileSize, b.size[depthAxis]);
      width = Math.min(this.profileWidth, b.size[widthAxis]);
    } else {
      size = Math.min(this.profileSize, maxProfileSize(b.size, ref.index));
    }
    const reduced = size < this.profileSize || (width !== undefined && width < this.profileWidth);
    // Même profil déjà posé sur cette arête : le clic le retire.
    const same = current && current.type === type && Math.abs(current.size - size) < 1e-6
      && (type !== 'rabbet' || Math.abs((current.width ?? 0) - (width ?? 0)) < 1e-6);
    const remove = type === null || !!same;
    const list = setProfile(b.profiles, ref.index, remove ? null : type, size, width);
    if (list.length) b.profiles = list;
    else delete b.profiles;
    this.commit();
    if (remove) {
      this.status(current ? `Profil retiré de l'arête de « ${b.name} ».` : `Cette arête de « ${b.name} » n'a pas de profil.`, !current);
    } else {
      const label = profileLabel({ type: type!, size: round(size, 2), width: width === undefined ? undefined : round(width, 2) });
      this.status(`${label.charAt(0).toUpperCase() + label.slice(1)} sur l'arête de « ${b.name} »`
        + (reduced ? ` (réduit au maximum possible pour cette arête)` : '')
        + ` — ${describeProfiles(b.profiles)}. Recliquez pour le retirer.`);
    }
  }

  private renderProfilePanel(): void {
    $('profile-panel').hidden = !this.profileMode;
    if (!this.profileMode) return;
    $('profile-round').classList.toggle('active', this.profileType === 'round');
    $('profile-chamfer').classList.toggle('active', this.profileType === 'chamfer');
    $('profile-rabbet').classList.toggle('active', this.profileType === 'rabbet');
    $('profile-remove').classList.toggle('active', this.profileType === null);
    const rabbet = this.profileType === 'rabbet';
    $('profile-size-label').textContent = rabbet ? 'Profondeur' : 'Taille';
    $('profile-width-field').hidden = !rabbet;
    const input = $('profile-size') as HTMLInputElement;
    input.disabled = this.profileType === null;
    if (document.activeElement !== input) input.value = String(this.profileSize).replace('.', ',');
    const width = $('profile-width') as HTMLInputElement;
    if (document.activeElement !== width) width.value = String(this.profileWidth).replace('.', ',');
  }

  // ------------------------------------------------------------------ trous

  /** Mode « Percer » : chaque clic sur une face de planche y perce un trou (réglages du panneau). */
  startDrill(): void {
    if (this.project.boards.length === 0) {
      this.status('Percer : ajoutez d\'abord une planche.', true);
      return;
    }
    this.cancelEdgeJoin(false);
    this.stopProfile(false);
    this.stopGroove(false);
    this.closeAssemble();
    this.hinge = null;
    this.drillMode = true;
    $('btn-drill').classList.add('active');
    this.viewer.canvas.classList.add('edge-mode');
    this.refresh();
    this.status('Percer : choisissez la forme et la taille, puis cliquez sur une face de planche à l\'endroit du centre du trou (Échap pour terminer).');
  }

  stopDrill(message = true): void {
    if (!this.drillMode) return;
    this.drillMode = false;
    $('btn-drill').classList.remove('active');
    this.viewer.canvas.classList.remove('edge-mode');
    this.refresh();
    if (message) this.status('Perçage terminé.');
  }

  /** Planche sous le pointeur, avec le point et la normale touchés en coordonnées locales de la planche. */
  private hitAt(clientX: number, clientY: number): { boardId: string; local: Vec3; normal: Vec3 } | null {
    const rect = this.viewer.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.viewer.camera);
    const hit = this.raycaster.intersectObjects(this.meshes.meshes(), false)[0];
    const id = hit?.object.userData.boardId as string | undefined;
    if (!hit || !id || !hit.face) return null;
    const local = hit.object.worldToLocal(hit.point.clone());
    const n = hit.face.normal;
    return { boardId: id, local: [local.x, local.y, local.z], normal: [n.x, n.y, n.z] };
  }

  private drillClick(clientX: number, clientY: number): void {
    const hit = this.hitAt(clientX, clientY);
    if (!hit) { this.status('Cliquez sur une face de planche, à l\'endroit du centre du trou.', true); return; }
    const b = this.project.boards.find((x) => x.id === hit.boardId);
    if (!b) return;
    if (isCylinder(b)) { this.status('On ne peut pas percer un pied cylindrique.', true); return; }
    const n = hit.normal;
    const axis = ([0, 1, 2] as const).reduce((best, a) => (Math.abs(n[a]) > Math.abs(n[best]) ? a : best), 0 as 0 | 1 | 2);
    const [o1, o2] = holePlaneAxes(axis);
    const raw: BoardHole = {
      shape: this.drillShape,
      axis,
      side: n[axis] >= 0 ? 1 : -1,
      center: [round(hit.local[o1] + b.size[o1] / 2, 1), round(hit.local[o2] + b.size[o2] / 2, 1)],
      size: [this.drillSize, this.drillSize],
      depth: this.drillDepth,
    };
    const hole = normalizeHoles([raw], b.size)[0];
    if (!hole) return;
    if (!holeFits(b.size, b.profiles, hole, acceptedHoles(b.size, b.profiles, b.holes))) {
      this.status('Le trou ne tient pas ici : il dépasse de la face (ou d\'un profil d\'arête) ou touche un autre trou.', true);
      return;
    }
    b.holes = [...(b.holes ?? []), hole];
    this.selection = [b.id];
    this.commit();
    const at = `${String(hole.center[0]).replace('.', ',')} mm en ${AXIS_LABEL[o1]} et ${String(hole.center[1]).replace('.', ',')} mm en ${AXIS_LABEL[o2]}`;
    this.status(`Trou ${describeHole(hole)} percé dans « ${b.name} » (${holeFaceName(hole)}, centre à ${at} du bord). Ajustez-le dans Propriétés › Trous.`);
  }

  // ------------------------------------------------------------------ assemblages

  /** Panneau « Assembler » : tourillons ou lamellos entre les planches sélectionnées qui se touchent. */
  openAssemble(): void {
    if (this.project.boards.length < 2) {
      this.status('Assembler : il faut au moins deux planches qui se touchent.', true);
      return;
    }
    this.cancelEdgeJoin(false);
    this.stopProfile(false);
    this.stopDrill(false);
    this.stopGroove(false);
    this.assembleOpen = true;
    this.refresh();
    this.status('Assembler : sélectionnez les planches (Maj+clic ; une seule = toutes ses jonctions), puis cliquez sur Tourillons ou Lamellos.');
  }

  closeAssemble(): void {
    if (!this.assembleOpen) return;
    this.assembleOpen = false;
    this.refresh();
  }

  /** Perce les jonctions de la sélection (kind = null : retire les perçages d'assemblage). */
  assemble(kind: JointKind | null): void {
    if (this.selection.length === 0) {
      this.status('Assembler : sélectionnez d\'abord les planches à assembler.', true);
      return;
    }
    const res = planJoinery(this.project.boards, this.selection, kind, this.jointOpts);
    for (const b of this.project.boards) {
      const holes = res.holes.get(b.id);
      if (!holes) continue;
      if (holes.length) b.holes = holes;
      else delete b.holes;
    }
    const skipped = res.skipped.length
      ? ` Ignoré : ${res.skipped.slice(0, 2).join(' ; ')}${res.skipped.length > 2 ? ` (+${res.skipped.length - 2})` : ''}.`
      : '';
    if (res.holes.size === 0) {
      this.status(kind === null
        ? 'Aucun tourillon ni lamello sur les jonctions sélectionnées.'
        : `Aucune jonction à assembler : les planches sélectionnées doivent se toucher face contre face.${skipped}`, true);
      return;
    }
    this.commit();
    if (kind === null) { this.status(`Assemblage retiré de ${res.joints} jonction(s).`); return; }
    const what = kind === 'dowel'
      ? `${res.pieces} tourillon(s) Ø${this.jointOpts.dowelDiameter} × ${this.jointOpts.dowelLength}`
      : `${res.pieces} lamello(s) ${(BISCUITS[this.jointOpts.biscuit] ?? BISCUITS['20']).name}`;
    this.status(`${what} sur ${res.joints} jonction(s) : perçages visibles dans Propriétés › Trous.${skipped}`, res.skipped.length > 0);
  }

  private renderAssemblePanel(): void {
    $('btn-assemble').classList.toggle('active', this.assembleOpen);
    $('assemble-panel').hidden = !this.assembleOpen;
    if (!this.assembleOpen) return;
    const d = $('assemble-dowel-d') as HTMLInputElement;
    if (document.activeElement !== d) d.value = String(this.jointOpts.dowelDiameter).replace('.', ',');
    const l = $('assemble-dowel-l') as HTMLInputElement;
    if (document.activeElement !== l) l.value = String(this.jointOpts.dowelLength).replace('.', ',');
    const sel = $('assemble-biscuit-size') as HTMLSelectElement;
    if (sel.options.length === 0) for (const [key, b] of Object.entries(BISCUITS)) sel.append(h('option', { value: key }, b.name));
    sel.value = this.jointOpts.biscuit;
    const n = this.selection.length;
    $('assemble-hint').textContent = n === 0
      ? 'sélectionnez les planches à assembler (une seule : toutes ses jonctions) ; le nombre de perçages dépend de la longueur'
      : `${n} planche(s) sélectionnée(s) : choisissez l'assemblage ; le nombre de perçages dépend de la longueur de chaque jonction`;
    for (const id of ['assemble-dowel', 'assemble-biscuit', 'assemble-remove']) ($(id) as HTMLButtonElement).disabled = n === 0;
  }

  // ------------------------------------------------------------------ rainures

  /** Mode « Rainurer » : chaque clic sur une face y creuse une rainure (réglages du panneau). */
  startGroove(): void {
    if (this.project.boards.length === 0) {
      this.status('Rainurer : ajoutez d\'abord une planche.', true);
      return;
    }
    this.cancelEdgeJoin(false);
    this.stopProfile(false);
    this.stopDrill(false);
    this.closeAssemble();
    this.hinge = null;
    this.grooveMode = true;
    $('btn-groove').classList.add('active');
    this.viewer.canvas.classList.add('edge-mode');
    this.refresh();
    this.status('Rainurer : réglez largeur et profondeur, puis cliquez sur une face, près du bord auquel la rainure doit être parallèle (Échap pour terminer).');
  }

  stopGroove(message = true): void {
    if (!this.grooveMode) return;
    this.grooveMode = false;
    $('btn-groove').classList.remove('active');
    this.viewer.canvas.classList.remove('edge-mode');
    this.refresh();
    if (message) this.status('Rainurage terminé.');
  }

  private grooveClick(clientX: number, clientY: number): void {
    const hit = this.hitAt(clientX, clientY);
    if (!hit) { this.status('Cliquez sur une face de planche, à l\'endroit de la rainure.', true); return; }
    const b = this.project.boards.find((x) => x.id === hit.boardId);
    if (!b) return;
    if (isCylinder(b)) { this.status('On ne peut pas rainurer un pied cylindrique.', true); return; }
    const n = hit.normal;
    const axis = ([0, 1, 2] as const).reduce((best, a) => (Math.abs(n[a]) > Math.abs(n[best]) ? a : best), 0 as 0 | 1 | 2);
    const g: BoardGroove = grooveAt(b.size, axis, n[axis] >= 0 ? 1 : -1, hit.local, this.grooveWidth, this.grooveDepth);
    if (!grooveFits(b.size, g)) {
      this.status(g.depth >= b.size[axis]
        ? 'Rainure trop profonde : elle traverserait la planche (réduisez la profondeur).'
        : 'Rainure trop large pour cette face.', true);
      return;
    }
    b.grooves = [...(b.grooves ?? []), g];
    this.selection = [b.id];
    this.commit();
    const cross = 3 - g.axis - g.dir;
    this.status(`${describeGroove(g).replace(/^r/, 'R')} creusée dans « ${b.name} » (centre à ${String(g.center).replace('.', ',')} mm du bord ${AXIS_LABEL[cross]}). Ajustez-la dans Propriétés › Rainures.`);
  }

  private renderGroovePanel(): void {
    $('groove-panel').hidden = !this.grooveMode;
    if (!this.grooveMode) return;
    const w = $('groove-width') as HTMLInputElement;
    if (document.activeElement !== w) w.value = String(this.grooveWidth).replace('.', ',');
    const d = $('groove-depth') as HTMLInputElement;
    if (document.activeElement !== d) d.value = String(this.grooveDepth).replace('.', ',');
  }

  /** Échap dans un champ du panneau Percer : reprend la valeur en cours. */
  private renderDrillPanelReset(input: HTMLInputElement): void {
    input.value = input.id === 'drill-size'
      ? String(this.drillSize).replace('.', ',')
      : this.drillDepth === null ? '' : String(this.drillDepth).replace('.', ',');
  }

  private renderDrillPanel(): void {
    $('drill-panel').hidden = !this.drillMode;
    if (!this.drillMode) return;
    $('drill-round').classList.toggle('active', this.drillShape === 'round');
    $('drill-square').classList.toggle('active', this.drillShape === 'square');
    $('drill-size-label').textContent = this.drillShape === 'round' ? 'Ø' : 'Côté';
    const size = $('drill-size') as HTMLInputElement;
    if (document.activeElement !== size) size.value = String(this.drillSize).replace('.', ',');
    const depth = $('drill-depth') as HTMLInputElement;
    if (document.activeElement !== depth) depth.value = this.drillDepth === null ? '' : String(this.drillDepth).replace('.', ',');
  }

  /**
   * Charnière : place la pièce jointe à `deg` degrés de sa position de jonction, autour de l'arête
   * collée. Tous les angles choisis forment une seule annulation avec la jonction.
   */
  setHingeAngle(deg: number): void {
    const h = this.hinge;
    if (!h || !Number.isFinite(deg)) return;
    if (JSON.stringify(this.project) !== h.snapshot) { this.hinge = null; this.refresh(); return; }
    const angle = normalizeAngle(deg);
    for (const b of this.project.boards) {
      const o = h.origin.get(b.id);
      if (!o) continue;
      const pose = angle === 0 ? { position: [...o.position] as Vec3, rotation: [...o.rotation] as Vec3 } : rotateAboutLine(o, h.point, h.dir, angle);
      b.position = pose.position;
      b.rotation = pose.rotation;
    }
    h.angle = angle;
    this.lastNudge = null;
    this.history.amend(this.project);
    h.snapshot = JSON.stringify(this.project);
    this.refresh();
    this.status(`« ${h.name} » à ${String(angle).replace('.', ',')}° de sa position de jonction (Ctrl+Z annule la jonction).`);
  }

  closeHinge(): void {
    if (!this.hinge) return;
    this.hinge = null;
    this.refresh();
  }

  private renderHinge(): void {
    const h = this.hinge;
    $('hinge-panel').hidden = !h;
    if (!h) return;
    $('hinge-title').textContent = `Charnière — « ${truncateText(h.name, 30)} »`;
    const input = $('hinge-angle') as HTMLInputElement;
    if (document.activeElement !== input) input.value = String(h.angle).replace('.', ',');
  }

  /**
   * Déplacement fin aux flèches (outil Déplacer) : ←/→ et ↑/↓ suivent l'écran, Page↑/Page↓ l'axe
   * restant. Pas : 1 mm, Maj 10 mm, Alt 0,1 mm. Les appuis rapprochés forment une seule annulation.
   */
  private nudge(key: string, e: KeyboardEvent): boolean {
    if (this.gizmo.mode !== 'translate' || this.selection.length === 0) return false;
    const cam = this.viewer.camera;
    cam.updateMatrixWorld();
    const m = cam.matrixWorld.elements;
    const axes = nudgeAxes([m[0], m[1], m[2]], [m[4], m[5], m[6]]);
    const dir: Record<string, { axis: 0 | 1 | 2; sign: number }> = {
      ArrowRight: axes.horizontal,
      ArrowLeft: { axis: axes.horizontal.axis, sign: -axes.horizontal.sign },
      ArrowUp: axes.vertical,
      ArrowDown: { axis: axes.vertical.axis, sign: -axes.vertical.sign },
      PageUp: axes.depth,
      PageDown: { axis: axes.depth.axis, sign: -1 },
    };
    const d = dir[key];
    if (!d) return false;
    const step = nudgeStep(e) * d.sign;
    for (const b of this.selectedBoards()) b.position[d.axis] = round(b.position[d.axis] + step, 3);
    const now = performance.now();
    const sameGesture = this.lastNudge !== null && now - this.lastNudge.time < 1500
      && this.lastNudge.ids === this.selection.join(',');
    if (sameGesture) this.history.amend(this.project);
    else this.history.commit(this.project);
    this.refresh();
    this.lastNudge = { time: now, ids: this.selection.join(',') };
    const axisName = ['X', 'Y', 'Z'][d.axis];
    this.status(`Déplacement ${step > 0 ? '+' : '−'}${String(Math.abs(round(step, 1))).replace('.', ',')} mm en ${axisName}.`);
    return true;
  }

  selectAll(): void {
    this.selection = this.project.boards.map((b) => b.id);
    this.refresh();
  }

  /** Décale un groupe de planches pour le poser à droite du contenu existant. */
  private placeBesideContent(boards: Board[]): void {
    const existing = unionAabb(this.project.boards.map(boardAabb));
    const incoming = unionAabb(boards.map(boardAabb));
    if (!existing || !incoming) return;
    const dx = existing.max[0] + 100 - incoming.min[0];
    for (const b of boards) b.position[0] += dx;
  }

  addBoard(): void {
    const name = nextBoardName(this.project.boards.map((b) => b.name));
    const b = createBoard({ name, size: [600, 18, 300], position: [0, 9, 0] });
    this.placeBesideContent([b]);
    this.project.boards.push(b);
    this.selection = [b.id];
    this.commit();
    this.status(`« ${b.name} » ajoutée.`);
  }

  insertBoards(boards: Board[], label: string): void {
    this.placeBesideContent(boards);
    this.project.boards.push(...boards);
    this.selection = boards.map((b) => b.id);
    this.commit();
    this.frameAll();
    this.status(`${label} inséré (${boards.length} planches).`);
  }

  /**
   * Pieds sous la sélection (ou sous tout le projet si rien n'est sélectionné). Si le meuble est
   * trop près du sol pour la hauteur choisie, tout le projet est surélevé d'autant (une seule
   * entrée d'historique).
   */
  async insertLegs(): Promise<void> {
    const sel = this.selectedBoards();
    const target = sel.length > 0 ? sel : this.project.boards;
    const box = unionAabb(target.map(boardAabb));
    const ctx = box ? {
      footprint: { minX: box.min[0], maxX: box.max[0], minZ: box.min[2], maxZ: box.max[2] },
      bottomY: box.min[1],
      note: `Quatre pieds seront posés sous ${sel.length > 0 ? 'la sélection' : 'le meuble'}`
        + ' ; s\'il repose au sol, tout le projet sera surélevé de la hauteur des pieds.',
    } : undefined;
    const legs = await openTemplateDialog('pieds', ctx);
    if (!legs || legs.length === 0) return;
    if (!box) {
      this.insertBoards(legs, 'Pieds');
      return;
    }
    const lift = Math.max(0, legs[0].size[1] - box.min[1]);
    if (lift > 0) for (const b of this.project.boards) b.position[1] += lift;
    this.project.boards.push(...legs);
    this.selection = legs.map((b) => b.id);
    this.commit();
    this.frameAll();
    this.status(lift > 0 ? `4 pieds ajoutés ; meuble surélevé de ${Math.round(lift * 10) / 10} mm.` : '4 pieds ajoutés.');
  }

  /**
   * Porte(s) ou abattant ajustés sur le caisson sélectionné : embases percées dans le caisson,
   * porte(s) et vérins liés au caisson (ils se déplacent avec lui). Une seule entrée d'historique.
   */
  async insertDoor(): Promise<void> {
    const carcass = this.selectedBoards().filter((b) => !b.door && !b.hardware && !isCylinder(b));
    if (carcass.length === 0) {
      this.status('Porte : sélectionnez d\'abord le caisson (un clic sur l\'une de ses planches).', true);
      return;
    }
    const box = unionAabb(carcass.map(boardAabb))!;
    const ctx: TemplateContext = {
      footprint: { minX: box.min[0], maxX: box.max[0], minZ: box.min[2], maxZ: box.max[2] },
      bottomY: box.min[1],
      carcass,
      note: `Ajustée sur la sélection (${carcass.length} planche${carcass.length > 1 ? 's' : ''}, façade vers l'avant). En applique, la porte recouvre le caisson ; encastrée, elle se loge dans l'ouverture.`,
    };
    const boards = await openTemplateDialog('porte', ctx);
    if (!boards || boards.length === 0) return;
    for (const [id, holes] of ctx.patches ?? []) {
      const b = this.project.boards.find((x) => x.id === id);
      if (b) b.holes = holes;
    }
    this.project.boards.push(...boards);
    linkBoards(this.project.boards, [...carcass.map((b) => b.id), ...boards.map((b) => b.id)], carcass.find((b) => b.groupId)?.groupId ?? newId('g'));
    const doors = boards.filter((b) => b.door);
    this.selection = doors.map((b) => b.id);
    this.commit();
    const hinges = doors.reduce((n, d) => n + (d.holes ?? []).filter((h) => h.joint === 'hinge').length, 0);
    const pistons = boards.filter((b) => b.hardware === 'piston').length;
    const handles = doors.filter((d) => boards.some((b) => b.fixedTo === d.id)).length;
    this.status(`${doors.length > 1 ? `${doors.length} portes ajoutées` : `« ${doors[0].name} » ajouté${doors[0].door?.kind === 'flap' ? '' : 'e'}`} : ${hinges} charnière(s)${pistons ? `, ${pistons} vérin(s)` : ''}${handles ? `, ${handles} poignée(s)` : ''}. Ouverture et poignée : Propriétés › Ouverture (aussi en sélectionnant le caisson).`);
  }

  /** Pose ou retire la poignée d'une porte (pièces liées au groupe de la porte, trous de vis). */
  setDoorHandle(id: string, on: boolean): void {
    const door = this.project.boards.find((x) => x.id === id);
    if (!door?.door) return;
    const has = this.project.boards.some((b) => b.fixedTo === id);
    if (on === has) return;
    if (!on) {
      this.project.boards = this.project.boards.filter((b) => b.fixedTo !== id);
      door.holes = (door.holes ?? []).filter((h) => h.joint !== 'handle');
      this.selection = this.selection.filter((s) => this.project.boards.some((b) => b.id === s));
      cleanupGroups(this.project.boards);
      this.commit();
      this.status(`Poignée de « ${door.name} » retirée.`);
      return;
    }
    const hd = handleFor(door);
    if (!hd) {
      this.status(`Poignée : pas de place sur « ${door.name} » (porte trop petite, ou trous de vis gênés par une charnière, un profil ou un autre trou).`, true);
      return;
    }
    door.holes = [...(door.holes ?? []), ...hd.holes];
    this.project.boards.push(...hd.parts);
    linkBoards(this.project.boards, [door.id, ...hd.parts.map((b) => b.id)], door.groupId ?? newId('g'));
    this.commit();
    this.status(`Poignée posée sur « ${door.name} » (entraxe ${Math.max(...hd.parts[0].size) - 2 * HANDLE_SECTION} mm, 2 trous Ø5).`);
  }

  /** Ouvre (ou ferme) une porte : angle en degrés, 0 = fermée. Une entrée d'historique. */
  setDoorOpening(id: string, angle: number): void {
    const b = this.project.boards.find((x) => x.id === id);
    if (!b?.door) return;
    if (!setDoorAngle(this.project.boards, id, angle)) return;
    this.commit();
    this.status(b.door.angle === 0 ? `« ${b.name} » fermée.` : `« ${b.name} » ouverte à ${String(b.door.angle).replace('.', ',')}°.`);
  }

  async insertTemplate(kind: TemplateKind): Promise<void> {
    if (kind === 'pieds') return this.insertLegs();
    if (kind === 'porte') return this.insertDoor();
    const boards = await openTemplateDialog(kind);
    if (!boards) return;
    const label = kind === 'caisson' ? 'Caisson' : kind === 'etagere' ? 'Étagère' : 'Tiroir';
    // Caisson et tiroir : toutes les planches sont liées (elles se déplacent ensemble).
    const linked = kind === 'caisson' || kind === 'tiroir';
    if (linked) linkBoards(boards, boards.map((b) => b.id), newId('g'));
    this.insertBoards(boards, label);
    if (linked && boards.length > 1) {
      this.status(`${label} inséré (${boards.length} planches liées ; Alt+clic pour en sélectionner une seule).`);
    }
  }

  duplicateSelection(): void {
    const src = this.selectedBoards();
    if (src.length === 0) return;
    const box = unionAabb(src.map(boardAabb))!;
    const dx = box.max[0] - box.min[0] + 50;
    const copies = src.map((b) => {
      const c = cloneBoard(b);
      c.id = newId();
      c.name = `${b.name} (copie)`;
      c.position[0] += dx;
      return c;
    });
    // Les copies d'un groupe forment un nouveau groupe, indépendant de l'original.
    regroupCopies(copies, () => newId('g'));
    // Vérins copiés avec leur abattant : reliés à la copie de l'abattant.
    const copyOf = new Map(src.map((b, i) => [b.id, copies[i].id]));
    for (const c of copies) if (c.piston && copyOf.has(c.piston.door)) c.piston = { ...c.piston, door: copyOf.get(c.piston.door)! };
    for (const c of copies) if (c.fixedTo) c.fixedTo = copyOf.get(c.fixedTo);
    this.project.boards.push(...copies);
    this.selection = copies.map((c) => c.id);
    this.commit();
    this.status(`${copies.length} planche(s) dupliquée(s).`);
  }

  deleteSelection(): void {
    if (this.selection.length === 0) return;
    const n = this.selection.length;
    const del = new Set(this.selection);
    // Une poignée part avec sa porte.
    this.project.boards = this.project.boards.filter((b) => !del.has(b.id) && !(b.fixedTo && del.has(b.fixedTo)));
    cleanupGroups(this.project.boards);
    this.selection = [];
    this.commit();
    this.status(`${n} planche(s) supprimée(s).`);
  }

  updateBoard(id: string, patch: BoardPatch): void {
    this.updateBoards([id], patch);
  }

  /** Applique la même modification à plusieurs planches : une seule entrée d'historique. */
  updateBoards(ids: readonly string[], patch: BoardPatch): number {
    const set = new Set(ids);
    let n = 0;
    for (const b of this.project.boards) {
      if (!set.has(b.id)) continue;
      n++;
      if (patch.name !== undefined) b.name = patch.name;
      if (patch.size) {
        const next = [...patch.size] as Vec3;
        // Le fil garde son axe même si une autre dimension devient la plus grande.
        if (patch.grain === undefined && !isCylinder(b)) b.grain = keepGrainAxis(b.size, next, b.grain);
        b.size = next;
      }
      if (patch.position) b.position = [...patch.position] as Vec3;
      if (patch.rotation) b.rotation = [...patch.rotation] as Vec3;
      if (patch.materialId !== undefined) b.materialId = patch.materialId;
      if (patch.edgeMaterialId !== undefined) b.edgeMaterialId = patch.edgeMaterialId;
      if (patch.grain !== undefined) b.grain = patch.grain === 90 ? 90 : 0;
      if (patch.texScaleMm !== undefined) b.texScaleMm = patch.texScaleMm;
      if (patch.texOffset) b.texOffset = [patch.texOffset[0], patch.texOffset[1]];
      if (patch.shape !== undefined) {
        if (patch.shape === 'cylinder') {
          b.shape = 'cylinder';
          b.taper = normalizeTaper(b.taper);
          delete b.profiles;
          delete b.holes;
          delete b.grooves;
        } else {
          delete b.shape;
          delete b.taper;
        }
      }
      if (patch.taper !== undefined && isCylinder(b)) b.taper = normalizeTaper(patch.taper);
      if (patch.grooves !== undefined) {
        const list = normalizeGrooves(patch.grooves);
        if (list.length) b.grooves = list;
        else delete b.grooves;
      }
      if (patch.holes !== undefined) {
        const list = normalizeHoles(patch.holes, b.size);
        if (list.length) b.holes = list;
        else delete b.holes;
      }
      if (patch.profiles !== undefined) {
        const list = normalizeProfiles(patch.profiles);
        if (list.length) b.profiles = list;
        else delete b.profiles;
      }
    }
    if (n > 0) this.commit();
    return n;
  }

  undo(): void {
    const s = this.history.undo();
    if (!s) return;
    this.project = s;
    this.refresh();
    this.status('Annulé.');
    void this.restoreRemovedMaterials();
  }

  redo(): void {
    const s = this.history.redo();
    if (!s) return;
    this.project = s;
    this.refresh();
    this.status('Rétabli.');
    void this.restoreRemovedMaterials();
  }

  /**
   * Après annuler/rétablir : les matériaux supprimés pendant la session et de nouveau référencés
   * par les planches sont remis dans la bibliothèque (leurs fichiers sont conservés jusqu'au
   * prochain démarrage).
   */
  private async restoreRemovedMaterials(): Promise<void> {
    const ids = referencedMaterialIds(this.project.boards).filter((id) => this.library.isRemoved(id));
    if (ids.length === 0) return;
    try {
      const back = await this.library.restore(ids);
      if (back.length) this.status(`Matériau${back.length > 1 ? 'x' : ''} ${back.map((m) => `« ${m.name} »`).join(', ')} restauré${back.length > 1 ? 's' : ''} dans la bibliothèque.`);
    } catch (e) {
      this.status(`Restauration du matériau impossible : ${errorText(e)}`, true);
    }
  }

  // ------------------------------------------------------------------ matériaux

  /** Applique un matériau (faces ou chants) à la planche active, à la sélection ou à tout. */
  applyMaterial(materialId: string | null, slot: ApplySlot, target: ApplyTarget): void {
    const ids = target === 'all'
      ? this.project.boards.map((b) => b.id)
      : target === 'primary'
        ? this.selection.slice(-1)
        : [...this.selection];
    if (ids.length === 0) {
      this.status(target === 'all' ? 'Aucune planche dans le meuble.' : 'Sélectionnez d\'abord une ou plusieurs planches.', true);
      return;
    }
    const patch: BoardPatch = slot === 'main' ? { materialId } : { edgeMaterialId: materialId };
    const n = this.updateBoards(ids, patch);
    const name = this.library.get(materialId)?.name ?? 'par défaut';
    this.status(`Matériau « ${name} » appliqué aux ${slot === 'main' ? 'faces' : 'chants'} de ${n} planche(s).`);
  }

  private importing = false;

  async importMaterials(folder: boolean): Promise<void> {
    if (this.importing) return;
    this.importing = true;
    try {
      const files = folder
        ? await this.platform.pickDirectory({ title: 'Dossier du matériau', extensions: IMPORT_EXTENSIONS, maxBytes: MAX_IMPORT_FILE_BYTES })
        : await this.platform.pickFiles({
          title: 'Importer un matériau',
          multiple: true,
          maxBytes: MAX_IMPORT_FILE_BYTES,
          filters: [{ name: 'Matériaux (ZIP ambientCG, images)', extensions: IMPORT_EXTENSIONS }],
        });
      if (files.length === 0) {
        if (folder) this.status('Aucun fichier ZIP, JPG ou PNG lisible dans ce dossier.', true);
        return;
      }
      this.libraryPanel.setBusy(`Import de ${files.length} fichier(s)…`);
      const mats = await this.library.importPicked(files);
      if (mats.length) this.libraryPanel.setActive(mats[mats.length - 1].id);
      this.status(mats.length === 1 ? `Matériau « ${mats[0].name} » importé.` : `${mats.length} matériaux importés.`);
    } catch (e) {
      this.status(`Import impossible : ${errorText(e)}`, true);
    } finally {
      this.libraryPanel.setBusy(null);
      this.importing = false;
    }
  }

  async updateMaterial(id: string, patch: LibraryPatch): Promise<void> {
    try {
      await this.library.update(id, patch);
    } catch (e) {
      this.status(`Enregistrement de la bibliothèque impossible : ${errorText(e)}`, true);
    }
  }

  async removeMaterial(id: string): Promise<void> {
    const m = this.library.get(id);
    if (!m) return;
    const users = this.project.boards.filter((b) => b.materialId === id || b.edgeMaterialId === id);
    const ok = await confirmDialog({
      title: 'Supprimer le matériau',
      message: h('div', {},
        h('p', {}, `Supprimer « ${m.name} » de la bibliothèque ? Ses fichiers de texture seront effacés au prochain démarrage.`),
        users.length ? h('p', {}, `${users.length} planche(s) l'utilisent : elles reprendront le bois clair par défaut.`) : null),
      okLabel: 'Supprimer',
      danger: true,
    });
    if (!ok) return;
    // Bibliothèque d'abord : en cas d'échec, ni les planches ni l'historique ne changent.
    try {
      await this.library.remove(id);
    } catch (e) {
      this.status(`Suppression impossible : ${errorText(e)}`, true);
      return;
    }
    this.meshes.invalidateMaterial(id);
    // Planches relues après l'attente (le projet a pu changer pendant le dialogue).
    let n = 0;
    for (const b of this.project.boards) {
      if (b.materialId === id) { b.materialId = null; n++; }
      if (b.edgeMaterialId === id) { b.edgeMaterialId = null; n++; }
    }
    if (n) this.commit();
    else this.refresh();
    this.status(n
      ? `Matériau « ${m.name} » supprimé (Ctrl+Z le restaure avec ses planches).`
      : `Matériau « ${m.name} » supprimé.`);
  }

  // ------------------------------------------------------------------ fichier projet

  private setProjectName(raw: string): void {
    const name = truncateText(raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim(), 200).trim() || 'Sans titre';
    if (name === this.project.name) { this.updateTitle(); ($('project-name') as HTMLInputElement).value = name; return; }
    this.project.name = name;
    this.commit();
    this.status(`Projet renommé « ${name} ».`);
  }

  /**
   * Demande quoi faire des modifications non enregistrées : Enregistrer (puis continuer si
   * l'enregistrement a réussi), Continuer sans enregistrer, ou Annuler.
   */
  private async confirmDiscard(action: string, discardLabel = 'Continuer sans enregistrer'): Promise<boolean> {
    if (!this.dirty) return true;
    const choice = await choiceDialog<'save' | 'discard' | 'cancel'>({
      title: 'Modifications non enregistrées',
      message: h('div', {},
        h('p', {}, `Le projet « ${this.project.name} » contient des modifications non enregistrées.`),
        h('p', {}, `${action} les fera perdre. Voulez-vous les enregistrer ?`)),
      choices: [
        { label: 'Annuler', value: 'cancel', id: 'discard-cancel' },
        { label: discardLabel, value: 'discard', kind: 'danger', id: 'discard-ok' },
        { label: 'Enregistrer', value: 'save', kind: 'primary', id: 'discard-save' },
      ],
      cancelValue: 'cancel',
    });
    if (choice === 'cancel') return false;
    if (choice === 'discard') return true;
    if (this.busy) {
      // Enregistrement (ou ouverture) déjà en cours : on attend sa fin au lieu d'échouer en silence.
      this.status('Opération sur le fichier en cours : attente de la fin…');
      await this.waitNotBusy();
      if (!this.dirty) return true;
    }
    const saved = await this.saveProject(false);
    if (!saved) this.status('Projet non enregistré : action annulée.', true);
    return saved && !this.dirty;
  }

  /** Attend la fin de l'opération de fichier en cours (enregistrement, ouverture). */
  private async waitNotBusy(): Promise<void> {
    while (this.busy) await new Promise((r) => setTimeout(r, 100));
  }

  /** Fermeture de la fenêtre demandée alors que le projet est modifié. */
  async requestClose(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    try {
      if (document.querySelector('dialog[open]')) {
        // Un autre dialogue est ouvert (export, téléchargement…) : on ne l'empile pas.
        this.status('Fermez d\'abord le dialogue ouvert, puis fermez la fenêtre.', true);
        return;
      }
      const downloads = this.library.downloads.size;
      const ok = await this.confirmDiscard(
        downloads ? `Quitter (et interrompre ${downloads} téléchargement(s))` : 'Quitter',
        'Quitter sans enregistrer',
      );
      if (ok) await this.platform.confirmClose();
    } catch (e) {
      this.status(`Fermeture impossible : ${errorText(e)}`, true);
    } finally {
      this.closing = false;
    }
  }

  /**
   * Raccourcis du navigateur bloqués (F5, Ctrl+R…) : dans l'application de bureau, sauf si l'URL
   * contient `?reload` (développement, tests automatisés qui rechargent la page au clavier).
   */
  private readonly blockBrowserKeys = this.platform.kind === 'tauri' && !new URLSearchParams(location.search).has('reload');

  private bindWindow(): void {
    this.platform.onCloseRequested(() => void this.requestClose());
    // Navigateur : confirmation du navigateur avant de quitter/recharger une page modifiée, sauf en
    // mode automatisé (navigator.webdriver : tests e2e qui rechargent la page).
    if (this.platform.kind === 'browser' && !navigator.webdriver) {
      window.addEventListener('beforeunload', (e) => {
        if (!this.dirty) return;
        e.preventDefault();
        e.returnValue = ''; // anciens navigateurs
      });
    }
    // Perte du contexte WebGL (mémoire graphique saturée, pilote réinitialisé) : message clair.
    this.viewer.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault(); // autorise la restauration par le navigateur
      const msg = 'Affichage 3D interrompu : le contexte WebGL a été perdu (mémoire graphique saturée ou pilote réinitialisé). '
        + 'Enregistrez votre projet ; si l\'affichage ne revient pas, redémarrez l\'application.';
      this.status(msg, true);
      void infoDialog('Affichage 3D interrompu', msg);
    });
    this.viewer.canvas.addEventListener('webglcontextrestored', () => {
      this.status('Affichage 3D rétabli.');
      this.refresh();
    });
  }

  /** Indicateur des téléchargements en cours dans la barre d'état. */
  private renderDownloads(): void {
    const el = $('downloads-indicator');
    const list = [...this.library.downloads.values()];
    el.hidden = list.length === 0;
    if (!list.length) { el.textContent = ''; return; }
    const one = (d: (typeof list)[number]) => (d.phase === 'import'
      ? `${d.name} : import…`
      : d.total ? `${d.name} : ${Math.floor((d.received / d.total) * 100)} %` : `${d.name} : ${formatBytes(d.received)}`);
    el.textContent = `⬇ ${list.length === 1 ? one(list[0]) : `${list.length} téléchargements (${list.map(one).join(' · ')})`}`;
    el.title = list.map(one).join('\n');
  }

  /** Remplace le projet courant (nouveau / ouvert) : sélection vidée, historique réinitialisé. */
  private loadProject(project: Project, file: { path: string | null; name: string | null }, view?: ProjectView): void {
    this.gizmo.attach([]);
    this.project = project;
    this.selection = [];
    this.history.reset(this.project);
    this.savedFingerprint = this.fingerprint();
    this.filePath = file.path;
    this.filePathWritable = false;
    this.fileName = file.name;
    this.refresh();
    this.setView(view?.view ?? 'orbit');
    if (view?.camera && (view.view ?? 'orbit') === 'orbit') this.viewer.restoreOrbit(view.camera.position, view.camera.target);
  }

  async newProject(): Promise<void> {
    if (this.busy || !(await this.confirmDiscard('Créer un nouveau projet'))) return;
    this.loadProject(createProject(), { path: null, name: null });
    this.status('Nouveau projet.');
  }

  async openProject(): Promise<void> {
    if (this.busy || !(await this.confirmDiscard('Ouvrir un autre projet'))) return;
    this.busy = true;
    try {
      // allowWrite : « Enregistrer » pourra réécrire ce fichier (Tauri).
      const [file] = await this.platform.pickFiles({ title: 'Ouvrir un projet', filters: PROJECT_FILTERS, allowWrite: true, maxBytes: MAX_PROJECT_FILE_BYTES });
      if (!file) return;
      if (file.unread) throw new ProjectFileError(`« ${file.name} » n'est pas un projet Meuble3D (.${PROJECT_EXTENSION}).`);
      this.status(`Ouverture de « ${file.name} »…`);
      const unpacked = await unpackProjectZip(file.data, { fallbackName: nameFromFileName(file.name) });
      rejectOversizedImages(unpacked); // images aux dimensions démesurées : matériau ignoré
      const { project: parsed, files } = unpacked;
      await this.library.load();
      const plan = planMaterialMerge(parsed.materials, this.library.materials);
      await this.library.addFromProject(plan.imports.map((i) => ({ material: i.material, files: files.get(i.sourceId) ?? new Map() })));
      const project: Project = { version: 1, name: parsed.name, boards: remapBoards(parsed.boards, plan.remap), materials: [] };
      this.loadProject(project, { path: file.path ?? null, name: file.name }, parsed.view);
      if (!parsed.view?.camera) this.frameAll();
      const imported = plan.imports.length;
      this.status(`Projet « ${project.name} » ouvert (${project.boards.length} planche(s)${imported ? `, ${imported} matériau(x) ajouté(s) à la bibliothèque` : ''}).`);
      if (parsed.warnings.length) {
        await infoDialog('Projet ouvert avec des avertissements', `« ${file.name} » a été ouvert, mais certains éléments ont été corrigés :`, parsed.warnings);
      }
    } catch (e) {
      const msg = e instanceof ProjectFileError ? e.message : `Ouverture impossible : ${errorText(e)}`;
      this.status(msg, true);
      await infoDialog('Ouverture impossible', msg);
    } finally {
      this.busy = false;
    }
  }

  /** Vue courante à enregistrer dans le projet. */
  private viewState(): ProjectView {
    const v: ProjectView = { view: this.viewer.view };
    if (v.view === 'orbit') v.camera = this.viewer.orbitState();
    return v;
  }

  /**
   * Enregistre le projet. Tauri : « Enregistrer » réécrit le dernier fichier choisi par pick_save
   * (autorisé pour la session) ; sinon dialogue. Navigateur : téléchargement à chaque fois.
   */
  async saveProject(as = false): Promise<boolean> {
    if (this.busy) return false;
    this.busy = true;
    try {
      const fingerprint = this.fingerprint();
      const { json, missing } = buildProjectJson(this.project, this.library.materials, this.viewState());
      const { bytes, warnings } = await packProjectZip(json, (id, f) => this.library.readFile(id, f));
      const defaultName = this.fileName ?? projectFileName(this.project.name);
      let where: string | null = null;
      if (this.platform.kind === 'tauri' && !as && this.filePath) {
        try {
          await this.platform.writeFile(this.filePath, bytes);
          where = this.filePath;
        } catch (e) {
          // Fichier ouvert (lecture seule autorisée) ou droits perdus : on redemande un emplacement.
          if (this.filePathWritable) throw e;
        }
      }
      if (!where) {
        where = await this.platform.saveFile(as || !this.fileName ? projectFileName(this.project.name) : defaultName, bytes, PROJECT_FILTERS);
        if (!where) return false;
        if (this.platform.kind === 'tauri') this.filePath = where;
      }
      this.filePathWritable = this.platform.kind === 'tauri';
      this.fileName = baseName(where);
      this.savedFingerprint = fingerprint;
      this.refresh();
      const omitted = missing.length + warnings.length;
      const done = this.platform.kind === 'tauri' ? `Projet enregistré : ${where}` : `Projet téléchargé : ${this.fileName}`;
      this.status(omitted ? `${done} — ${omitted} élément(s) omis (voir le détail).` : done, omitted > 0);
      const all = [
        ...missing.map((id) => `Matériau « ${id} » absent de la bibliothèque : les planches concernées s'ouvriront en bois par défaut.`),
        ...warnings,
      ];
      if (all.length) await infoDialog('Projet enregistré avec des avertissements', 'Le projet a été enregistré, mais :', all);
      return true;
    } catch (e) {
      this.status(`Enregistrement impossible : ${errorText(e)}`, true);
      return false;
    } finally {
      this.busy = false;
    }
  }

  // ------------------------------------------------------------------ exports

  private exportName(suffix: string, ext: string): string {
    return projectFileName(suffix ? `${this.project.name} - ${suffix}` : this.project.name, ext);
  }

  /** Aperçu de la liste de découpe puis export CSV. */
  async exportCutList(): Promise<void> {
    const list = buildCutList(this.project.boards, (id) => this.library.get(id)?.name);
    if (!(await cutListDialog(list, this.project.name, hardwareList(this.project.boards)))) return;
    try {
      const data = new TextEncoder().encode(cutListToCsv(list));
      const where = await this.platform.saveFile(this.exportName('découpe', 'csv'), data, [{ name: 'Liste de découpe CSV', extensions: ['csv'] }]);
      if (where) this.status(`Liste de découpe exportée : ${where}`);
    } catch (e) {
      this.status(`Export CSV impossible : ${errorText(e)}`, true);
    }
  }

  /** Rendu PNG sans gizmo, grille ni sélection. */
  async renderPng(opts: { width: number; height: number; transparent: boolean; ground: boolean }): Promise<Uint8Array> {
    await this.resolver.idle();
    const sel = new Set(this.selection);
    this.meshes.sync(this.project.boards, new Set());
    let blob: Promise<Blob>;
    try {
      blob = this.viewer.snapshot({ ...opts, hide: [this.gizmo.controls.getHelper(), ...this.edgeHighlight.objects()] });
    } finally {
      this.meshes.sync(this.project.boards, sel);
    }
    return new Uint8Array(await (await blob).arrayBuffer());
  }

  async exportPng(): Promise<void> {
    const opts = await pngDialog(this.viewer.viewPixelSize(), this.viewer.maxRenderSize());
    if (!opts) return;
    try {
      // Repli automatique : si le rendu échoue (mémoire graphique, taille refusée par le navigateur),
      // nouvel essai à la moitié de la taille, jusqu'à 1024 px de côté.
      let size = { width: opts.width, height: opts.height };
      let data: Uint8Array | null = null;
      let firstError: unknown = null;
      for (;;) {
        this.status(`Rendu ${size.width} × ${size.height} px…`);
        try {
          data = await this.renderPng({ ...opts, ...size });
          break;
        } catch (e) {
          firstError ??= e;
          if (Math.max(size.width, size.height) <= 1024) throw firstError;
          size = { width: Math.max(1, Math.round(size.width / 2)), height: Math.max(1, Math.round(size.height / 2)) };
        }
      }
      const reduced = size.width !== opts.width;
      const where = await this.platform.saveFile(this.exportName('', 'png'), data, [{ name: 'Image PNG', extensions: ['png'] }]);
      if (where) {
        this.status(reduced
          ? `Image exportée en taille réduite (${size.width} × ${size.height} px au lieu de ${opts.width} × ${opts.height} : rendu impossible à pleine taille, ${errorText(firstError)}) : ${where}`
          : `Image exportée (${size.width} × ${size.height} px) : ${where}`, reduced);
      }
    } catch (e) {
      this.status(`Export PNG impossible : ${errorText(e)}`, true);
    }
  }

  async exportGlb(): Promise<void> {
    if (this.project.boards.length === 0) { this.status('Aucune planche à exporter.', true); return; }
    try {
      this.status('Export GLB…');
      await this.resolver.idle();
      const data = await exportGlb(this.meshes.meshes(), this.project.name);
      const where = await this.platform.saveFile(this.exportName('', 'glb'), data, [{ name: 'glTF binaire', extensions: ['glb'] }]);
      if (where) this.status(`Modèle 3D exporté (${(data.length / 1024 / 1024).toFixed(1)} Mo, unités : mètres) : ${where}`);
    } catch (e) {
      this.status(`Export GLB impossible : ${errorText(e)}`, true);
    }
  }

  // ------------------------------------------------------------------ vues

  setMode(mode: GizmoMode): void {
    this.gizmo.setMode(mode);
    $('btn-mode-translate').classList.toggle('active', mode === 'translate');
    $('btn-mode-rotate').classList.toggle('active', mode === 'rotate');
  }

  setView(view: ViewName): void {
    this.viewer.setView(view, this.contentBox());
    document.querySelectorAll<HTMLButtonElement>('.view-buttons [data-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === view);
    });
    $('view-help').textContent = VIEW_HELP[view];
  }

  frameAll(): void {
    this.viewer.frame(this.contentBox());
  }

  private contentBox(): THREE.Box3 | null {
    const u = unionAabb(this.project.boards.map(boardAabb));
    return u ? new THREE.Box3(new THREE.Vector3(...u.min), new THREE.Vector3(...u.max)) : null;
  }

  private applySnapSettings(): void {
    const grid = $('snap-grid') as HTMLInputElement;
    const step = $('snap-step') as HTMLInputElement;
    const edges = $('snap-edges') as HTMLInputElement;
    const s = parseNumber(step.value);
    this.snap.grid = grid.checked;
    this.snap.gridStep = Number.isFinite(s) && s > 0 ? s : this.snap.gridStep;
    step.value = String(this.snap.gridStep);
    step.disabled = !grid.checked;
    this.snap.edges = edges.checked;
    this.gizmo.setRotationSnap(this.snap.grid ? 15 : null);
  }

  // ------------------------------------------------------------------ liaisons

  private bindToolbar(): void {
    const on = (id: string, fn: () => void) => $(id).addEventListener('click', fn);
    on('btn-add', () => this.addBoard());
    on('btn-duplicate', () => this.duplicateSelection());
    on('btn-delete', () => this.deleteSelection());
    on('btn-link', () => this.linkSelection());
    on('btn-unlink', () => this.unlinkSelection());
    on('btn-join', () => (this.edgeMode ? this.cancelEdgeJoin() : this.startEdgeJoin()));
    const angleOf = () => this.hinge?.angle ?? 0;
    on('hinge-m90', () => this.setHingeAngle(angleOf() - 90));
    on('hinge-p90', () => this.setHingeAngle(angleOf() + 90));
    on('hinge-180', () => this.setHingeAngle(angleOf() + 180));
    on('hinge-zero', () => this.setHingeAngle(0));
    on('hinge-done', () => this.closeHinge());
    on('btn-profile', () => (this.profileMode ? this.stopProfile() : this.startProfile()));
    on('profile-round', () => { this.profileType = 'round'; this.renderProfilePanel(); });
    on('profile-chamfer', () => { this.profileType = 'chamfer'; this.renderProfilePanel(); });
    on('profile-rabbet', () => { this.profileType = 'rabbet'; this.renderProfilePanel(); });
    on('profile-remove', () => { this.profileType = null; this.renderProfilePanel(); });
    on('profile-done', () => this.stopProfile());
    on('btn-drill', () => (this.drillMode ? this.stopDrill() : this.startDrill()));
    on('drill-round', () => { this.drillShape = 'round'; this.renderDrillPanel(); });
    on('drill-square', () => { this.drillShape = 'square'; this.renderDrillPanel(); });
    on('drill-done', () => this.stopDrill());
    on('btn-groove', () => (this.grooveMode ? this.stopGroove() : this.startGroove()));
    on('groove-done', () => this.stopGroove());
    on('btn-assemble', () => (this.assembleOpen ? this.closeAssemble() : this.openAssemble()));
    on('assemble-done', () => this.closeAssemble());
    on('assemble-dowel', () => this.assemble('dowel'));
    on('assemble-biscuit', () => this.assemble('biscuit'));
    on('assemble-remove', () => this.assemble(null));
    ($('assemble-biscuit-size') as HTMLSelectElement).addEventListener('change', (e) => {
      this.jointOpts.biscuit = (e.target as HTMLSelectElement).value;
    });
    $('assemble-biscuit-size').addEventListener('keydown', (e) => e.stopPropagation());
    for (const [id, field, label, min, max] of [
      ['assemble-dowel-d', 'dowelDiameter', 'Diamètre', 4, 20],
      ['assemble-dowel-l', 'dowelLength', 'Longueur', 15, 120],
    ] as const) {
      const input = $(id) as HTMLInputElement;
      input.addEventListener('change', () => {
        const v = parseNumber(input.value);
        if (Number.isFinite(v) && v >= min && v <= max) this.jointOpts[field] = round(v, 1);
        else this.status(`${label} des tourillons invalide : de ${min} à ${max} mm.`, true);
        this.renderAssemblePanel();
      });
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Escape') input.value = String(this.jointOpts[field]).replace('.', ','); input.blur(); }
      });
    }
    for (const [id, label] of [['groove-width', 'Largeur'], ['groove-depth', 'Profondeur']] as const) {
      const input = $(id) as HTMLInputElement;
      const current = () => (id === 'groove-width' ? this.grooveWidth : this.grooveDepth);
      input.addEventListener('change', () => {
        const v = parseNumber(input.value);
        if (Number.isFinite(v) && v > 0) {
          if (id === 'groove-width') this.grooveWidth = round(v, 2);
          else this.grooveDepth = round(v, 2);
        } else this.status(`${label} invalide : saisissez un nombre positif en mm.`, true);
        this.renderGroovePanel();
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Escape') input.value = String(current()).replace('.', ','); input.blur(); }
      });
    }
    const drillSize = $('drill-size') as HTMLInputElement;
    const drillDepth = $('drill-depth') as HTMLInputElement;
    drillSize.addEventListener('change', () => {
      const v = parseNumber(drillSize.value);
      if (Number.isFinite(v) && v > 0) this.drillSize = round(v, 2);
      else this.status('Taille invalide : saisissez un nombre positif en mm.', true);
      this.renderDrillPanel();
    });
    drillDepth.addEventListener('change', () => {
      const t = drillDepth.value.trim();
      const v = parseNumber(t);
      if (t === '' || v === 0) this.drillDepth = null;
      else if (Number.isFinite(v) && v > 0) this.drillDepth = round(v, 2);
      else this.status('Profondeur invalide : un nombre positif en mm, ou vide pour un trou traversant.', true);
      this.renderDrillPanel();
    });
    for (const input of [drillSize, drillDepth]) {
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Escape') this.renderDrillPanelReset(input); input.blur(); } });
    }
    const sizeInput = $('profile-size') as HTMLInputElement;
    sizeInput.addEventListener('change', () => {
      const v = parseNumber(sizeInput.value);
      if (Number.isFinite(v) && v > 0) this.profileSize = round(v, 2);
      else this.status('Taille invalide : saisissez un nombre positif en mm.', true);
      this.renderProfilePanel();
    });
    sizeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Escape') sizeInput.value = String(this.profileSize).replace('.', ','); sizeInput.blur(); }
    });
    const widthInput = $('profile-width') as HTMLInputElement;
    widthInput.addEventListener('change', () => {
      const v = parseNumber(widthInput.value);
      if (Number.isFinite(v) && v > 0) this.profileWidth = round(v, 2);
      else this.status('Largeur invalide : saisissez un nombre positif en mm.', true);
      this.renderProfilePanel();
    });
    widthInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Escape') widthInput.value = String(this.profileWidth).replace('.', ','); widthInput.blur(); }
    });
    const hingeInput = $('hinge-angle') as HTMLInputElement;
    const applyHingeInput = () => {
      const v = parseNumber(hingeInput.value);
      if (Number.isFinite(v)) this.setHingeAngle(v);
      else { this.status('Angle invalide.', true); this.renderHinge(); }
    };
    hingeInput.addEventListener('change', applyHingeInput);
    hingeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { hingeInput.blur(); }
      else if (e.key === 'Escape') { hingeInput.value = String(angleOf()).replace('.', ','); hingeInput.blur(); }
    });
    on('btn-undo', () => this.undo());
    on('btn-redo', () => this.redo());
    on('btn-tpl-caisson', () => void this.insertTemplate('caisson'));
    on('btn-tpl-etagere', () => void this.insertTemplate('etagere'));
    on('btn-tpl-tiroir', () => void this.insertTemplate('tiroir'));
    on('btn-tpl-porte', () => void this.insertDoor());
    on('btn-tpl-pieds', () => void this.insertLegs());
    on('btn-mode-translate', () => this.setMode('translate'));
    on('btn-mode-rotate', () => this.setMode('rotate'));
    on('btn-frame', () => this.frameAll());
    on('btn-help', () => shortcutsDialog());
    this.fileMenu = new DropdownMenu($('btn-file-menu') as HTMLButtonElement, $('file-menu'));
    on('menu-new', () => void this.newProject());
    on('menu-open', () => void this.openProject());
    on('menu-save', () => void this.saveProject(false));
    on('menu-saveas', () => void this.saveProject(true));
    on('menu-csv', () => void this.exportCutList());
    on('menu-png', () => void this.exportPng());
    on('menu-glb', () => void this.exportGlb());
    const nameInput = $('project-name') as HTMLInputElement;
    nameInput.addEventListener('change', () => this.setProjectName(nameInput.value));
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') nameInput.blur();
      else if (e.key === 'Escape') { nameInput.value = this.project.name; nameInput.blur(); }
    });
    document.querySelectorAll<HTMLButtonElement>('.view-buttons [data-view]').forEach((btn) => {
      btn.addEventListener('click', () => this.setView(btn.dataset.view as ViewName));
    });
    for (const id of ['snap-grid', 'snap-step', 'snap-edges']) {
      $(id).addEventListener('change', () => this.applySnapSettings());
    }
  }

  /** Onglets du panneau droit : Propriétés / Matériaux. */
  showTab(tab: 'props' | 'materials'): void {
    document.querySelectorAll<HTMLButtonElement>('.tabs [data-tab]').forEach((b) => {
      const on = b.dataset.tab === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    $('tab-props').hidden = tab !== 'props';
    $('tab-materials').hidden = tab !== 'materials';
  }

  private bindTabs(): void {
    document.querySelectorAll<HTMLButtonElement>('.tabs [data-tab]').forEach((b) => {
      b.addEventListener('click', () => this.showTab(b.dataset.tab as 'props' | 'materials'));
    });
  }

  private boardAt(clientX: number, clientY: number): string | null {
    const canvas = this.viewer.canvas;
    const rect = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.viewer.camera);
    const hit = this.raycaster.intersectObjects(this.meshes.meshes(), false)[0];
    return (hit?.object.userData.boardId as string | undefined) ?? null;
  }

  /** Planche sous le pointeur et point touché (coordonnées monde). */
  private boardHitAt(clientX: number, clientY: number): { id: string; point: THREE.Vector3 } | null {
    const rect = this.viewer.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.viewer.camera);
    const hit = this.raycaster.intersectObjects(this.meshes.meshes(), false)[0];
    const id = hit?.object.userData.boardId as string | undefined;
    return id ? { id, point: hit.point.clone() } : null;
  }

  /** Point du plan sous le pointeur (null si le rayon est parallèle au plan). */
  private planePointAt(clientX: number, clientY: number, plane: THREE.Plane): THREE.Vector3 | null {
    const rect = this.viewer.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.viewer.camera);
    return this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
  }

  /**
   * Clic molette glissé sur une planche : déplace la planche, son groupe lié ou la sélection qui la
   * contient (Alt : la planche seule). Le plan de glisser passe par le point saisi, perpendiculaire à
   * l'axe du monde le plus proche de la direction de vue : la pièce suit le pointeur (vue de face :
   * X/Y, de dessus : X/Z, de côté : Y/Z). Maj : plan horizontal (X/Z) quelle que soit la vue. Magnétisme (grille, bord à bord) comme le gizmo ;
   * une seule entrée d'historique par glisser. Ailleurs que sur une planche, la molette garde son rôle.
   */
  /** Vrai pendant un glisser au clic molette (raccourcis clavier bloqués, comme pour le gizmo). */
  private middleDragging = false;

  private bindMiddleDrag(canvas: HTMLCanvasElement): void {
    let drag: {
      pointerId: number;
      plane: THREE.Plane;
      start: THREE.Vector3;
      axes: [boolean, boolean, boolean];
      starts: { board: Board; position: Vec3 }[];
      changed: boolean;
    } | null = null;
    // Pas de défilement automatique du navigateur au clic molette dans la vue.
    canvas.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 1 || drag) return;
      if (this.edgeMode || this.profileMode || this.drillMode || this.grooveMode || this.gizmo.dragging) return;
      const hit = this.boardHitAt(e.clientX, e.clientY);
      if (!hit) return;
      // Avant les contrôles d'orbite (dont la molette enfoncée zoome) : ils ne reçoivent pas l'événement.
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!this.selection.includes(hit.id) || e.altKey) this.select(hit.id, false, e.altKey);
      const dir = this.viewer.camera.getWorldDirection(new THREE.Vector3());
      const abs = [Math.abs(dir.x), Math.abs(dir.y), Math.abs(dir.z)];
      const n = e.shiftKey ? 1 : abs.indexOf(Math.max(...abs));
      const normal = new THREE.Vector3(n === 0 ? 1 : 0, n === 1 ? 1 : 0, n === 2 ? 1 : 0);
      drag = {
        pointerId: e.pointerId,
        plane: new THREE.Plane().setFromNormalAndCoplanarPoint(normal, hit.point),
        start: hit.point,
        axes: [n !== 0, n !== 1, n !== 2],
        starts: this.selectedBoards().map((b) => ({ board: b, position: [...b.position] as Vec3 })),
        changed: false,
      };
      canvas.setPointerCapture(e.pointerId);
      this.middleDragging = true;
      this.viewer.setNavigationEnabled(false);
      canvas.style.cursor = 'grabbing';
    }, { capture: true });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      e.stopImmediatePropagation();
      const p = this.planePointAt(e.clientX, e.clientY, drag.plane);
      if (!p) return;
      const d = p.sub(drag.start);
      const move = (delta: Vec3) => {
        for (const s of drag!.starts) {
          s.board.position = [round(s.position[0] + delta[0], 3), round(s.position[1] + delta[1], 3), round(s.position[2] + delta[2], 3)];
        }
      };
      const delta: Vec3 = [drag.axes[0] ? d.x : 0, drag.axes[1] ? d.y : 0, drag.axes[2] ? d.z : 0];
      move(delta);
      const moving = unionAabb(drag.starts.map((s) => boardAabb(s.board)));
      const ids = new Set(drag.starts.map((s) => s.board.id));
      const others = this.project.boards.filter((b) => !ids.has(b.id)).map(boardAabb);
      if (moving) {
        const snap = computeSnap(moving, others, this.snap, drag.axes).delta;
        if (snap[0] !== 0 || snap[1] !== 0 || snap[2] !== 0) move([delta[0] + snap[0], delta[1] + snap[1], delta[2] + snap[2]]);
      }
      drag.changed = true;
      const boards = drag.starts.map((s) => s.board);
      this.meshes.updateTransforms(boards);
      this.gizmo.attach(boards);
      this.props.render(this.selectedBoards());
    }, { capture: true });
    const end = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      e.stopImmediatePropagation();
      const { changed, starts } = drag;
      drag = null;
      this.middleDragging = false;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      this.viewer.setNavigationEnabled(true);
      canvas.style.cursor = '';
      if (changed && starts.some((s) => s.board.position.some((v, i) => v !== s.position[i]))) {
        this.commit();
        this.status(starts.length > 1 ? `${starts.length} planches déplacées.` : `« ${starts[0].board.name} » déplacée.`);
      }
    };
    canvas.addEventListener('pointerup', end, { capture: true });
    canvas.addEventListener('pointercancel', end, { capture: true });
  }

  private bindViewport(): void {
    const canvas = this.viewer.canvas;
    this.bindMiddleDrag(canvas);
    let down: { x: number; y: number; onGizmo: boolean } | null = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      down = { x: e.clientX, y: e.clientY, onGizmo: this.gizmo.hovering };
    });
    canvas.addEventListener('pointermove', (e) => {
      if ((this.edgeMode || this.profileMode) && e.buttons === 0) this.edgeHoverAt(e.clientX, e.clientY);
    });
    canvas.addEventListener('pointerleave', () => {
      if (this.edgeMode || this.profileMode) { this.edgeHover = null; this.edgeHighlight.set('hover', null); }
    });
    canvas.addEventListener('pointerup', (e) => {
      if (e.button !== 0 || !down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const onGizmo = down.onGizmo;
      down = null;
      // Un clic sur une poignée du gizmo ne change pas la sélection, sauf Maj+clic (sans glisser) :
      // la poignée centrale recouvre le centre de la planche active, Maj+clic doit pouvoir la retirer.
      if (this.edgeMode) {
        if (moved <= 4) this.edgeClick(e.clientX, e.clientY);
        return;
      }
      if (this.profileMode) {
        if (moved <= 4) this.profileClick(e.clientX, e.clientY);
        return;
      }
      if (this.drillMode) {
        if (moved <= 4) this.drillClick(e.clientX, e.clientY);
        return;
      }
      if (this.grooveMode) {
        if (moved <= 4) this.grooveClick(e.clientX, e.clientY);
        return;
      }
      if (moved > 4 || (onGizmo && !e.shiftKey)) return;
      this.select(this.boardAt(e.clientX, e.clientY), e.shiftKey, e.altKey);
    });
    // Glisser-déposer d'une vignette de matériau sur une planche (Maj : chants).
    canvas.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types.includes(MATERIAL_DRAG_TYPE)) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
    });
    canvas.addEventListener('drop', (e) => {
      const id = e.dataTransfer?.getData(MATERIAL_DRAG_TYPE);
      if (!id) return;
      e.preventDefault();
      if (!this.library.get(id)) { this.status('Matériau inconnu : dépôt ignoré.', true); return; }
      const boardId = this.boardAt(e.clientX, e.clientY);
      if (!boardId) { this.status('Déposez la vignette sur une planche.', true); return; }
      this.updateBoards([boardId], e.shiftKey ? { edgeMaterialId: id } : { materialId: id });
      const b = this.project.boards.find((x) => x.id === boardId);
      this.status(`Matériau « ${this.library.get(id)?.name ?? ''} » appliqué aux ${e.shiftKey ? 'chants' : 'faces'} de « ${b?.name ?? ''} ».`);
    });
  }

  private bindKeyboard(): void {
    window.addEventListener('keydown', (e) => {
      // Rechargement / impression / recherche du navigateur : un rechargement perdrait le projet sans
      // confirmation (pas de CloseRequested). Bloqués dans l'application de bureau, même sous un dialogue.
      if (this.blockBrowserKeys && isBrowserShortcut(e)) { e.preventDefault(); return; }
      if (document.querySelector('dialog[open]') || this.fileMenu.isOpen) return;
      // Pendant un glisser du gizmo, aucun raccourci : l'état du glisser référence les planches courantes.
      if (this.gizmo.dragging || this.middleDragging) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      // Raccourcis de fichier : actifs même pendant une saisie (la saisie est d'abord validée).
      if (e.key === 'F1') { e.preventDefault(); shortcutsDialog(); return; }
      // Ctrl+Maj+N / Ctrl+Maj+O ne sont pas Nouveau / Ouvrir ; seul Ctrl+Maj+S (Enregistrer sous) existe.
      if (ctrl && !e.altKey && (key === 's' || ((key === 'o' || key === 'n') && !e.shiftKey))) {
        e.preventDefault();
        if (isTyping(e)) (e.target as HTMLElement).blur();
        if (key === 's') void this.saveProject(e.shiftKey);
        else if (key === 'o') void this.openProject();
        else void this.newProject();
        return;
      }
      if (isTyping(e)) return;
      if (ctrl && key === 'z' && !e.shiftKey) { e.preventDefault(); this.undo(); }
      else if (ctrl && (key === 'y' || (key === 'z' && e.shiftKey))) { e.preventDefault(); this.redo(); }
      else if (ctrl && key === 'd') { e.preventDefault(); this.duplicateSelection(); }
      else if (ctrl && key === 'a') { e.preventDefault(); this.selectAll(); }
      else if (ctrl && key === 'l') { e.preventDefault(); if (e.shiftKey) this.unlinkSelection(); else this.linkSelection(); }
      else if (ctrl) return;
      else if (e.key.startsWith('Arrow') || e.key === 'PageUp' || e.key === 'PageDown') {
        if (this.nudge(e.key, e)) e.preventDefault();
      }
      else if (key === 'j') { if (this.edgeMode) this.cancelEdgeJoin(); else this.startEdgeJoin(); }
      else if (key === 'p') { if (this.profileMode) this.stopProfile(); else this.startProfile(); }
      else if (key === 't') { if (this.drillMode) this.stopDrill(); else this.startDrill(); }
      else if (key === 'u') { if (this.grooveMode) this.stopGroove(); else this.startGroove(); }
      else if (key === 'a') { if (this.assembleOpen) this.closeAssemble(); else this.openAssemble(); }
      else if (e.key === 'Escape' && this.grooveMode) this.stopGroove();
      else if (e.key === 'Escape' && this.assembleOpen) this.closeAssemble();
      else if (e.key === 'Escape' && this.drillMode) this.stopDrill();
      else if (e.key === 'Escape' && this.profileMode) this.stopProfile();
      else if (e.key === 'Escape' && this.edgeMode) this.cancelEdgeJoin();
      else if (e.key === 'Escape' && this.hinge) this.closeHinge();
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this.deleteSelection(); }
      else if (key === 'g') this.setMode('translate');
      else if (key === 'r') this.setMode('rotate');
      else if (key === 'f') this.frameAll();
      else if (e.key === 'Escape') this.select(null);
      else if (e.key === '?') { e.preventDefault(); shortcutsDialog(); }
    });
  }
}
