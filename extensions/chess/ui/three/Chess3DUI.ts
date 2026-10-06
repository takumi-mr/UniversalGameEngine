// extensions/chess/ui/three/Chess3DUI.ts
//
// チェスの 3D の盤（寄木の盤・ガラスの駒）。何を描くか（盤・選んでいる駒・行けるマス・ヒント・チェック・
// どちら側から見るか）は画面が ChessBoardView で渡し、マスのクリックを onCell で返す。ルールの判定はしない。
//
// 盤の index = 段 × 8 + 列（段 0 が 8 段目＝黒の側、列 0 が a 筋）。駒は 1 P 2 N 3 B 4 R 5 Q 6 K、
// 白が正、黒が負。盤の中心が原点で、白は +z 側に座る。
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { BaseThreeUI } from "@engine/sdk/ui/three/BaseThreeUI";

export type ChessSide = 1 | -1;

export interface ChessBoardView {
  board: readonly number[];
  /** どちら側から見るか（黒で指す人は -1） */
  viewer: ChessSide;
  /** 選んでいる駒のマス */
  selected?: number | null;
  /** 選んでいる駒が行けるマス */
  targets?: readonly number[];
  /** おすすめの手（ヒント・ヘルプ） */
  hint?: { from?: number; to?: number } | null;
  /** チェックされているキングのマス */
  check?: number | null;
}

export interface Chess3DUIOptions {
  onCell: (index: number) => void;
  /** ヘルプの図解など: 真上寄りの固定のカメラにして、視点を回せないようにする */
  compact?: boolean;
}

const MODEL_DIR = "/assets/games/chess/models";
const PIECE_MODELS: Record<number, string> = {
  1: "pawn",
  2: "knight",
  3: "bishop",
  4: "rook",
  5: "queen",
  6: "king",
};
/** 盤の半分の幅（8 マス + 枠） */
const BOARD_HALF = 4.7;
/** ドラッグ（視点を回す）とクリックを分ける動きの大きさ（px） */
const CLICK_SLOP = 6;

const cellPosition = (index: number) => ({
  x: (index % 8) - 3.5,
  z: Math.floor(index / 8) - 3.5,
});

export class Chess3DUI extends BaseThreeUI {
  private options: Chess3DUIOptions;

  private boardGroup = new THREE.Group();
  private piecesGroup = new THREE.Group();
  private highlightGroup = new THREE.Group();
  private floor!: THREE.Mesh;
  private grid!: THREE.GridHelper;
  private cellMeshes: THREE.Mesh[] = [];

  private loader = new GLTFLoader();
  private modelCache = new Map<string, Promise<THREE.Object3D>>();

  private view: ChessBoardView | null = null;
  private drawnKey = "";
  private renderToken = 0;
  private viewer: ChessSide = 1;
  private pointerDown: { x: number; y: number } | null = null;

  constructor(container: HTMLElement, options: Chess3DUIOptions) {
    super(container, {
      fov: 50,
      cameraPosition: [0, 10, 9],
      background: 0x050505,
      shadowMap: true,
      orbitControls: !options.compact,
    });
    this.options = options;
    this.scene.fog = new THREE.Fog(0x050505, 25, 60);

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.4));
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x000000, 0.8));
    const dirLight = new THREE.DirectionalLight(0xffffff, 1.5);
    dirLight.position.set(5, 12, 8);
    dirLight.castShadow = true;
    dirLight.shadow.camera.left = -7;
    dirLight.shadow.camera.right = 7;
    dirLight.shadow.camera.top = 7;
    dirLight.shadow.camera.bottom = -7;
    dirLight.shadow.mapSize.set(2048, 2048);
    this.scene.add(dirLight);
    const backLight = new THREE.DirectionalLight(0xffffff, 0.8);
    backLight.position.set(-5, 5, -5);
    this.scene.add(backLight);

    this.scene.add(this.boardGroup, this.piecesGroup, this.highlightGroup);
    this.initEnvironment();
    this.initBoard();
    this.fitCamera();

    const canvas = this.renderer.domElement;
    this.addListener(canvas, "pointerdown", (e) => {
      this.pointerDown = { x: e.clientX, y: e.clientY };
    });
    this.addListener(canvas, "click", (e) => this.onClick(e));
  }

  // --- 盤・床 ---

  private initEnvironment() {
    this.floor = new THREE.Mesh(
      new THREE.PlaneGeometry(100, 100),
      new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.8, metalness: 0.2 }),
    );
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = -0.51;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);

    this.grid = new THREE.GridHelper(40, 40, 0x444444, 0x222222);
    this.grid.position.y = -0.5;
    this.scene.add(this.grid);
  }

  private initBoard() {
    // マスはクリックの当たり判定だけに使い、見た目は盤のモデル（盤面の高さ 0）が受け持つ
    const cellMat = new THREE.MeshBasicMaterial({ visible: false });
    const cellGeom = new THREE.BoxGeometry(1, 0.1, 1);
    for (let i = 0; i < 64; i++) {
      const { x, z } = cellPosition(i);
      const cell = new THREE.Mesh(cellGeom, cellMat);
      cell.position.set(x, -0.05, z);
      cell.userData = { index: i };
      this.boardGroup.add(cell);
      this.cellMeshes[i] = cell;
    }
    void this.loadBoardModel();
  }

  /** 寄木のチェス盤（楓とウォールナットのマス・象嵌の線・座標を彫った枠）。読み込めなければ市松の板で代用する */
  private async loadBoardModel() {
    let board: THREE.Object3D;
    try {
      const gltf = await this.loader.loadAsync(`${MODEL_DIR}/board.glb`);
      board = gltf.scene;
      board.traverse((node) => {
        if (node instanceof THREE.Mesh) node.receiveShadow = true;
      });
    } catch (e) {
      console.warn("Failed to load chess board model", e);
      board = new THREE.Group();
      const light = new THREE.MeshStandardMaterial({ color: 0xf0d9b5 });
      const dark = new THREE.MeshStandardMaterial({ color: 0xb58863 });
      for (let i = 0; i < 64; i++) {
        const { x, z } = cellPosition(i);
        const square = new THREE.Mesh(
          new THREE.BoxGeometry(1, 0.2, 1),
          ((i % 8) + Math.floor(i / 8)) % 2 === 0 ? light : dark,
        );
        square.position.set(x, -0.1, z);
        square.receiveShadow = true;
        board.add(square);
      }
    }
    if (this.isDisposed) return;
    this.boardGroup.add(board);
    const bottom = new THREE.Box3().setFromObject(board).min.y;
    this.floor.position.y = bottom - 0.01;
    this.grid.position.y = bottom;
  }

  // --- カメラ ---

  /** 盤が画面に収まる距離に、見る側からカメラを置く */
  private fitCamera() {
    const aspect = this.container.clientWidth / Math.max(1, this.container.clientHeight) || 1;
    const halfFov = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const dir = this.options.compact
      ? new THREE.Vector3(0, 0.93, 0.37 * this.viewer)
      : // 駒の背が高いので、手前の駒が奥のマスを隠しすぎないよう少し上から見る
        new THREE.Vector3(0, 0.86, 0.52 * this.viewer);
    dir.normalize();
    const half = BOARD_HALF + 0.9;
    const distance = Math.max(half / (Math.tan(halfFov) * aspect), half / Math.tan(halfFov));
    const target = new THREE.Vector3(0, 0, 0);
    this.camera.position.copy(target).addScaledVector(dir, distance * 1.05);
    this.camera.lookAt(target);
    if (this.controls) {
      this.controls.target.copy(target);
      this.controls.update();
    }
  }

  public override resize(width: number, height: number) {
    super.resize(width, height);
    this.fitCamera();
  }

  // --- 描く ---

  /** 渡された局面と選択を描く。盤が変わったときだけ駒を作り直す */
  public async update(view: ChessBoardView) {
    const viewerChanged = view.viewer !== this.viewer;
    this.view = view;
    this.viewer = view.viewer;
    if (viewerChanged) this.fitCamera();

    const key = view.board.join(",");
    if (key !== this.drawnKey) {
      const token = ++this.renderToken;
      const pieces: THREE.Object3D[] = [];
      for (let i = 0; i < 64; i++) {
        const val = view.board[i] ?? 0;
        if (val === 0) continue;
        const piece = await this.createPiece(val);
        const { x, z } = cellPosition(i);
        piece.position.set(x, 0, z);
        piece.userData = { index: i };
        pieces.push(piece);
      }
      if (token !== this.renderToken || this.isDisposed) return;
      this.drawnKey = key;
      this.piecesGroup.clear();
      if (pieces.length) this.piecesGroup.add(...pieces);
    }
    this.drawHighlights();
  }

  /** 駒のモデルを読み込み、底を 0・中心を原点にそろえてガラスの材質を付ける（色ごと） */
  private loadModel(val: number): Promise<THREE.Object3D> {
    const type = Math.abs(val);
    const color = Math.sign(val);
    const name = PIECE_MODELS[type] ?? "pawn";
    const cacheKey = `${name}_${color}`;
    let model = this.modelCache.get(cacheKey);
    if (!model) {
      model = this.loader
        .loadAsync(`${MODEL_DIR}/${name}.glb`)
        .then((gltf) => {
          const scene = gltf.scene;
          // 書き出しに混ざった床などを除く
          const extras: THREE.Object3D[] = [];
          scene.traverse((node) => {
            const name = node.name.toLowerCase();
            if (node instanceof THREE.Mesh && (name.includes("floor") || name.includes("plane"))) {
              extras.push(node);
            }
          });
          extras.forEach((node) => node.removeFromParent());
          const group = new THREE.Group();
          const box = new THREE.Box3().setFromObject(scene);
          const center = box.getCenter(new THREE.Vector3());
          scene.position.set(-center.x, -box.min.y, -center.z);
          group.add(scene);

          // 色つきのガラス（白は暖かい色、黒は冷たい色がかかる）
          const glass = new THREE.MeshPhysicalMaterial({
            color: color === 1 ? 0xffffff : 0x000000,
            metalness: 0.1,
            roughness: 0.05,
            transmission: 0.95,
            thickness: 2.0,
            ior: 1.5,
            reflectivity: 0.8,
            transparent: true,
            opacity: 0.7,
            attenuationColor: color === 1 ? 0xfff0d0 : 0x001030,
            attenuationDistance: 0.4,
            clearcoat: 1.0,
            clearcoatRoughness: 0.05,
          });
          group.traverse((node) => {
            if (node instanceof THREE.Mesh) {
              node.material = glass;
              node.castShadow = true;
              node.receiveShadow = true;
            }
          });

          const size = new THREE.Box3().setFromObject(group).getSize(new THREE.Vector3());
          group.scale.setScalar(0.8 / (Math.max(size.x, size.z) || 1));
          // ナイトはモデルの向きが逆。黒は白と向かい合う
          if (name === "knight") group.rotation.y = Math.PI;
          if (color === -1) group.rotation.y += Math.PI;
          return group as THREE.Object3D;
        })
        .catch((e: unknown) => {
          console.warn(`Failed to load chess model: ${name}`, e);
          const mesh = new THREE.Mesh(
            new THREE.CylinderGeometry(0.28, 0.34, 0.3 + type * 0.15),
            new THREE.MeshStandardMaterial({ color: color === 1 ? 0xe0e0e0 : 0x222222 }),
          );
          mesh.position.y = (0.3 + type * 0.15) / 2;
          mesh.castShadow = true;
          const group = new THREE.Group();
          group.add(mesh);
          return group;
        });
      this.modelCache.set(cacheKey, model);
    }
    return model;
  }

  private async createPiece(val: number): Promise<THREE.Object3D> {
    const model = await this.loadModel(val);
    const root = new THREE.Group();
    root.add(model.clone());
    return root;
  }

  /** 選んでいる駒・行けるマス・ヒント・チェックを盤に描く */
  private drawHighlights() {
    this.highlightGroup.clear();
    const view = this.view;
    if (!view) return;

    const flat = (
      geometry: THREE.BufferGeometry,
      index: number,
      color: number,
      opacity: number,
    ) => {
      const { x, z } = cellPosition(index);
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }),
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(x, 0.01, z);
      this.highlightGroup.add(mesh);
    };
    const square = (index: number, color: number, opacity: number) =>
      flat(new THREE.PlaneGeometry(0.96, 0.96), index, color, opacity);

    if (view.check !== null && view.check !== undefined) square(view.check, 0xef4444, 0.55);
    if (view.hint?.from !== undefined) square(view.hint.from, 0x22d3ee, 0.35);
    if (view.hint?.to !== undefined) square(view.hint.to, 0x22d3ee, 0.6);
    if (view.selected !== null && view.selected !== undefined) {
      square(view.selected, 0xfacc15, 0.55);
    }
    for (const t of view.targets ?? []) {
      // 空きマスは点、取れる駒のあるマスは輪
      if (view.board[t]) flat(new THREE.RingGeometry(0.38, 0.47, 32), t, 0x16a34a, 0.85);
      else flat(new THREE.CircleGeometry(0.13, 24), t, 0x16a34a, 0.85);
    }
  }

  // --- クリック ---

  private onClick(event: MouseEvent) {
    // 視点を回すドラッグの終わりはクリックとして扱わない
    const down = this.pointerDown;
    this.pointerDown = null;
    if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > CLICK_SLOP) return;

    this.updateMouse(event);
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const hits = this.raycaster.intersectObjects(
      [...this.piecesGroup.children, ...this.cellMeshes],
      true,
    );
    for (const hit of hits) {
      let obj: THREE.Object3D | null = hit.object;
      while (obj && obj.userData.index === undefined) obj = obj.parent;
      if (obj) {
        this.options.onCell(obj.userData.index as number);
        return;
      }
    }
  }
}
