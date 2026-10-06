import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { ShogiState, ShogiAction } from "@engine/ext-shogi/rules/ShogiRuleset";
import { BaseThreeUI } from "@engine/sdk/ui/three/BaseThreeUI";

// モデルは Blender の単位（王将の幅 ≈ 0.84）。大きさの比は実物どおり王 > 飛角 > 金銀 > 桂 > 香 > 歩
const PIECE_SCALE = 0.9;
const FLIP_DURATION_MS = 450;
const FLIP_LIFT = 0.35;

// 駒の種類 → モデル。成駒は生駒のモデルを裏返して表す。玉は先手が玉将、後手が王将
const BASE_MODELS: Record<number, string> = {
  1: "fu",
  2: "ky",
  3: "ke",
  4: "gi",
  5: "ki",
  6: "ka",
  7: "hi",
};
const UNPROMOTED: Record<number, number> = { 9: 1, 10: 2, 11: 3, 12: 4, 13: 6, 14: 7 };

function pieceModel(val: number): { file: string; promoted: boolean } {
  const type = Math.abs(val);
  if (type === 8) return { file: val > 0 ? "gy" : "ou", promoted: false };
  const base = UNPROMOTED[type];
  if (base !== undefined) return { file: BASE_MODELS[base], promoted: true };
  return { file: BASE_MODELS[type], promoted: false };
}

interface LoadedModel {
  object: THREE.Object3D;
  /** 厚みの半分。駒を盤に載せる高さで、裏返す回転の中心 */
  halfHeight: number;
}

export class Shogi3DUI extends BaseThreeUI {
  private onAction: (action: ShogiAction) => void;
  private onRequirePromotion: (from: number, to: number) => void;

  private boardGroup = new THREE.Group();
  private floor!: THREE.Mesh;
  private grid!: THREE.GridHelper;
  private piecesGroup = new THREE.Group();
  private highlightGroup = new THREE.Group();

  private pieceMeshes: Map<number, THREE.Object3D> = new Map(); // fromIndex -> Object3D
  private cellMeshes: THREE.Mesh[] = [];

  private currentState: ShogiState | null = null;
  private selectedIndex: number | null = null; // index on board or -1 for hand (not yet implemented for hand)

  private loader = new GLTFLoader();
  private modelCache: Map<string, LoadedModel> = new Map();
  /** 成った駒を裏返している最中のもの */
  private flips: { flipper: THREE.Object3D; baseY: number; start: number }[] = [];
  /** 裏返しを始めたマスと駒・時刻。局面を描き直しても動きを途中から続けるために覚えておく */
  private flipStarts = new Map<number, { val: number; start: number }>();

  constructor(
    container: HTMLElement,
    onActionCallback: (action: ShogiAction) => void,
    onRequirePromotion: (from: number, to: number) => void,
  ) {
    super(container, {
      fov: 60,
      cameraPosition: [0, 10, 12],
      background: 0x050505,
      shadowMap: true,
    });
    this.onAction = onActionCallback;
    this.onRequirePromotion = onRequirePromotion;
    this.scene.fog = new THREE.Fog(0x050505, 10, 50);

    // Lights
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.4));
    const hemiLight = new THREE.HemisphereLight(0xffffff, 0x000000, 0.8);
    this.scene.add(hemiLight);

    const dirLight = new THREE.DirectionalLight(0xffffff, 1.5);
    dirLight.position.set(5, 12, 8);
    dirLight.castShadow = true;
    // 盤（約 10 × 10）と脚の影が切れないように影の範囲を広げる
    dirLight.shadow.camera.left = -9;
    dirLight.shadow.camera.right = 9;
    dirLight.shadow.camera.top = 9;
    dirLight.shadow.camera.bottom = -9;
    dirLight.shadow.mapSize.set(2048, 2048);
    this.scene.add(dirLight);

    const backLight = new THREE.DirectionalLight(0xffffff, 0.8);
    backLight.position.set(-5, 5, -5);
    this.scene.add(backLight);

    this.scene.add(this.boardGroup);
    this.scene.add(this.piecesGroup);
    this.scene.add(this.highlightGroup);

    this.initEnvironment();
    this.initBoard();

    this.addListener(window, "click", this.onClick.bind(this));
  }

  private initBoard() {
    const offset = 4; // 9x9 board -> offset 4

    // マスはクリックの当たり判定だけに使い、見た目は盤のモデル（盤面の高さ 0）が受け持つ
    const cellMat = new THREE.MeshBasicMaterial({ visible: false });
    const cellGeom = new THREE.BoxGeometry(1, 0.1, 1);
    for (let i = 0; i < 81; i++) {
      const x = (i % 9) - offset;
      const z = Math.floor(i / 9) - offset;
      const square = new THREE.Mesh(cellGeom, cellMat);
      square.position.set(x, -0.05, z);
      square.userData = { index: i, type: "cell" };
      this.boardGroup.add(square);
      this.cellMeshes[i] = square;
    }

    void this.loadBoardModel();
  }

  /** 足付きの榧の盤（線・星・くちなしの脚）。読み込めなければ平らな板で代用する */
  private async loadBoardModel() {
    let board: THREE.Object3D;
    try {
      const gltf = await this.loader.loadAsync("/assets/games/shogi/models/board.glb");
      board = gltf.scene;
      board.traverse((node) => {
        if (node instanceof THREE.Mesh) {
          node.castShadow = true;
          node.receiveShadow = true;
        }
      });
    } catch (e) {
      console.warn("Failed to load shogi board model", e);
      board = new THREE.Mesh(
        new THREE.BoxGeometry(9.7, 0.4, 10.1),
        new THREE.MeshStandardMaterial({ color: 0xdeb887, roughness: 0.6 }),
      );
      board.position.y = -0.2;
      board.receiveShadow = true;
    }
    if (this.isDisposed) return;
    this.boardGroup.add(board);
    // 床と格子を盤の脚の下へ
    const bottom = new THREE.Box3().setFromObject(board).min.y;
    this.floor.position.y = bottom - 0.01;
    this.grid.position.y = bottom;
  }

  private initEnvironment() {
    const floorGeom = new THREE.PlaneGeometry(100, 100);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x1a1a1a,
      roughness: 0.8,
      metalness: 0.2,
    });
    this.floor = new THREE.Mesh(floorGeom, floorMat);
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = -0.21;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);

    this.grid = new THREE.GridHelper(40, 40, 0x444444, 0x222222);
    this.grid.position.y = -0.2;
    this.scene.add(this.grid);
  }

  public async renderState(state: ShogiState) {
    const promotedNow = this.findPromotedSquares(this.currentState?.board, state.board);
    this.currentState = state;

    this.piecesGroup.clear();
    this.pieceMeshes.clear();
    // 相手がすぐ指して描き直しても、同じマスの同じ駒なら裏返しを続きから動かす
    const now = performance.now();
    const flipStarts = new Map<number, { val: number; start: number }>();
    for (const i of promotedNow) flipStarts.set(i, { val: state.board[i], start: now });
    for (const [i, flip] of this.flipStarts) {
      if (
        !flipStarts.has(i) &&
        state.board[i] === flip.val &&
        now - flip.start < FLIP_DURATION_MS
      ) {
        flipStarts.set(i, flip);
      }
    }
    this.flipStarts = flipStarts;
    this.flips = [];

    const offset = 4;

    // 使うモデルを先に読み込む
    const files = new Set<string>();
    for (const val of state.board) {
      if (val !== 0) files.add(pieceModel(val).file);
    }
    await Promise.all([...files].map((file) => this.loadModel(file)));

    for (let i = 0; i < 81; i++) {
      const val = state.board[i];
      if (val !== 0) {
        const x = (i % 9) - offset;
        const z = Math.floor(i / 9) - offset;

        const pieceObj = await this.createPieceObject(val, flipStarts.get(i)?.start);
        pieceObj.position.set(x, 0, z);
        pieceObj.userData = { index: i, type: "piece", value: val };
        this.piecesGroup.add(pieceObj);
        this.pieceMeshes.set(i, pieceObj);
      }
    }

    this.updateHighlights();
  }

  /** 直前の局面から成った駒のマスを探す（成駒は成ることでしか増えない） */
  private findPromotedSquares(prev: number[] | undefined, next: number[]): Set<number> {
    const squares = new Set<number>();
    if (!prev) return squares;
    const count = (board: number[], val: number) => board.filter((v) => v === val).length;
    next.forEach((val, i) => {
      if (pieceModel(val).promoted && prev[i] !== val && count(next, val) > count(prev, val)) {
        squares.add(i);
      }
    });
    return squares;
  }

  /** 駒のモデル（表に生駒、裏に成駒の字）を読み込み、底辺の中央・厚みの中心を原点にそろえる */
  private async loadModel(file: string): Promise<LoadedModel> {
    const cached = this.modelCache.get(file);
    if (cached) return cached;

    const modelPath = `/assets/games/shogi/models/${file}.glb`;
    let loaded: LoadedModel;
    try {
      const gltf = await this.loader.loadAsync(modelPath);
      // 材質はモデル（木目 + 墨 / 朱の文字）のものをそのまま使う。
      // 材質ごとにメッシュが分かれて親の変換を持つので、シーンごと扱う
      const model = gltf.scene;
      model.traverse((node) => {
        if (node instanceof THREE.Mesh) {
          node.castShadow = true;
          node.receiveShadow = true;
        }
      });
      model.scale.setScalar(PIECE_SCALE);
      const box = new THREE.Box3().setFromObject(model);
      const center = box.getCenter(new THREE.Vector3());
      model.position.sub(center);
      loaded = { object: model, halfHeight: (box.max.y - box.min.y) / 2 };
    } catch (e) {
      console.warn(`Failed to load shogi model: ${modelPath}`, e);
      loaded = this.createPlaceholderPiece();
    }
    this.modelCache.set(file, loaded);
    return loaded;
  }

  private createPlaceholderPiece(): LoadedModel {
    const geom = new THREE.BoxGeometry(0.7, 0.15, 0.85);
    const mat = new THREE.MeshStandardMaterial({ color: 0xebcb8b, roughness: 0.55 });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.castShadow = true;
    return { object: mesh, halfHeight: 0.075 };
  }

  /**
   * 駒を置く。成駒は駒の縦の軸で裏返す（実物と同じく裏面に成駒の字がある）。
   * 後手は盤上で向きを反転する。flipStart があれば、その時刻から裏返す動きをつける
   */
  private async createPieceObject(val: number, flipStart?: number): Promise<THREE.Object3D> {
    const { file, promoted } = pieceModel(val);
    const model = await this.loadModel(file);

    const flipper = new THREE.Group();
    flipper.position.y = model.halfHeight;
    flipper.rotation.z = promoted && flipStart === undefined ? Math.PI : 0;
    flipper.add(model.object.clone());
    if (flipStart !== undefined) {
      this.flips.push({ flipper, baseY: model.halfHeight, start: flipStart });
    }

    const root = new THREE.Group();
    root.add(flipper);
    if (val < 0) root.rotation.y = Math.PI;
    return root;
  }

  protected override onFrame() {
    if (this.flips.length === 0) return;
    const now = performance.now();
    this.flips = this.flips.filter(({ flipper, baseY, start }) => {
      const t = Math.min((now - start) / FLIP_DURATION_MS, 1);
      const eased = t * t * (3 - 2 * t);
      flipper.rotation.z = Math.PI * eased;
      flipper.position.y = baseY + Math.sin(Math.PI * t) * FLIP_LIFT;
      return t < 1;
    });
  }

  private updateHighlights() {
    this.highlightGroup.clear();
    if (this.selectedIndex === null || !this.currentState) return;

    const offset = 4;
    const x = (this.selectedIndex % 9) - offset;
    const z = Math.floor(this.selectedIndex / 9) - offset;

    const geom = new THREE.PlaneGeometry(0.9, 0.9);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffff33,
      transparent: true,
      opacity: 0.5,
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.01, z);
    this.highlightGroup.add(mesh);
  }

  private onClick(event: MouseEvent) {
    // window で受けているので、ほかの要素（ヘルプのダイアログ・別の盤面）の上での操作は無視する
    if (event.target !== this.renderer.domElement) return;
    if (!this.currentState || this.currentState.status !== "PLAYING") return;

    this.updateMouse(event);
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const intersects = this.raycaster.intersectObjects(
      [...this.cellMeshes, ...Array.from(this.pieceMeshes.values())],
      true,
    );

    if (intersects.length > 0) {
      let hit: THREE.Object3D | null = intersects[0].object;
      while (hit && hit.userData.index === undefined) {
        hit = hit.parent;
      }

      if (!hit) return;
      const index = hit.userData.index;

      if (this.selectedIndex === null) {
        const val = this.currentState.board[index];
        if (val !== 0 && Math.sign(val) === this.currentState.turn) {
          this.selectedIndex = index;
          this.updateHighlights();
        }
      } else {
        if (this.selectedIndex === index) {
          this.selectedIndex = null;
          this.updateHighlights();
          return;
        }

        const targetVal = this.currentState.board[index];
        if (targetVal !== 0 && Math.sign(targetVal) === this.currentState.turn) {
          this.selectedIndex = index;
          this.updateHighlights();
        } else {
          this.handleMoveAttempt(this.selectedIndex, index);
          this.selectedIndex = null;
          this.updateHighlights();
        }
      }
    } else {
      this.selectedIndex = null;
      this.updateHighlights();
    }
  }

  private handleMoveAttempt(from: number, to: number) {
    if (!this.currentState) return;

    const piece = this.currentState.board[from];
    const type = Math.abs(piece);
    const turn = this.currentState.turn;
    const fromY = Math.floor(from / 9);
    const toY = Math.floor(to / 9);

    // Basic Shogi promotion check
    const isPromotionZone = turn === 1 ? fromY <= 2 || toY <= 2 : fromY >= 6 || toY >= 6;
    const canPromote = type <= 7 && type !== 5 && isPromotionZone;

    if (canPromote) {
      this.onRequirePromotion(from, to);
    } else {
      this.onAction({ type: "MOVE", from, to });
    }
  }
}
