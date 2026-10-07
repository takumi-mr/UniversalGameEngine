// extensions/mancala/ui/three/MancalaUI.ts
//
// マンカラの 3D の盤（折りたたみ式の木の盤・ガラスのおはじき）。
// 盤とおはじきは拡張機能に同梱したモデル（ui/assets/models/board.glb・pebble.glb）を使い、読み込めなければ簡単な形で代用する。
// 盤の上面が y = 0。ポケット 0〜5 が手前（+z、P1）の左から右、6 が右のストア、7〜12 が奥（P2）の右から左、13 が左のストア。
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { MancalaState, MancalaAction } from "@engine/ext-mancala/rules/MancalaRuleset";
import { BaseThreeUI } from "@engine/sdk/ui/three/BaseThreeUI";
// 拡張機能に同梱するファイル（`?url&no-inline`: ビルダーが base64 で JS に埋め込まず、ファイルのまま出力する）
import BOARD_MODEL from "@engine/ext-mancala/ui/assets/models/board.glb?url&no-inline";
import PEBBLE_MODEL from "@engine/ext-mancala/ui/assets/models/pebble.glb?url&no-inline";

/** ポケット（穴）の形。モデルの穴は楕円体をくり抜いたもので、ここの値はモデルと揃える */
interface Pit {
  index: number;
  isStore: boolean;
  x: number;
  z: number;
  /** 上面での半径（x 方向・z 方向） */
  rx: number;
  rz: number;
  /** 楕円体の中心の高さと、縦の半径（底 = cy - ry） */
  cy: number;
  ry: number;
}

const PIT_R = 0.42;
const STORE_X = 3.62;

function buildPits(): Pit[] {
  const pits: Pit[] = [];
  const pit = (index: number, x: number, z: number): Pit => ({
    index,
    isStore: false,
    x,
    z,
    rx: PIT_R,
    rz: PIT_R,
    cy: 0,
    ry: 0.3,
  });
  const store = (index: number, x: number): Pit => ({
    index,
    isStore: true,
    x,
    z: 0,
    rx: 0.52,
    rz: 1.3,
    cy: -0.02,
    ry: 0.36,
  });
  for (let i = 0; i < 6; i++) pits[i] = pit(i, i - 2.5, 0.8);
  pits[6] = store(6, STORE_X);
  for (let i = 0; i < 6; i++) pits[12 - i] = pit(12 - i, i - 2.5, -0.8);
  pits[13] = store(13, -STORE_X);
  return pits;
}

/** おはじきの色（ガラス） */
const PEBBLE_COLORS = [0x3b82f6, 0x22c55e, 0xef4444, 0xf59e0b, 0xa855f7, 0x14b8a6];
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/** 並べ方を毎回同じにするための決まった値の擬似乱数（0〜1） */
function jitter(seed: number) {
  const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

export class MancalaUI extends BaseThreeUI {
  private onAction: (action: MancalaAction) => void;
  private myPlayerId: string;
  private currentState: MancalaState | null = null;
  private hintPit: number | null = null;

  private pits = buildPits();
  private highlights: THREE.Mesh[] = [];
  /** ポケットごとのおはじき */
  private stonesByPit: THREE.Mesh[][] = Array.from({ length: 14 }, () => []);
  private stonePool: THREE.Mesh[] = [];
  private stonesGroup = new THREE.Group();

  private loader = new GLTFLoader();
  private pebble: { geometry: THREE.BufferGeometry; halfHeight: number } =
    MancalaUI.fallbackPebble();
  private pebbleMaterials = PEBBLE_COLORS.map(
    (color) =>
      new THREE.MeshPhysicalMaterial({
        color,
        roughness: 0.08,
        transmission: 0.85,
        thickness: 0.15,
        ior: 1.5,
        attenuationColor: new THREE.Color(color),
        attenuationDistance: 0.25,
        clearcoat: 1,
        clearcoatRoughness: 0.05,
      }),
  );
  private envTexture: THREE.Texture;

  constructor(
    container: HTMLElement,
    onActionCallback: (action: MancalaAction) => void,
    myPlayerId: string = "",
  ) {
    super(container, {
      fov: 45,
      cameraPosition: [0, 6.2, 5.2],
      background: 0x14110f,
      shadowMap: true,
    });
    this.onAction = onActionCallback;
    this.myPlayerId = myPlayerId;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    if (this.controls) {
      this.controls.maxPolarAngle = Math.PI / 2 - 0.15; // 盤の下からは見ない
      this.controls.minDistance = 4;
      this.controls.maxDistance = 20;
    }

    // 映り込み（ガラスのおはじき・真鍮の金具）用の環境光
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = 0.45;

    this.scene.add(new THREE.HemisphereLight(0xfff4e0, 0x201810, 0.5));
    const sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
    sun.position.set(4, 10, 6);
    sun.castShadow = true;
    sun.shadow.camera.left = -6;
    sun.shadow.camera.right = 6;
    sun.shadow.camera.top = 4;
    sun.shadow.camera.bottom = -4;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun);

    // 盤を置く机
    const table = new THREE.Mesh(
      new THREE.PlaneGeometry(60, 60),
      new THREE.MeshStandardMaterial({ color: 0x2a211b, roughness: 0.9 }),
    );
    table.rotation.x = -Math.PI / 2;
    table.position.y = -0.59;
    table.receiveShadow = true;
    this.scene.add(table);

    this.scene.add(this.stonesGroup);
    this.initHighlights();
    void this.loadModels();

    this.addListener(container, "click", this.onClick.bind(this));
    this.addListener(container, "mousemove", this.onMouseMove.bind(this));
  }

  // --- モデル ---

  private async loadModels() {
    const [board, pebble] = await Promise.allSettled([
      this.loader.loadAsync(BOARD_MODEL),
      this.loader.loadAsync(PEBBLE_MODEL),
    ]);
    if (this.isDisposed) return;

    if (board.status === "fulfilled") {
      board.value.scene.traverse((node) => {
        if (node instanceof THREE.Mesh) {
          node.castShadow = true;
          node.receiveShadow = true;
        }
      });
      this.scene.add(board.value.scene);
    } else {
      console.warn("Failed to load mancala board model", board.reason);
      this.scene.add(this.fallbackBoard());
    }

    if (pebble.status === "fulfilled") {
      let geometry: THREE.BufferGeometry | null = null;
      pebble.value.scene.traverse((node) => {
        if (!geometry && node instanceof THREE.Mesh) geometry = node.geometry;
      });
      if (geometry) {
        const geom = geometry as THREE.BufferGeometry;
        geom.computeBoundingBox();
        const box = geom.boundingBox!;
        // モデルの原点の位置は問わない（バウンディングボックスの中心を原点に寄せる）
        const center = box.getCenter(new THREE.Vector3());
        geom.translate(-center.x, -center.y, -center.z);
        this.pebble.geometry.dispose();
        this.pebble = { geometry: geom, halfHeight: (box.max.y - box.min.y) / 2 };
        for (const stone of this.stonePool) stone.geometry = geom;
        if (this.currentState) this.arrangeAll(this.currentState);
      }
    } else {
      console.warn("Failed to load mancala pebble model", pebble.reason);
    }
  }

  private static fallbackPebble() {
    const geometry = new THREE.SphereGeometry(0.12, 24, 12);
    geometry.scale(1.25, 0.5, 1.25);
    return { geometry, halfHeight: 0.06 };
  }

  /** モデルを読み込めないときの盤（箱 + 暗い穴） */
  private fallbackBoard() {
    const group = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(8.8, 0.55, 3.4),
      new THREE.MeshStandardMaterial({ color: 0x6b3f1d, roughness: 0.6 }),
    );
    body.position.y = -0.276;
    body.receiveShadow = true;
    group.add(body);
    const hole = new THREE.MeshStandardMaterial({ color: 0x2b170a, roughness: 1 });
    for (const pit of this.pits) {
      const disc = new THREE.Mesh(new THREE.CircleGeometry(1, 40), hole);
      disc.scale.set(pit.rx, pit.rz, 1);
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(pit.x, 0.002, pit.z);
      group.add(disc);
    }
    return group;
  }

  // --- 選べるポケットの光 ---

  private initHighlights() {
    for (const pit of this.pits) {
      if (pit.isStore) continue;
      // 当たり判定とうっすら光る面
      const disc = new THREE.Mesh(
        new THREE.CircleGeometry(pit.rx, 40),
        new THREE.MeshBasicMaterial({
          color: 0xfbbf24,
          transparent: true,
          opacity: 0.12,
          depthWrite: false,
        }),
      );
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(pit.x, 0.004, pit.z);
      // 縁の輪
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(pit.rx * 0.98, pit.rx * 1.1, 48),
        new THREE.MeshBasicMaterial({
          color: 0xfbbf24,
          transparent: true,
          opacity: 0.8,
          depthWrite: false,
        }),
      );
      ring.position.z = 0.001;
      disc.add(ring);
      disc.userData = { index: pit.index, ring };
      disc.visible = false;
      this.highlights.push(disc);
      this.scene.add(disc);
    }
  }

  /** 光の色を戻す（ヒントのポケットはヒントの色）。hover なら白っぽく強める */
  private paintHighlight(disc: THREE.Mesh, hover = false) {
    const ring = disc.userData.ring as THREE.Mesh;
    const isHint = disc.userData.index === this.hintPit;
    const color = hover ? 0xffffff : isHint ? 0x22d3ee : 0xfbbf24;
    (disc.material as THREE.MeshBasicMaterial).color.set(color);
    (disc.material as THREE.MeshBasicMaterial).opacity = hover ? 0.28 : isHint ? 0.3 : 0.12;
    (ring.material as THREE.MeshBasicMaterial).color.set(color);
    (ring.material as THREE.MeshBasicMaterial).opacity = hover || isHint ? 1 : 0.7;
  }

  // --- おはじき ---

  private takeStone(): THREE.Mesh {
    let stone = this.stonePool.find((s) => !s.visible);
    if (!stone) {
      const material = this.pebbleMaterials[this.stonePool.length % this.pebbleMaterials.length];
      stone = new THREE.Mesh(this.pebble.geometry, material);
      stone.castShadow = true;
      stone.receiveShadow = true;
      this.stonesGroup.add(stone);
      this.stonePool.push(stone);
    }
    stone.visible = true;
    return stone;
  }

  /** 穴の底（楕円体の内側）の高さ */
  private floorAt(pit: Pit, dx: number, dz: number) {
    const t = 1 - (dx / pit.rx) ** 2 - (dz / pit.rz) ** 2;
    return pit.cy - pit.ry * Math.sqrt(Math.max(t, 0));
  }

  private arrangeStonesInPit(pit: Pit, count: number) {
    for (const stone of this.stonesByPit[pit.index]) stone.visible = false;
    const stones: THREE.Mesh[] = [];
    // 1 段に並べる数。底のくぼみに沿って、段ごとに少しずつ外へ広がる
    const perLayer = pit.isStore ? 10 : 5;
    const h = this.pebble.halfHeight;
    for (let i = 0; i < count; i++) {
      const stone = this.takeStone();
      const layer = Math.floor(i / perLayer);
      const j = i % perLayer;
      const seed = pit.index * 97 + i;
      const spread = Math.min(0.55 + layer * 0.1, 0.75);
      const r = spread * Math.sqrt((j + 0.5) / perLayer);
      const angle = j * GOLDEN_ANGLE + layer * 1.3 + jitter(seed) * 0.4;
      const dx = Math.cos(angle) * r * pit.rx;
      const dz = Math.sin(angle) * r * pit.rz;
      const base = this.floorAt(pit, 0, 0) + layer * h * 1.6;
      const y = Math.max(this.floorAt(pit, dx, dz), base) + h;
      stone.position.set(pit.x + dx, y, pit.z + dz);
      // 穴の斜面に沿って少し傾ける
      const tilt = 0.5 * r;
      stone.rotation.set(
        Math.sin(angle) * tilt,
        jitter(seed + 0.5) * Math.PI * 2,
        -Math.cos(angle) * tilt,
      );
      stones.push(stone);
    }
    this.stonesByPit[pit.index] = stones;
  }

  private arrangeAll(state: MancalaState) {
    for (const pit of this.pits) this.arrangeStonesInPit(pit, state.board[pit.index]);
  }

  // --- 状態 ---

  public renderState(state: MancalaState, hintPit: number | null = null) {
    const prev = this.currentState;
    this.currentState = state;
    this.hintPit = hintPit;

    for (const pit of this.pits) {
      if (!prev || prev.board[pit.index] !== state.board[pit.index]) {
        this.arrangeStonesInPit(pit, state.board[pit.index]);
      }
    }

    const isP1Turn = state.turn === 1;
    for (const disc of this.highlights) {
      const index = disc.userData.index as number;
      const mine = isP1Turn ? index <= 5 : index >= 7 && index <= 12;
      disc.visible = state.status === "PLAYING" && state.board[index] > 0 && mine;
      this.paintHighlight(disc);
    }
  }

  private pickPit(event: MouseEvent): THREE.Mesh | null {
    this.updateMouse(event);
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const hit = this.raycaster.intersectObjects(
      this.highlights.filter((h) => h.visible),
      false,
    )[0];
    return hit ? (hit.object as THREE.Mesh) : null;
  }

  private onMouseMove(event: MouseEvent) {
    if (!this.currentState || this.currentState.status !== "PLAYING") return;

    // 自分のターンでない場合は何もしない
    const isMyTurn = this.currentState.players?.[this.currentState.turn] === this.myPlayerId;
    if (!isMyTurn) {
      this.container.style.cursor = "default";
      return;
    }

    const hit = this.pickPit(event);
    for (const disc of this.highlights) this.paintHighlight(disc, disc === hit);
    this.container.style.cursor = hit ? "pointer" : "default";
  }

  private onClick(event: MouseEvent) {
    if (!this.currentState || this.currentState.status !== "PLAYING") return;

    const hit = this.pickPit(event);
    if (hit) {
      const currentPlayerId = this.currentState.players?.[this.currentState.turn] || "player1";
      this.onAction({
        type: "SOW",
        pitIndex: hit.userData.index as number,
        playerId: currentPlayerId,
      });
    }
  }

  public override dispose() {
    // おはじきは同じジオメトリ・マテリアルを共有しているので、基底の traverse で二重に破棄しないよう先に外す
    this.scene.remove(this.stonesGroup);
    this.pebble.geometry.dispose();
    this.pebbleMaterials.forEach((m) => m.dispose());
    this.envTexture.dispose();
    super.dispose();
  }
}
