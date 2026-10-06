// extensions/go/ui/three/GoUI.ts
//
// 囲碁の 3D の盤（榧の足付き碁盤・レンズ形の碁石）。盤の大きさ（5〜19 路）が部屋ごとに変わるので、
// 盤は大きさに合わせて組み立て、石だけモデル（stone.glb）を使う。
// 何を描くか（盤・ヒント・どちら側から見るか）は画面が GoBoardView で渡し、交点のクリックを onPoint で返す。
// ルールの判定はしない（打てる点かどうかは画面が合法手で確かめる）。
//
// 盤の index = y × size + x（y = 0 が奥＝白の側）。1 が黒、-1 が白。盤の中心が原点で、黒は +z 側に座る。
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { BaseThreeUI } from "@engine/sdk/ui/three/BaseThreeUI";
// 拡張機能に同梱するファイル（`?url&no-inline`: ビルダーが base64 で JS に埋め込まず、ファイルのまま出力する）
import STONE_MODEL from "@engine/ext-go/ui/assets/models/stone.glb?url&no-inline";
import KAYA_TEXTURE from "@engine/ext-go/ui/assets/textures/kaya.jpg?url&no-inline";

export type GoSide = 1 | -1;

export interface GoBoardView {
  board: readonly number[];
  size: number;
  /** どちら側から見るか（白で打つ人は -1） */
  viewer: GoSide;
  /** おすすめの手（ヒント・ヘルプ）の点 */
  hint?: number | null;
  /** 打てる点（マウスを乗せたときに薄い石を出す）。手番でなければ空 */
  playable?: readonly number[];
  /** 手番の色（薄い石の色） */
  turn?: GoSide;
}

export interface GoUIOptions {
  onPoint: (index: number) => void;
  /** ヘルプの図解など: 真上寄りの固定のカメラにして、視点を回せないようにする */
  compact?: boolean;
}

/** 盤の端の線から盤の縁までの余白（線の間隔 = 1） */
const MARGIN = 0.9;
const BOARD_THICKNESS = 2.6;
const LEG_HEIGHT = 1.8;
const PLACE_MS = 240;
const CLICK_SLOP = 6;

/** 星の位置（線の番号）。19 路・13 路は 4 の線（端から 3）、それより小さい盤は 3 の線（端から 2）と天元 */
function starPoints(size: number): [number, number][] {
  if (size < 7) return size % 2 === 1 ? [[(size - 1) / 2, (size - 1) / 2]] : [];
  const edge = size >= 13 ? 3 : 2;
  const far = size - 1 - edge;
  const mid = (size - 1) / 2;
  const points: [number, number][] = [
    [edge, edge],
    [far, edge],
    [edge, far],
    [far, far],
  ];
  if (size % 2 === 1) {
    points.push([mid, mid]);
    if (size >= 15) points.push([mid, edge], [mid, far], [edge, mid], [far, mid]);
  }
  return points;
}

export class Go3DUI extends BaseThreeUI {
  private options: GoUIOptions;

  private size = 0;
  private boardGroup: THREE.Group | null = null;
  private stonesGroup = new THREE.Group();
  private highlightGroup = new THREE.Group();
  private ghost: THREE.Object3D | null = null;
  private hitBoxes: THREE.Mesh[] = [];
  private floor!: THREE.Mesh;
  private grid!: THREE.GridHelper;

  private loader = new GLTFLoader();
  private stoneModel: Promise<{ geometry: THREE.BufferGeometry; halfHeight: number }> | null = null;
  private blackMaterial = new THREE.MeshPhysicalMaterial({
    color: 0x101112,
    roughness: 0.35,
    clearcoat: 0.4,
    clearcoatRoughness: 0.5,
  });
  private whiteMaterial: THREE.MeshPhysicalMaterial;

  private stones = new Map<number, { mesh: THREE.Mesh; color: number }>();
  private placing: { mesh: THREE.Mesh; start: number; baseY: number }[] = [];
  private view: GoBoardView | null = null;
  private viewer: GoSide = 1;
  private drawn = false;
  private lastPlaced: number | null = null;
  private renderToken = 0;
  private hovered: number | null = null;
  private pointerDown: { x: number; y: number } | null = null;

  constructor(container: HTMLElement, options: GoUIOptions) {
    super(container, {
      fov: 45,
      cameraPosition: [0, 20, 14],
      background: 0x0b0d10,
      shadowMap: true,
      orbitControls: !options.compact,
    });
    this.options = options;
    if (this.controls) this.controls.maxPolarAngle = Math.PI / 2 - 0.1; // 盤の下からは見ない
    this.scene.fog = new THREE.Fog(0x0b0d10, 45, 110);
    this.whiteMaterial = new THREE.MeshPhysicalMaterial({
      map: Go3DUI.shellTexture(),
      roughness: 0.3,
      clearcoat: 0.6,
      clearcoatRoughness: 0.3,
    });

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.45));
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x101010, 0.6));
    const dirLight = new THREE.DirectionalLight(0xffffff, 1.4);
    dirLight.position.set(8, 20, 12);
    dirLight.castShadow = true;
    dirLight.shadow.camera.left = -16;
    dirLight.shadow.camera.right = 16;
    dirLight.shadow.camera.top = 16;
    dirLight.shadow.camera.bottom = -16;
    dirLight.shadow.mapSize.set(2048, 2048);
    dirLight.shadow.bias = -0.0005;
    dirLight.shadow.normalBias = 0.02;
    this.scene.add(dirLight);

    this.floor = new THREE.Mesh(
      new THREE.PlaneGeometry(200, 200),
      new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.85, metalness: 0.1 }),
    );
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = -BOARD_THICKNESS - LEG_HEIGHT;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);
    this.grid = new THREE.GridHelper(100, 50, 0x2c3440, 0x1c222a);
    this.grid.position.y = this.floor.position.y + 0.01;
    this.scene.add(this.grid);

    this.scene.add(this.stonesGroup, this.highlightGroup);

    const canvas = this.renderer.domElement;
    this.addListener(canvas, "pointerdown", (e) => {
      this.pointerDown = { x: e.clientX, y: e.clientY };
    });
    this.addListener(canvas, "click", (e) => this.onClick(e));
    this.addListener(canvas, "pointermove", (e) => this.onPointerMove(e));
    this.addListener(canvas, "pointerleave", () => this.setHover(null));
  }

  /** 蛤（はまぐり）の白石の細い縞 */
  private static shellTexture(): THREE.Texture {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#f2f0ea";
      ctx.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 64; i++) {
        const y = i * 4 + (i % 3);
        ctx.fillStyle = `rgba(190, 180, 160, ${0.08 + (i % 5) * 0.025})`;
        ctx.fillRect(0, y, 256, 1 + (i % 2));
      }
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  // --- 盤 ---

  private pointPosition(index: number) {
    const offset = (this.size - 1) / 2;
    return { px: (index % this.size) - offset, pz: Math.floor(index / this.size) - offset };
  }

  private kayaMaterial(repeatU: number, repeatV: number): THREE.Material {
    const texture = new THREE.TextureLoader().load(KAYA_TEXTURE);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeatU, repeatV);
    return new THREE.MeshStandardMaterial({ map: texture, roughness: 0.5 });
  }

  /** 大きさに合わせて碁盤（盤・線・星・脚・当たり判定）を組み立てる */
  private buildBoard(size: number) {
    if (this.boardGroup) {
      this.scene.remove(this.boardGroup);
      this.boardGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose();
      });
    }
    this.size = size;
    this.stonesGroup.clear();
    this.stones.clear();
    this.placing = [];
    this.drawn = false;
    this.lastPlaced = null;
    const group = new THREE.Group();
    this.boardGroup = group;
    const span = size - 1;
    const width = span + MARGIN * 2;

    // 盤（榧）。上面の木目は盤全体で 1 枚に見えるように大きめに貼る
    const board = new THREE.Mesh(
      new RoundedBoxGeometry(width, BOARD_THICKNESS, width, 4, 0.12),
      this.kayaMaterial(0.9, 0.9),
    );
    board.position.y = -BOARD_THICKNESS / 2;
    board.castShadow = true;
    board.receiveShadow = true;
    group.add(board);

    // 線（漆の黒）と星
    const ink = new THREE.MeshBasicMaterial({ color: 0x1a1208 });
    const line = 0.04;
    for (let i = 0; i < size; i++) {
      const c = i - span / 2;
      // 外周の線は少し太く
      const w = i === 0 || i === span ? line * 1.6 : line;
      const h = new THREE.Mesh(new THREE.BoxGeometry(span + w, 0.004, w), ink);
      h.position.set(0, 0.002, c);
      const v = new THREE.Mesh(new THREE.BoxGeometry(w, 0.004, span + w), ink);
      v.position.set(c, 0.002, 0);
      group.add(h, v);
    }
    for (const [x, y] of starPoints(size)) {
      const star = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.006, 24), ink);
      star.position.set(x - span / 2, 0.003, y - span / 2);
      group.add(star);
    }

    // 脚（くちなしの実の形）
    const profile = [
      [0, 0],
      [0.2, 0],
      [0.34, 0.08],
      [0.47, 0.28],
      [0.5, 0.45],
      [0.44, 0.66],
      [0.3, 0.84],
      [0.2, 0.93],
      [0.24, 1],
      [0, 1],
    ].map(([r, y]) => new THREE.Vector2(r! * 2.4, y! * LEG_HEIGHT));
    const legGeom = new THREE.LatheGeometry(profile, 32);
    const legMat = this.kayaMaterial(1, 1);
    const inset = width / 2 - Math.max(2, width * 0.18);
    for (const [lx, lz] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      const leg = new THREE.Mesh(legGeom, legMat);
      leg.position.set(lx * inset, -BOARD_THICKNESS - LEG_HEIGHT, lz * inset);
      leg.castShadow = true;
      group.add(leg);
    }

    // 当たり判定（交点ごと）
    this.hitBoxes = [];
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const hitGeom = new THREE.BoxGeometry(1, 0.3, 1);
    for (let i = 0; i < size * size; i++) {
      const { px, pz } = this.pointPosition(i);
      const hit = new THREE.Mesh(hitGeom, hitMat);
      hit.position.set(px, 0.1, pz);
      hit.userData = { index: i };
      group.add(hit);
      this.hitBoxes.push(hit);
    }

    this.scene.add(group);
    this.fitCamera();
  }

  // --- カメラ ---

  /** 盤が画面に収まる距離に、見る側からカメラを置く */
  private fitCamera() {
    const aspect = this.container.clientWidth / Math.max(1, this.container.clientHeight) || 1;
    const halfFov = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const dir = this.options.compact
      ? new THREE.Vector3(0, 0.94, 0.34 * this.viewer)
      : new THREE.Vector3(0, 0.84, 0.54 * this.viewer);
    dir.normalize();
    const half = (Math.max(this.size, 5) - 1) / 2 + MARGIN + 0.6;
    const distance = Math.max(half / (Math.tan(halfFov) * aspect), half / Math.tan(halfFov));
    const target = new THREE.Vector3(0, 0, 0);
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

  // --- 石 ---

  private loadStone() {
    if (!this.stoneModel) {
      this.stoneModel = this.loader
        .loadAsync(STONE_MODEL)
        .then((gltf) => {
          let geometry: THREE.BufferGeometry | null = null;
          gltf.scene.traverse((node) => {
            if (!geometry && node instanceof THREE.Mesh) geometry = node.geometry;
          });
          if (!geometry) throw new Error("stone mesh not found");
          const geom = geometry as THREE.BufferGeometry;
          geom.computeBoundingBox();
          const box = geom.boundingBox!;
          return { geometry: geom, halfHeight: (box.max.y - box.min.y) / 2 };
        })
        .catch((e: unknown) => {
          console.warn("Failed to load go stone model", e);
          const geometry = new THREE.SphereGeometry(0.47, 32, 16);
          geometry.scale(1, 0.4, 1);
          return { geometry, halfHeight: 0.19 };
        });
    }
    return this.stoneModel;
  }

  private stoneMesh(
    model: { geometry: THREE.BufferGeometry; halfHeight: number },
    index: number,
    color: number,
  ) {
    const mesh = new THREE.Mesh(
      model.geometry,
      color === 1 ? this.blackMaterial : this.whiteMaterial,
    );
    const { px, pz } = this.pointPosition(index);
    mesh.position.set(px, model.halfHeight, pz);
    // 石ごとに少し回して白石の縞の向きをばらばらにする
    mesh.rotation.y = ((index * 2654435761) % 360) * (Math.PI / 180);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  // --- 描く ---

  public async update(view: GoBoardView) {
    const viewerChanged = view.viewer !== this.viewer;
    this.view = view;
    this.viewer = view.viewer;
    if (view.size !== this.size) this.buildBoard(view.size);
    else if (viewerChanged) this.fitCamera();

    const token = ++this.renderToken;
    const model = await this.loadStone();
    if (token !== this.renderToken || this.isDisposed) return;

    const now = performance.now();
    const added: number[] = [];
    for (let i = 0; i < view.size * view.size; i++) {
      const color = view.board[i] ?? 0;
      const stone = this.stones.get(i);
      if (stone && stone.color === color) continue;
      if (stone) {
        this.stonesGroup.remove(stone.mesh);
        this.stones.delete(i);
      }
      if (color === 0) continue;
      const mesh = this.stoneMesh(model, i, color);
      this.stonesGroup.add(mesh);
      this.stones.set(i, { mesh, color });
      added.push(i);
    }
    // 1 手で増える石は 1 つ。それを直前の手として印を付け、少し上から置く
    if (this.drawn && added.length === 1) {
      this.lastPlaced = added[0]!;
      const mesh = this.stones.get(this.lastPlaced)!.mesh;
      this.placing.push({ mesh, start: now, baseY: model.halfHeight });
    } else if (added.length !== 0 || !this.drawn) {
      this.lastPlaced = null;
    }
    if (this.lastPlaced !== null && !this.stones.has(this.lastPlaced)) this.lastPlaced = null;
    this.drawn = true;
    this.drawHighlights(model.halfHeight);
    this.updateGhost(model);
  }

  /** 直前の手の印（石の上の小さな輪）とヒントを描く */
  private drawHighlights(halfHeight: number) {
    this.highlightGroup.clear();
    const view = this.view;
    if (!view) return;
    const ring = (index: number, inner: number, outer: number, color: number, y: number) => {
      const { px, pz } = this.pointPosition(index);
      const mesh = new THREE.Mesh(
        new THREE.RingGeometry(inner, outer, 36),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false }),
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(px, y, pz);
      this.highlightGroup.add(mesh);
    };
    if (this.lastPlaced !== null) {
      const color = this.stones.get(this.lastPlaced)?.color === 1 ? 0xffffff : 0x111111;
      ring(this.lastPlaced, 0.1, 0.16, color, halfHeight * 2 + 0.01);
    }
    if (view.hint !== null && view.hint !== undefined) {
      ring(view.hint, 0.36, 0.48, 0x22d3ee, view.board[view.hint] ? halfHeight * 2 + 0.01 : 0.01);
    }
  }

  // --- マウスを乗せた点に薄い石を出す ---

  private onPointerMove(event: PointerEvent) {
    if (event.pointerType !== "mouse") return;
    this.updateMouse(event);
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const hit = this.raycaster.intersectObjects(this.hitBoxes)[0];
    this.setHover(hit ? (hit.object.userData.index as number) : null);
  }

  private setHover(index: number | null) {
    if (this.hovered === index) return;
    this.hovered = index;
    if (this.stoneModel) void this.stoneModel.then((model) => this.updateGhost(model));
  }

  private updateGhost(model: { geometry: THREE.BufferGeometry; halfHeight: number }) {
    if (this.ghost) {
      this.scene.remove(this.ghost);
      this.ghost = null;
    }
    const view = this.view;
    const index = this.hovered;
    if (!view || index === null || !view.playable?.includes(index)) return;
    const mesh = this.stoneMesh(model, index, view.turn ?? 1);
    const material = (mesh.material as THREE.MeshPhysicalMaterial).clone();
    mesh.material = material;
    material.transparent = true;
    material.opacity = 0.45;
    mesh.castShadow = false;
    this.ghost = mesh;
    this.scene.add(mesh);
  }

  // --- 毎フレーム ---

  protected override onFrame() {
    if (this.placing.length === 0) return;
    const now = performance.now();
    this.placing = this.placing.filter(({ mesh, start, baseY }) => {
      const t = Math.min((now - start) / PLACE_MS, 1);
      mesh.position.y = baseY + (1 - t * t) * 0.7;
      return t < 1;
    });
  }

  // --- クリック ---

  private onClick(event: MouseEvent) {
    const down = this.pointerDown;
    this.pointerDown = null;
    if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > CLICK_SLOP) return;

    this.updateMouse(event);
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const hit = this.raycaster.intersectObjects(this.hitBoxes)[0];
    if (hit) this.options.onPoint(hit.object.userData.index as number);
  }
}
