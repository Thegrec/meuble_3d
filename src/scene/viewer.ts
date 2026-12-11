/**
 * Vue 3D : renderer, environnement, lumières, sol, grille, caméras et contrôles d'orbite.
 * 1 unité = 1 mm, Y vers le haut. Façade des meubles vers +Z.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export type ViewName = 'orbit' | 'face' | 'dessus' | 'cote';

export interface SnapshotOptions {
  /** Taille de l'image en pixels (les deux ou aucune). */
  width?: number;
  height?: number;
  /** Fond transparent (canal alpha). */
  transparent?: boolean;
  /** Afficher le sol et ses ombres (défaut : oui). */
  ground?: boolean;
  /** Objets à masquer pendant la capture (gizmo…). */
  hide?: THREE.Object3D[];
}

/** Direction depuis laquelle on regarde (caméra placée en centre + dir × distance) et vecteur haut. */
const ORTHO_VIEWS: Record<Exclude<ViewName, 'orbit'>, { dir: THREE.Vector3; up: THREE.Vector3 }> = {
  face: { dir: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0) },
  dessus: { dir: new THREE.Vector3(0, 1, 0), up: new THREE.Vector3(0, 0, -1) },
  cote: { dir: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) },
};

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly perspective: THREE.PerspectiveCamera;
  readonly ortho: THREE.OrthographicCamera;
  readonly orbitPersp: OrbitControls;
  readonly orbitOrtho: OrbitControls;
  /** Groupe contenant les maillages des planches (cible du lancer de rayons). */
  readonly boardsGroup = new THREE.Group();
  readonly sun: THREE.DirectionalLight;
  readonly grid: THREE.GridHelper;
  private ground: THREE.Mesh;
  private _view: ViewName = 'orbit';
  private listeners: Array<(cam: THREE.Camera) => void> = [];
  private renderHooks: Array<() => void> = [];

  constructor(private readonly container: HTMLElement) {
    // Pas de preserveDrawingBuffer : l'export PNG fait un rendu explicite juste avant toBlob (snapshot()).
    // alpha: true pour permettre l'export PNG à fond transparent (le fond normal reste opaque).
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    // PCFSoftShadowMap a été retiré de three 0.187 : PCFShadowMap (disque de Vogel) + shadow.radius
    // donne des ombres douces sans avertissement.
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);
    renderer.domElement.classList.add('viewport-canvas');
    this.renderer = renderer;

    // Environnement HDRI procédural (aucun fichier à télécharger).
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    this.scene.environment = pmrem.fromScene(room, 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    room.dispose();
    pmrem.dispose();
    this.scene.background = new THREE.Color(0x2a2d33);

    // Lumière directionnelle avec ombres douces.
    const sun = new THREE.DirectionalLight(0xfff4e5, 2.4);
    sun.position.set(-1800, 3200, 1500);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 1.5;
    sun.shadow.radius = 5;
    this.scene.add(sun, sun.target);
    this.sun = sun;
    this.fitShadow(new THREE.Box3(new THREE.Vector3(-1000, 0, -1000), new THREE.Vector3(1000, 2000, 1000)));

    // Sol récepteur d'ombres + grille (carreaux de 100 mm).
    this.ground = new THREE.Mesh(
      new THREE.PlaneGeometry(40000, 40000),
      // Décalé en profondeur pour que la grille (y = 0) reste visible sans z-fighting.
      new THREE.MeshStandardMaterial({ color: 0x3a3e46, roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4 }),
    );
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    this.ground.name = 'Sol';
    this.scene.add(this.ground);

    this.grid = new THREE.GridHelper(6000, 60, 0x6b7280, 0x4b5160);
    this.grid.position.y = 0;
    const gridMat = this.grid.material as THREE.Material;
    gridMat.transparent = true;
    gridMat.opacity = 0.6;
    gridMat.depthWrite = false;
    this.scene.add(this.grid);

    this.scene.add(this.boardsGroup);

    // Caméras.
    this.perspective = new THREE.PerspectiveCamera(45, 1, 5, 200000);
    this.perspective.position.set(1600, 1300, 2200);
    this.ortho = new THREE.OrthographicCamera(-1000, 1000, 1000, -1000, 1, 200000);

    this.orbitPersp = new OrbitControls(this.perspective, renderer.domElement);
    this.orbitPersp.enableDamping = true;
    this.orbitPersp.dampingFactor = 0.12;
    this.orbitPersp.target.set(0, 400, 0);
    this.orbitPersp.maxPolarAngle = Math.PI * 0.495;
    this.orbitPersp.screenSpacePanning = true;

    this.orbitOrtho = new OrbitControls(this.ortho, renderer.domElement);
    this.orbitOrtho.enableRotate = false;
    this.orbitOrtho.screenSpacePanning = true;
    this.orbitOrtho.enabled = false;

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    renderer.setAnimationLoop(() => this.render());
  }

  get view(): ViewName {
    return this._view;
  }

  get camera(): THREE.PerspectiveCamera | THREE.OrthographicCamera {
    return this._view === 'orbit' ? this.perspective : this.ortho;
  }

  get controls(): OrbitControls {
    return this._view === 'orbit' ? this.orbitPersp : this.orbitOrtho;
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  /** Abonnement aux changements de caméra active. */
  onCameraChange(fn: (cam: THREE.Camera) => void): void {
    this.listeners.push(fn);
  }

  onBeforeRender(fn: () => void): void {
    this.renderHooks.push(fn);
  }

  /** Active/désactive la navigation (pendant un glisser de gizmo). */
  setNavigationEnabled(on: boolean): void {
    this.orbitPersp.enabled = on && this._view === 'orbit';
    this.orbitOrtho.enabled = on && this._view !== 'orbit';
  }

  setView(view: ViewName, box: THREE.Box3 | null): void {
    this._view = view;
    this.setNavigationEnabled(true);
    this.frame(box);
    for (const fn of this.listeners) fn(this.camera);
  }

  /** Cadre la boîte donnée (ou une zone par défaut) dans la vue active. */
  frame(box: THREE.Box3 | null): void {
    const b = box && !box.isEmpty()
      ? box.clone()
      : new THREE.Box3(new THREE.Vector3(-500, 0, -300), new THREE.Vector3(500, 800, 300));
    const center = b.getCenter(new THREE.Vector3());
    const size = b.getSize(new THREE.Vector3());
    const aspect = this.aspect();

    if (this._view === 'orbit') {
      const radius = Math.max(size.length() / 2, 100);
      const fov = THREE.MathUtils.degToRad(this.perspective.fov);
      const fovH = 2 * Math.atan(Math.tan(fov / 2) * aspect);
      const dist = (radius / Math.sin(Math.min(fov, fovH) / 2)) * 1.05;
      const dir = this.perspective.position.clone().sub(this.orbitPersp.target);
      if (dir.lengthSq() < 1e-6) dir.set(0.6, 0.45, 0.8);
      dir.normalize();
      this.orbitPersp.target.copy(center);
      this.perspective.position.copy(center).addScaledVector(dir, dist);
      this.perspective.near = Math.max(1, dist / 200);
      this.perspective.far = dist * 50 + 20000;
      this.perspective.updateProjectionMatrix();
      this.orbitPersp.update();
    } else {
      const v = ORTHO_VIEWS[this._view];
      // Dimensions apparentes dans le plan de l'écran.
      const abs = (a: THREE.Vector3) => new THREE.Vector3(Math.abs(a.x), Math.abs(a.y), Math.abs(a.z));
      const right = new THREE.Vector3().crossVectors(v.up, v.dir).normalize();
      const w = size.dot(abs(right));
      const h = size.dot(abs(v.up));
      const margin = 1.2;
      let halfH = Math.max(h, 100) / 2 * margin;
      let halfW = Math.max(w, 100) / 2 * margin;
      if (halfW / halfH > aspect) halfH = halfW / aspect;
      else halfW = halfH * aspect;
      const cam = this.ortho;
      cam.left = -halfW;
      cam.right = halfW;
      cam.top = halfH;
      cam.bottom = -halfH;
      cam.zoom = 1;
      const dist = size.length() + 5000;
      cam.up.copy(v.up);
      cam.position.copy(center).addScaledVector(v.dir, dist);
      cam.near = 1;
      cam.far = dist * 2 + 10000;
      cam.lookAt(center);
      cam.updateProjectionMatrix();
      this.orbitOrtho.target.copy(center);
      this.orbitOrtho.update();
    }
    this.fitShadow(b);
  }

  /** Ajuste la caméra d'ombre de la lumière au contenu. */
  fitShadow(box: THREE.Box3): void {
    const center = box.getCenter(new THREE.Vector3());
    const r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 600) * 1.3;
    const cam = this.sun.shadow.camera;
    cam.left = -r;
    cam.right = r;
    cam.top = r;
    cam.bottom = -r;
    cam.near = 10;
    cam.far = r * 2 + 8000;
    this.sun.target.position.copy(center);
    this.sun.position.copy(center).add(new THREE.Vector3(-0.55, 0.85, 0.45).normalize().multiplyScalar(r + 3000));
    cam.updateProjectionMatrix();
  }

  /** Caméra orbitale (position, cible) pour l'enregistrer dans le projet. */
  orbitState(): { position: [number, number, number]; target: [number, number, number] } {
    const p = this.perspective.position;
    const t = this.orbitPersp.target;
    return { position: [p.x, p.y, p.z], target: [t.x, t.y, t.z] };
  }

  /** Restaure la caméra orbitale enregistrée. */
  restoreOrbit(position: [number, number, number], target: [number, number, number]): void {
    this.perspective.position.set(...position);
    this.orbitPersp.target.set(...target);
    const dist = this.perspective.position.distanceTo(this.orbitPersp.target);
    this.perspective.near = Math.max(1, dist / 200);
    this.perspective.far = dist * 50 + 20000;
    this.perspective.updateProjectionMatrix();
    this.orbitPersp.update();
  }

  /** Taille actuelle de la vue en pixels du canvas (base des exports 1×, 2×, 4×). */
  viewPixelSize(): { width: number; height: number } {
    const v = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    return { width: v.x, height: v.y };
  }

  /** Plus grande dimension d'image que le GPU sait rendre (≤ 8192 côté application). */
  maxRenderSize(): number {
    const gl = this.renderer.getContext();
    const dims = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array | null;
    const rb = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number;
    return Math.min(this.renderer.capabilities.maxTextureSize, rb || Infinity, dims ? Math.min(dims[0], dims[1]) : Infinity);
  }

  /** Côté maximal d'une tuile de rendu (limite la mémoire GPU, MSAA compris). */
  static readonly TILE_SIZE = 2048;

  /**
   * Rendu explicite puis capture (export PNG, sans preserveDrawingBuffer).
   * Options : taille en pixels (même rapport que la vue, sinon le cadrage s'adapte), fond transparent,
   * sol + ombres affichés ou non, objets à masquer (gizmo…). La grille n'est jamais rendue si une
   * option est donnée.
   * Avec une taille : rendu par tuiles (≤ TILE_SIZE px, `camera.setViewOffset`), chaque tuile étant
   * copiée par `drawImage` dans un canvas 2D juste après son rendu (copie synchrone, fiable sous
   * WebView2 comme sous WebKitGTK), puis encodage du canvas 2D. Le canvas affiché ne dépasse donc
   * jamais la taille d'une tuile. Tout est restauré avant le retour, même en cas d'échec ; une
   * erreur explicite est levée si le GPU ou le navigateur refuse l'image (taille, contexte perdu).
   */
  snapshot(opts: SnapshotOptions = {}, type = 'image/png'): Promise<Blob> {
    const custom = Object.keys(opts).length > 0;
    const prevPixelRatio = this.renderer.getPixelRatio();
    const prevBackground = this.scene.background;
    const prevClear = this.renderer.getClearColor(new THREE.Color());
    const prevClearAlpha = this.renderer.getClearAlpha();
    const visibility = new Map<THREE.Object3D, boolean>();
    const hide = (o: THREE.Object3D) => { if (!visibility.has(o)) visibility.set(o, o.visible); o.visible = false; };
    const sized = custom && !!opts.width && !!opts.height;
    const camera = this.camera as THREE.PerspectiveCamera | THREE.OrthographicCamera;
    let out: HTMLCanvasElement | null = null;
    try {
      if (custom) {
        hide(this.grid);
        if (opts.ground === false) hide(this.ground);
        for (const o of opts.hide ?? []) hide(o);
        if (opts.transparent) {
          this.scene.background = null;
          this.renderer.setClearColor(0x000000, 0);
        }
      }
      this.controls.update();
      if (!sized) {
        this.renderer.render(this.scene, this.camera);
        return new Promise((resolve, reject) => {
          this.canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Capture impossible.'))), type);
        });
      }
      const W = Math.round(opts.width!);
      const H = Math.round(opts.height!);
      out = document.createElement('canvas');
      out.width = W;
      out.height = H;
      const ctx = out.getContext('2d');
      if (!ctx || out.width !== W || out.height !== H) throw new Error(`Image de ${W} × ${H} px trop grande pour le navigateur.`);
      const tile = Math.max(1, Math.min(Viewer.TILE_SIZE, this.maxRenderSize()));
      this.renderer.setPixelRatio(1);
      this.applyAspect(W / H);
      const gl = this.renderer.getContext();
      for (let y = 0; y < H; y += tile) {
        for (let x = 0; x < W; x += tile) {
          const tw = Math.min(tile, W - x);
          const th = Math.min(tile, H - y);
          this.renderer.setSize(tw, th, false);
          camera.setViewOffset(W, H, x, y, tw, th);
          this.renderer.render(this.scene, camera);
          if (gl.isContextLost()) throw new Error('Contexte WebGL perdu pendant le rendu (mémoire graphique insuffisante).');
          // Copie immédiate (même tâche que le rendu) : le tampon de dessin est encore valide.
          ctx.drawImage(this.canvas, 0, 0, tw, th, x, y, tw, th);
        }
      }
    } catch (e) {
      if (out) { out.width = 0; out.height = 0; }
      return Promise.reject(e instanceof Error ? e : new Error(String(e)));
    } finally {
      for (const [o, v] of visibility) o.visible = v;
      this.scene.background = prevBackground;
      this.renderer.setClearColor(prevClear, prevClearAlpha);
      if (sized) {
        camera.clearViewOffset();
        this.renderer.setPixelRatio(prevPixelRatio);
        this.resize();
      }
    }
    const canvas = out!;
    return new Promise((resolve, reject) => {
      canvas.toBlob((b) => {
        canvas.width = 0; // libère la mémoire du canvas 2D
        canvas.height = 0;
        if (b) resolve(b);
        else reject(new Error(`Encodage PNG impossible (${opts.width} × ${opts.height} px : image trop grande ?).`));
      }, type);
    });
  }

  private aspect(): number {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    return w / h;
  }

  private resize(): void {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.applyAspect(w / h);
  }

  private applyAspect(aspect: number): void {
    this.perspective.aspect = aspect;
    this.perspective.updateProjectionMatrix();
    // Conserve la hauteur ortho, adapte la largeur.
    const halfH = (this.ortho.top - this.ortho.bottom) / 2;
    this.ortho.left = -halfH * aspect;
    this.ortho.right = halfH * aspect;
    this.ortho.updateProjectionMatrix();
  }

  private render(): void {
    this.controls.update();
    for (const fn of this.renderHooks) fn();
    this.renderer.render(this.scene, this.camera);
  }
}
