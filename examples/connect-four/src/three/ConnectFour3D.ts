// 四目並べの 3D の盤（Three.js）。盤と石は Blender で作ったモデル（assets/models/*.glb）を読み込む。
// 何を描くかは画面（Board.vue）が ConnectFourView で渡し、列のクリックを onColumn で返す。
// ルールの判定はしない（置ける列は画面が合法手から決めて playableColumns で渡す）。
//
// 座標: 盤の中心が原点。x が右、y が上、手前が +z。列 col の中心は x = col - 3、
// 行 row（0 = いちばん上）の中心は y = 2.5 - row。石は盤の厚みの真ん中（z = 0）に入る。
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { BaseThreeUI } from "@takumi-mr/uge-sdk/ui/three/BaseThreeUI";
// 拡張機能に同梱するファイル（`?url&no-inline`: ビルダーが base64 で JS に埋め込まず、ファイルのまま出力する）
import BOARD_MODEL from "../assets/models/board.glb?url&no-inline";
import DISC_MODEL from "../assets/models/disc.glb?url&no-inline";
import { COLUMNS, ROWS, type Cell, type Seat } from "../rules";
import { DROP_START_ABOVE, fallMs } from "../fall";

export interface ConnectFourView {
  board: Cell[][];
  lastMove?: { row: number; col: number };
  /** 並んだ石（光らせる） */
  winning: { row: number; col: number }[];
  /** 置ける列（マウスを乗せると薄い石を出す）。手番でなければ空 */
  playableColumns: number[];
  /** 自分の席（薄い石の色）。観戦者は undefined */
  mySeat?: Seat;
}

export interface ConnectFourUIOptions {
  onColumn: (col: number) => void;
}

const COLORS: Record<Seat, number> = { "1": 0xdc2626, "2": 0xfacc15 };
/** 盤の足の底（board.glb の一番下）の高さ */
const FLOOR_Y = -4.15;
/** ドラッグ（視点を回す）とクリックを見分ける、押してから離すまでの動きの許容（px） */
const CLICK_SLOP = 6;
/** 着地のときの小さな跳ね返り（ms と高さ） */
const BOUNCE_MS = 140;
const BOUNCE_HEIGHT = 0.12;

const xOf = (col: number) => col - (COLUMNS - 1) / 2;
const yOf = (row: number) => (ROWS - 1) / 2 - row;

interface Falling {
  mesh: THREE.Mesh;
  row: number;
  started: number;
}

export class ConnectFour3D extends BaseThreeUI {
  private options: ConnectFourUIOptions;
  private view: ConnectFourView | null = null;
  private discGeometry: THREE.BufferGeometry | null = null;
  private materials: Record<Seat, THREE.MeshStandardMaterial>;
  private glowMaterials: Record<Seat, THREE.MeshStandardMaterial>;
  /** 描いている石（"row,col" → mesh） */
  private discs = new Map<string, THREE.Mesh>();
  private falling: Falling[] = [];
  private ghost: THREE.Mesh | null = null;
  private hoverCol: number | null = null;
  private columnHits: THREE.Mesh[] = [];
  private pressedAt: { x: number; y: number } | null = null;
  /** 最初の描画では落とさない（途中から開いた部屋・リプレイで全部が降ってこないように） */
  private firstRender = true;

  constructor(container: HTMLElement, options: ConnectFourUIOptions) {
    super(container, {
      fov: 40,
      cameraPosition: [0, 1.2, 14],
      background: 0x1e293b,
      shadowMap: true,
      pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
    });
    this.options = options;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // 視点は正面から少しだけ回せる（裏に回ると石が反転して見づらいので）
    if (this.controls) {
      this.controls.target.set(0, 0, 0);
      this.controls.enablePan = false;
      this.controls.minDistance = 9;
      this.controls.maxDistance = 20;
      this.controls.minAzimuthAngle = -Math.PI / 4;
      this.controls.maxAzimuthAngle = Math.PI / 4;
      this.controls.minPolarAngle = Math.PI / 3;
      this.controls.maxPolarAngle = Math.PI / 2;
    }

    this.materials = {
      "1": new THREE.MeshStandardMaterial({ color: COLORS["1"], roughness: 0.35 }),
      "2": new THREE.MeshStandardMaterial({ color: COLORS["2"], roughness: 0.35 }),
    };
    this.glowMaterials = {
      "1": this.materials["1"].clone(),
      "2": this.materials["2"].clone(),
    };

    this.buildLights();
    this.buildFloor();
    this.buildColumnHits();
    this.addListener(this.renderer.domElement, "pointerdown", (e) => {
      this.pressedAt = { x: e.clientX, y: e.clientY };
    });
    this.addListener(this.renderer.domElement, "pointerup", (e) => this.onPointerUp(e));
    this.addListener(this.renderer.domElement, "pointermove", (e) => this.onPointerMove(e));
    this.addListener(this.renderer.domElement, "pointerleave", () => this.setHover(null));

    void this.loadModels();
  }

  /** 画面から描く内容を受け取る */
  public update(view: ConnectFourView) {
    this.view = view;
    if (this.discGeometry) this.syncDiscs();
    this.updateGhost();
  }

  // --- 組み立て ---

  private buildLights() {
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 1.1));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(4, 9, 10);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8 });
    this.scene.add(sun);
  }

  private buildFloor() {
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(14, 48),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.9 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = FLOOR_Y;
    floor.receiveShadow = true;
    this.scene.add(floor);
  }

  /** 列ごとの見えない当たり判定（盤の手前から奥まで、上に少しはみ出す） */
  private buildColumnHits() {
    const geometry = new THREE.BoxGeometry(1, ROWS + 2, 1.2);
    const material = new THREE.MeshBasicMaterial({ visible: false });
    for (let col = 0; col < COLUMNS; col++) {
      const hit = new THREE.Mesh(geometry, material);
      hit.position.set(xOf(col), 0.8, 0);
      hit.userData.col = col;
      this.columnHits.push(hit);
      this.scene.add(hit);
    }
  }

  private async loadModels() {
    const loader = new GLTFLoader();
    const [board, disc] = await Promise.all([
      loader.loadAsync(BOARD_MODEL),
      loader.loadAsync(DISC_MODEL),
    ]);
    if (this.isDisposed) return;
    board.scene.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.castShadow = true;
        object.receiveShadow = true;
      }
    });
    this.scene.add(board.scene);
    // 石は形（geometry）だけを使い、色は席ごとの material で付ける
    disc.scene.traverse((object) => {
      if (object instanceof THREE.Mesh && !this.discGeometry) this.discGeometry = object.geometry;
    });
    if (this.view) this.update(this.view);
  }

  // --- 石 ---

  private newDisc(seat: Seat) {
    const mesh = new THREE.Mesh(this.discGeometry!, this.materials[seat]);
    mesh.castShadow = true;
    mesh.userData.seat = seat;
    return mesh;
  }

  /** 盤の状態と描いている石を合わせる。直前の手の石は上から落とす */
  private syncDiscs() {
    const view = this.view!;
    const seen = new Set<string>();
    for (let row = 0; row < ROWS; row++) {
      for (let col = 0; col < COLUMNS; col++) {
        const seat = view.board[row]?.[col] ?? null;
        const key = `${row},${col}`;
        const existing = this.discs.get(key);
        if (!seat) continue;
        seen.add(key);
        if (existing && existing.userData.seat === seat) continue;
        if (existing) this.removeDisc(key, existing);
        const mesh = this.newDisc(seat);
        mesh.position.set(xOf(col), yOf(row), 0);
        const isLast = view.lastMove?.row === row && view.lastMove?.col === col;
        if (isLast && !this.firstRender) {
          mesh.position.y = yOf(0) + DROP_START_ABOVE;
          this.falling.push({ mesh, row, started: performance.now() });
        }
        this.discs.set(key, mesh);
        this.scene.add(mesh);
      }
    }
    // 消えた石（一手戻す・新しい対局）
    for (const [key, mesh] of this.discs) if (!seen.has(key)) this.removeDisc(key, mesh);
    // 並んだ石を光らせる
    const winning = new Set(view.winning.map((c) => `${c.row},${c.col}`));
    for (const [key, mesh] of this.discs) {
      const seat = mesh.userData.seat as Seat;
      mesh.material = winning.has(key) ? this.glowMaterials[seat] : this.materials[seat];
    }
    this.firstRender = false;
  }

  private removeDisc(key: string, mesh: THREE.Mesh) {
    this.scene.remove(mesh);
    this.discs.delete(key);
    this.falling = this.falling.filter((f) => f.mesh !== mesh);
  }

  // --- 薄い石（置ける列にマウスを乗せたとき） ---

  private setHover(col: number | null) {
    if (col === this.hoverCol) return;
    this.hoverCol = col;
    this.renderer.domElement.style.cursor = col === null ? "default" : "pointer";
    this.updateGhost();
  }

  private updateGhost() {
    const view = this.view;
    const col = this.hoverCol;
    const show =
      !!view?.mySeat && col !== null && view.playableColumns.includes(col) && !!this.discGeometry;
    if (!show) {
      if (this.ghost) this.ghost.visible = false;
      return;
    }
    if (!this.ghost) {
      this.ghost = new THREE.Mesh(
        this.discGeometry!,
        new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.45, roughness: 0.4 }),
      );
      this.scene.add(this.ghost);
    }
    (this.ghost.material as THREE.MeshStandardMaterial).color.setHex(COLORS[view.mySeat!]);
    this.ghost.position.set(xOf(col), yOf(0) + DROP_START_ABOVE, 0);
    this.ghost.visible = true;
  }

  // --- 操作 ---

  private columnAt(event: PointerEvent): number | null {
    this.updateMouse(event);
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const hit = this.raycaster.intersectObjects(this.columnHits, false)[0];
    return hit ? (hit.object.userData.col as number) : null;
  }

  private onPointerMove(event: PointerEvent) {
    const col = this.columnAt(event);
    this.setHover(col !== null && this.view?.playableColumns.includes(col) ? col : null);
  }

  private onPointerUp(event: PointerEvent) {
    const pressed = this.pressedAt;
    this.pressedAt = null;
    // 視点を回したドラッグはクリックにしない
    if (!pressed || Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > CLICK_SLOP) {
      return;
    }
    const col = this.columnAt(event);
    if (col !== null && this.view?.playableColumns.includes(col)) this.options.onColumn(col);
  }

  // --- 毎フレーム ---

  protected override onFrame() {
    const now = performance.now();
    this.falling = this.falling.filter(({ mesh, row, started }) => {
      const duration = fallMs(row);
      const elapsed = now - started;
      const top = yOf(0) + DROP_START_ABOVE;
      const target = yOf(row);
      if (elapsed < duration) {
        // 等加速度で落ちる
        const t = elapsed / duration;
        mesh.position.y = top + (target - top) * t * t;
        return true;
      }
      const after = elapsed - duration;
      if (after < BOUNCE_MS) {
        mesh.position.y = target + BOUNCE_HEIGHT * Math.sin((after / BOUNCE_MS) * Math.PI);
        return true;
      }
      mesh.position.y = target;
      return false;
    });
    // 並んだ石はゆっくり明滅させる
    const glow = 0.25 + 0.2 * Math.sin(now / 250);
    for (const seat of ["1", "2"] as const) {
      this.glowMaterials[seat].emissive.setHex(COLORS[seat]);
      this.glowMaterials[seat].emissiveIntensity = glow;
    }
  }

  public override dispose() {
    // 共有している geometry・material は scene.traverse の dispose で一度ずつ片付く
    super.dispose();
    this.glowMaterials["1"].dispose();
    this.glowMaterials["2"].dispose();
  }
}
