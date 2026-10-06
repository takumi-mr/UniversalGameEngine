// extensions/shogi/ui/three/Shogi3DUI.ts
//
// 将棋の 3D の盤（足付きの榧の盤・柘植の駒・駒台）。将棋と詰将棋の画面が共用する。
// 何を描くか（盤・持ち駒・選んでいる駒・行けるマス・ヒント・どちら側から見るか）は画面が ShogiBoardView で渡し、
// クリックは onCell / onHand で返す。ルールの判定はしない（行けるマスも画面が合法手から計算して渡す）。
//
// 盤の index = 段 × 9 + 列（列 0 が 9 筋、段 0 が一段目）。駒は 1 歩 2 香 3 桂 4 銀 5 金 6 角 7 飛 8 玉、
// 9〜14 が成駒（と・杏・圭・全・馬・龍）。先手が正、後手が負。盤の中心が原点で、先手は +z 側に座る。
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { BaseThreeUI } from "@engine/sdk/ui/three/BaseThreeUI";

export type ShogiSide = 1 | -1;

/** 持ち駒の枚数。駒の番号（1〜7）→ 枚数（将棋は Record、詰将棋は配列） */
export type HandCounts = Readonly<Record<number, number>> | readonly number[];

export interface ShogiBoardView {
  board: readonly number[];
  hands: { 1: HandCounts; "-1": HandCounts };
  /** 駒台に持ち駒を並べるか（詰将棋の玉方は「残り全部」なので並べない） */
  showHands?: { 1: boolean; "-1": boolean };
  /** どちら側から見るか（後手で指す人は -1） */
  viewer: ShogiSide;
  /** 選んでいる駒。盤上の駒なら from、持ち駒なら side と piece */
  selected?: { from?: number; side?: ShogiSide; piece?: number } | null;
  /** 選んでいる駒が行けるマス */
  targets?: readonly number[];
  /** おすすめの手（ヒント・ヘルプ）。持ち駒を打つ手は piece と to */
  hint?: { from?: number; to?: number; piece?: number; side?: ShogiSide } | null;
  /** 直前の手の行き先 */
  lastTo?: number;
}

export interface Shogi3DUIOptions {
  onCell: (index: number) => void;
  onHand: (side: ShogiSide, piece: number) => void;
  /** ヘルプの図解など: 真上寄りの固定のカメラにして、視点を回せないようにする */
  compact?: boolean;
}

const MODEL_DIR = "/assets/games/shogi/models";
// モデルは Blender の単位（王将の幅 ≈ 0.84）。大きさの比は実物どおり王 > 飛角 > 金銀 > 桂 > 香 > 歩
const PIECE_SCALE = 0.9;
const FLIP_DURATION_MS = 450;
const FLIP_LIFT = 0.35;
/** ドラッグ（視点を回す）とクリックを分ける動きの大きさ（px） */
const CLICK_SLOP = 6;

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
  if (base !== undefined) return { file: BASE_MODELS[base]!, promoted: true };
  return { file: BASE_MODELS[type]!, promoted: false };
}

const handCount = (hand: HandCounts | undefined, piece: number) =>
  (hand as Record<number, number> | undefined)?.[piece] ?? 0;

// 駒台: 盤の右手前（先手）と左奥（後手）。駒台の中では持ち主の側が +z
const KOMADAI = { x: 7.1, z: 2.6, width: 3.0, depth: 3.5, top: -0.3 };
/** 駒台に並べる順（奥から 飛 → 角 → 金 → 銀 → 桂 → 香 → 歩） */
const HAND_ORDER = [7, 6, 5, 4, 3, 2, 1];
/** 駒台に駒 1 枚を置く升の大きさ（王将より少し大きい）と、並べられる範囲 */
const HAND_CELL = { width: 0.74, depth: 0.86 };
const HAND_AREA = { width: KOMADAI.width - 0.2, depth: KOMADAI.depth - 0.2 };

/**
 * n 枚を重ねずに並べる列数と縮尺。升目に左上から詰めて並べ、駒台に入りきらなければ駒を小さくする
 * （持ち駒が 10 枚を超えるような局面でもはみ出さない）
 */
function handGrid(n: number): { cols: number; rows: number; scale: number } {
  for (let scale = 1; scale > 0.3; scale -= 0.05) {
    const cols = Math.max(1, Math.floor(HAND_AREA.width / (HAND_CELL.width * scale)));
    const rows = Math.ceil(n / cols);
    if (rows * HAND_CELL.depth * scale <= HAND_AREA.depth) return { cols, rows, scale };
  }
  const scale = 0.3;
  const cols = Math.floor(HAND_AREA.width / (HAND_CELL.width * scale));
  return { cols, rows: Math.ceil(n / cols), scale };
}

const FILE_LABELS = ["９", "８", "７", "６", "５", "４", "３", "２", "１"];
const RANK_LABELS = ["一", "二", "三", "四", "五", "六", "七", "八", "九"];

interface LoadedModel {
  object: THREE.Object3D;
  /** 厚みの半分。駒を盤に載せる高さで、裏返す回転の中心 */
  halfHeight: number;
}

const cellPosition = (index: number) => ({ x: (index % 9) - 4, z: Math.floor(index / 9) - 4 });

export class Shogi3DUI extends BaseThreeUI {
  private options: Shogi3DUIOptions;

  private boardGroup = new THREE.Group();
  private piecesGroup = new THREE.Group();
  private handsGroup = new THREE.Group();
  private highlightGroup = new THREE.Group();
  private labelGroup = new THREE.Group();
  private floor!: THREE.Mesh;
  private grid!: THREE.GridHelper;
  private cellMeshes: THREE.Mesh[] = [];
  private woodMaterial: THREE.Material = new THREE.MeshStandardMaterial({
    color: 0xd9a35c,
    roughness: 0.6,
  });

  private loader = new GLTFLoader();
  private modelCache = new Map<string, Promise<LoadedModel>>();

  private view: ShogiBoardView | null = null;
  /** 盤と持ち駒を描き直すかの判定に使う、直前に描いたもの */
  private drawnKey = "";
  private drawnBoard: readonly number[] | null = null;
  private renderToken = 0;
  private viewer: ShogiSide = 1;

  /** 成った駒を裏返している最中のもの */
  private flips: { flipper: THREE.Object3D; baseY: number; start: number }[] = [];
  /** 裏返しを始めたマスと駒・時刻。局面を描き直しても動きを途中から続けるために覚えておく */
  private flipStarts = new Map<number, { val: number; start: number }>();

  private pointerDown: { x: number; y: number } | null = null;

  constructor(container: HTMLElement, options: Shogi3DUIOptions) {
    super(container, {
      fov: 50,
      cameraPosition: [0, 12, 10],
      background: 0x050505,
      shadowMap: true,
      orbitControls: !options.compact,
    });
    this.options = options;
    this.scene.fog = new THREE.Fog(0x050505, 30, 70);

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.4));
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x000000, 0.8));

    const dirLight = new THREE.DirectionalLight(0xffffff, 1.5);
    dirLight.position.set(5, 12, 8);
    dirLight.castShadow = true;
    // 盤（約 10 × 10）・駒台と脚の影が切れないように影の範囲を広げる
    dirLight.shadow.camera.left = -12;
    dirLight.shadow.camera.right = 12;
    dirLight.shadow.camera.top = 12;
    dirLight.shadow.camera.bottom = -12;
    dirLight.shadow.mapSize.set(2048, 2048);
    this.scene.add(dirLight);

    const backLight = new THREE.DirectionalLight(0xffffff, 0.8);
    backLight.position.set(-5, 5, -5);
    this.scene.add(backLight);

    this.scene.add(
      this.boardGroup,
      this.piecesGroup,
      this.handsGroup,
      this.highlightGroup,
      this.labelGroup,
    );

    this.initEnvironment();
    this.initBoard();
    this.initLabels();
    this.fitCamera();

    const canvas = this.renderer.domElement;
    this.addListener(canvas, "pointerdown", (e) => {
      this.pointerDown = { x: e.clientX, y: e.clientY };
    });
    this.addListener(canvas, "click", (e) => this.onClick(e));
  }

  // --- 盤・駒台・床 ---

  private initEnvironment() {
    this.floor = new THREE.Mesh(
      new THREE.PlaneGeometry(100, 100),
      new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.8, metalness: 0.2 }),
    );
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = -4.11;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);

    this.grid = new THREE.GridHelper(60, 60, 0x444444, 0x222222);
    this.grid.position.y = -4.1;
    this.scene.add(this.grid);
  }

  private initBoard() {
    // マスはクリックの当たり判定だけに使い、見た目は盤のモデル（盤面の高さ 0）が受け持つ
    const cellMat = new THREE.MeshBasicMaterial({ visible: false });
    const cellGeom = new THREE.BoxGeometry(1, 0.1, 1);
    for (let i = 0; i < 81; i++) {
      const { x, z } = cellPosition(i);
      const square = new THREE.Mesh(cellGeom, cellMat);
      square.position.set(x, -0.05, z);
      square.userData = { index: i };
      this.boardGroup.add(square);
      this.cellMeshes[i] = square;
    }
    void this.loadBoardModel();
  }

  /** 足付きの榧の盤（線・星・くちなしの脚）。読み込めなければ平らな板で代用する */
  private async loadBoardModel() {
    let board: THREE.Object3D;
    try {
      const gltf = await this.loader.loadAsync(`${MODEL_DIR}/board.glb`);
      board = gltf.scene;
      board.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        node.castShadow = true;
        node.receiveShadow = true;
        const material = node.material as THREE.Material;
        // 駒台も盤と同じ榧で作る
        if (material.name === "kaya") this.woodMaterial = material;
      });
    } catch (e) {
      console.warn("Failed to load shogi board model", e);
      board = new THREE.Mesh(new THREE.BoxGeometry(9.7, 0.4, 10.1), this.woodMaterial);
      board.position.y = -0.2;
      board.receiveShadow = true;
    }
    if (this.isDisposed) return;
    this.boardGroup.add(board);
    // 床と格子を盤の脚の下へ
    const bottom = new THREE.Box3().setFromObject(board).min.y;
    this.floor.position.y = bottom - 0.01;
    this.grid.position.y = bottom;
    this.buildKomadai();
  }

  /** 駒台（天板と 4 本の脚）を両側に置く */
  private buildKomadai() {
    const floorY = this.floor.position.y;
    for (const side of [1, -1] as const) {
      const stand = new THREE.Group();
      const top = new THREE.Mesh(
        new THREE.BoxGeometry(KOMADAI.width, 0.3, KOMADAI.depth),
        this.woodMaterial,
      );
      top.position.y = KOMADAI.top - 0.15;
      top.castShadow = true;
      top.receiveShadow = true;
      stand.add(top);
      const legHeight = KOMADAI.top - 0.3 - floorY;
      for (const [lx, lz] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ] as const) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.22, legHeight, 0.22), this.woodMaterial);
        leg.position.set(
          lx * (KOMADAI.width / 2 - 0.3),
          floorY + legHeight / 2,
          lz * (KOMADAI.depth / 2 - 0.3),
        );
        leg.castShadow = true;
        stand.add(leg);
      }
      stand.position.set(side * KOMADAI.x, 0, side * KOMADAI.z);
      stand.rotation.y = side === 1 ? 0 : Math.PI;
      this.boardGroup.add(stand);
    }
  }

  /** 盤の縁の筋（９〜１）と段（一〜九）。見る側から読める向きに置く */
  private initLabels() {
    const makeLabel = (text: string) => {
      const canvas = document.createElement("canvas");
      canvas.width = 64;
      canvas.height = 64;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#2a1a0a";
        ctx.font = "bold 46px serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(text, 32, 34);
      }
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(0.3, 0.3),
        new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }),
      );
      mesh.rotation.x = -Math.PI / 2;
      return mesh;
    };
    FILE_LABELS.forEach((label, col) => {
      const mesh = makeLabel(label);
      mesh.position.set(col - 4, 0.004, -4.68);
      this.labelGroup.add(mesh);
    });
    RANK_LABELS.forEach((label, row) => {
      const mesh = makeLabel(label);
      mesh.position.set(4.68, 0.004, row - 4);
      this.labelGroup.add(mesh);
    });
  }

  /** 見る側に合わせて文字を回す */
  private orientLabels() {
    for (const label of this.labelGroup.children) {
      label.rotation.z = this.viewer === 1 ? 0 : Math.PI;
    }
  }

  // --- カメラ ---

  /** 盤と両側の駒台が画面に収まる距離に、見る側からカメラを置く */
  private fitCamera() {
    const aspect = this.container.clientWidth / Math.max(1, this.container.clientHeight) || 1;
    const halfFov = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const dir = this.options.compact
      ? new THREE.Vector3(0, 0.93, 0.37 * this.viewer)
      : new THREE.Vector3(0, 0.78, 0.62 * this.viewer);
    dir.normalize();
    // 手前の駒台は遠近で大きく見えるので、横幅には余裕を持たせる
    const halfWidth = KOMADAI.x + KOMADAI.width / 2 + 1.6;
    const halfDepth = 6.2;
    const distance = Math.max(
      halfWidth / (Math.tan(halfFov) * aspect),
      halfDepth / Math.tan(halfFov),
    );
    const target = new THREE.Vector3(0, -0.4, 0);
    this.camera.position.copy(target).addScaledVector(dir, distance * 1.08);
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

  /** 渡された局面と選択を描く。盤と持ち駒が変わったときだけ駒を作り直す */
  public async update(view: ShogiBoardView) {
    const viewerChanged = view.viewer !== this.viewer;
    this.view = view;
    this.viewer = view.viewer;
    if (viewerChanged) {
      this.fitCamera();
      this.orientLabels();
    }

    const key = JSON.stringify([view.board, view.hands, view.showHands]);
    if (key !== this.drawnKey) {
      const token = ++this.renderToken;
      const built = await this.buildPieces(view);
      if (token !== this.renderToken || this.isDisposed) return;
      this.drawnKey = key;
      this.piecesGroup.clear();
      this.handsGroup.clear();
      if (built.pieces.length) this.piecesGroup.add(...built.pieces);
      if (built.hands.length) this.handsGroup.add(...built.hands);
    }
    this.drawHighlights();
  }

  private async buildPieces(view: ShogiBoardView) {
    const promotedNow = this.findPromotedSquares(this.drawnBoard, view.board);
    this.drawnBoard = view.board;

    // 相手がすぐ指して描き直しても、同じマスの同じ駒なら裏返しを続きから動かす
    const now = performance.now();
    const flipStarts = new Map<number, { val: number; start: number }>();
    for (const i of promotedNow) flipStarts.set(i, { val: view.board[i]!, start: now });
    for (const [i, flip] of this.flipStarts) {
      if (!flipStarts.has(i) && view.board[i] === flip.val && now - flip.start < FLIP_DURATION_MS) {
        flipStarts.set(i, flip);
      }
    }
    this.flipStarts = flipStarts;
    this.flips = [];

    const pieces: THREE.Object3D[] = [];
    for (let i = 0; i < 81; i++) {
      const val = view.board[i] ?? 0;
      if (val === 0) continue;
      const piece = await this.createPiece(val, flipStarts.get(i)?.start);
      const { x, z } = cellPosition(i);
      piece.position.set(x, 0, z);
      piece.userData = { index: i };
      pieces.push(piece);
    }

    const hands: THREE.Object3D[] = [];
    for (const side of [1, -1] as const) {
      const key = side === 1 ? 1 : "-1";
      if (view.showHands && !view.showHands[key]) continue;
      const hand = view.hands[key];
      const kinds = HAND_ORDER.map((piece) => ({ piece, count: handCount(hand, piece) }));
      const order = kinds.flatMap(({ piece, count }) =>
        Array<number>(Math.max(0, count)).fill(piece),
      );
      const { cols, rows, scale } = handGrid(order.length);
      for (let i = 0; i < order.length; i++) {
        const type = order[i]!;
        const row = Math.floor(i / cols);
        const inRow = Math.min(cols, order.length - row * cols);
        // 駒台の中の位置（持ち主から見て奥が -z）。各段は中央にそろえる
        const lx = ((i % cols) - (inRow - 1) / 2) * HAND_CELL.width * scale;
        const lz = (row - (rows - 1) / 2) * HAND_CELL.depth * scale;
        const piece = await this.createPiece(type * side);
        piece.scale.setScalar(scale);
        piece.position.set(side * (KOMADAI.x + lx), KOMADAI.top, side * (KOMADAI.z + lz));
        piece.userData = { hand: side, piece: type, top: order[i + 1] !== type, scale };
        hands.push(piece);
      }
    }
    return { pieces, hands };
  }

  /** 直前の局面から成った駒のマスを探す（成駒は成ることでしか増えない） */
  private findPromotedSquares(prev: readonly number[] | null, next: readonly number[]) {
    const squares = new Set<number>();
    if (!prev) return squares;
    const count = (board: readonly number[], val: number) => board.filter((v) => v === val).length;
    next.forEach((val, i) => {
      if (pieceModel(val).promoted && prev[i] !== val && count(next, val) > count(prev, val)) {
        squares.add(i);
      }
    });
    return squares;
  }

  /** 駒のモデル（表に生駒、裏に成駒の字）を読み込み、中心を原点にそろえる */
  private loadModel(file: string): Promise<LoadedModel> {
    let model = this.modelCache.get(file);
    if (!model) {
      model = this.loader
        .loadAsync(`${MODEL_DIR}/${file}.glb`)
        .then((gltf) => {
          // 材質はモデル（木目 + 墨 / 朱の文字）のものをそのまま使う。
          // 材質ごとにメッシュが分かれて親の変換を持つので、シーンごと扱う
          const object = gltf.scene;
          object.traverse((node) => {
            if (node instanceof THREE.Mesh) {
              node.castShadow = true;
              node.receiveShadow = true;
            }
          });
          object.scale.setScalar(PIECE_SCALE);
          const box = new THREE.Box3().setFromObject(object);
          object.position.sub(box.getCenter(new THREE.Vector3()));
          return { object, halfHeight: (box.max.y - box.min.y) / 2 };
        })
        .catch((e: unknown) => {
          console.warn(`Failed to load shogi model: ${file}`, e);
          const mesh = new THREE.Mesh(
            new THREE.BoxGeometry(0.7, 0.15, 0.85),
            new THREE.MeshStandardMaterial({ color: 0xebcb8b, roughness: 0.55 }),
          );
          mesh.castShadow = true;
          return { object: mesh, halfHeight: 0.075 };
        });
      this.modelCache.set(file, model);
    }
    return model;
  }

  /**
   * 駒を 1 枚作る。成駒は駒の縦の軸で裏返す（実物と同じく裏面に成駒の字がある）。
   * 後手は向きを反転する。flipStart があれば、その時刻から裏返す動きをつける
   */
  private async createPiece(val: number, flipStart?: number): Promise<THREE.Object3D> {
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

  /** 選んでいる駒・行けるマス・ヒント・直前の手を盤と駒台に描く */
  private drawHighlights() {
    this.highlightGroup.clear();
    const view = this.view;
    if (!view) return;

    const flat = (geometry: THREE.BufferGeometry, color: number, opacity: number) => {
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }),
      );
      mesh.rotation.x = -Math.PI / 2;
      this.highlightGroup.add(mesh);
      return mesh;
    };
    const square = (index: number, color: number, opacity: number) => {
      const { x, z } = cellPosition(index);
      flat(new THREE.PlaneGeometry(0.92, 0.92), color, opacity).position.set(x, 0.008, z);
    };
    const dot = (index: number) => {
      const { x, z } = cellPosition(index);
      // 駒のあるマス（取れる駒）でも見えるよう、駒の上に浮かせる
      flat(new THREE.CircleGeometry(0.13, 24), 0x16a34a, 0.85).position.set(
        x,
        view.board[index] ? 0.32 : 0.012,
        z,
      );
    };
    /** 駒台の上の、ある種類の持ち駒の置き場所を光らせる */
    const handSlot = (side: ShogiSide, piece: number, color: number, opacity: number) => {
      for (const obj of this.handsGroup.children) {
        const data = obj.userData as { hand: ShogiSide; piece: number; scale: number };
        if (data.hand !== side || data.piece !== piece) continue;
        const size = new THREE.PlaneGeometry(
          HAND_CELL.width * data.scale * 0.94,
          HAND_CELL.depth * data.scale * 0.94,
        );
        flat(size, color, opacity).position.set(
          obj.position.x,
          KOMADAI.top + 0.004,
          obj.position.z,
        );
      }
    };

    if (view.lastTo !== undefined) square(view.lastTo, 0xf59e0b, 0.25);
    const hint = view.hint;
    if (hint) {
      if (hint.from !== undefined) square(hint.from, 0x22d3ee, 0.35);
      else if (hint.piece !== undefined) handSlot(hint.side ?? 1, hint.piece, 0x22d3ee, 0.45);
      if (hint.to !== undefined) square(hint.to, 0x22d3ee, 0.6);
    }
    const sel = view.selected;
    if (sel?.from !== undefined) square(sel.from, 0xfacc15, 0.55);
    if (sel?.piece !== undefined) handSlot(sel.side ?? 1, sel.piece, 0xfacc15, 0.55);
    for (const t of view.targets ?? []) dot(t);

    // 選んでいる持ち駒は、その種類の最後の 1 枚を持ち上げる
    for (const obj of this.handsGroup.children) {
      const data = obj.userData as { hand: ShogiSide; piece: number; top: boolean };
      const lifted = !!sel && data.top && sel.piece === data.piece && (sel.side ?? 1) === data.hand;
      obj.position.y = KOMADAI.top + (lifted ? 0.25 : 0);
    }
  }

  // --- 毎フレーム ---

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

  // --- クリック ---

  private onClick(event: MouseEvent) {
    // 視点を回すドラッグの終わりはクリックとして扱わない
    const down = this.pointerDown;
    this.pointerDown = null;
    if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > CLICK_SLOP) return;

    this.updateMouse(event);
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const hits = this.raycaster.intersectObjects(
      [...this.handsGroup.children, ...this.piecesGroup.children, ...this.cellMeshes],
      true,
    );
    for (const hit of hits) {
      let obj: THREE.Object3D | null = hit.object;
      while (obj && obj.userData.index === undefined && obj.userData.hand === undefined) {
        obj = obj.parent;
      }
      if (!obj) continue;
      const data = obj.userData as { index?: number; hand?: ShogiSide; piece?: number };
      if (data.hand !== undefined && data.piece !== undefined) {
        this.options.onHand(data.hand, data.piece);
      } else if (data.index !== undefined) {
        this.options.onCell(data.index);
      }
      return;
    }
  }
}
