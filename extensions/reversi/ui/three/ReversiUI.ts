// extensions/reversi/ui/three/ReversiUI.ts
//
// リバーシの 3D の盤（ウォールナットの枠・フェルトの盤面・2 色の石）。盤の大きさ（4〜16）が部屋ごとに変わるので、
// 盤は大きさに合わせて組み立て、石だけモデル（disc.glb）を使う。
// 何を描くか（盤・置けるマス・ヒント・どちら側から見るか）は画面が ReversiBoardView で渡し、
// マスのクリックを onCell で返す。ルールの判定はしない。
//
// 盤は board[y][x]（y = 0 が奥＝白の側）。1 が黒、-1 が白。盤の中心が原点で、黒は +z 側に座る。
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { BaseThreeUI } from "@engine/sdk/ui/three/BaseThreeUI";
// 拡張機能に同梱するファイル（`?url&no-inline`: ビルダーが base64 で JS に埋め込まず、ファイルのまま出力する）
import DISC_MODEL from "@engine/ext-reversi/ui/assets/models/disc.glb?url&no-inline";
import FRAME_TEXTURE from "@engine/ext-reversi/ui/assets/textures/frame.jpg?url&no-inline";

export type ReversiSide = 1 | -1;
export interface ReversiCell {
  x: number;
  y: number;
}

export interface ReversiBoardView {
  board: readonly (readonly number[])[];
  /** どちら側から見るか（白で打つ人は -1） */
  viewer: ReversiSide;
  /** 置けるマス */
  targets?: readonly ReversiCell[];
  /** おすすめの手（ヒント・ヘルプ） */
  hint?: ReversiCell | null;
}

export interface ReversiUIOptions {
  onCell: (x: number, y: number) => void;
  /** ヘルプの図解など: 真上寄りの固定のカメラにして、視点を回せないようにする */
  compact?: boolean;
}

/** 盤面のまわりの木の縁の幅と、盤面からの高さ */
const RIM = { width: 0.55, height: 0.09 };
const BASE_THICKNESS = 0.45;
const PLACE_MS = 260;
const FLIP_MS = 420;
const CLICK_SLOP = 6;

interface Disc {
  root: THREE.Object3D;
  flipper: THREE.Object3D;
  color: number;
}

interface Animation {
  disc: Disc;
  start: number;
  kind: "place" | "flip";
  from: number;
  to: number;
}

export class ReversiUI extends BaseThreeUI {
  private options: ReversiUIOptions;

  private size = 0;
  private boardGroup: THREE.Group | null = null;
  private discsGroup = new THREE.Group();
  private highlightGroup = new THREE.Group();
  private hitBoxes: THREE.Mesh[] = [];
  private floor!: THREE.Mesh;
  private grid!: THREE.GridHelper;

  private loader = new GLTFLoader();
  private discModel: Promise<{ object: THREE.Object3D; halfHeight: number }> | null = null;

  private discs = new Map<string, Disc>();
  private animations: Animation[] = [];
  private view: ReversiBoardView | null = null;
  private viewer: ReversiSide = 1;
  private drawn = false;
  private renderToken = 0;
  private pointerDown: { x: number; y: number } | null = null;

  constructor(container: HTMLElement, options: ReversiUIOptions) {
    super(container, {
      fov: 45,
      cameraPosition: [0, 9, 7],
      background: 0x0b0f14,
      shadowMap: true,
      orbitControls: !options.compact,
    });
    this.options = options;
    if (this.controls) this.controls.maxPolarAngle = Math.PI / 2 - 0.1; // 盤の下からは見ない
    this.scene.fog = new THREE.Fog(0x0b0f14, 30, 70);

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.45));
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x101010, 0.6));
    const dirLight = new THREE.DirectionalLight(0xffffff, 1.4);
    dirLight.position.set(5, 12, 7);
    dirLight.castShadow = true;
    dirLight.shadow.camera.left = -11;
    dirLight.shadow.camera.right = 11;
    dirLight.shadow.camera.top = 11;
    dirLight.shadow.camera.bottom = -11;
    dirLight.shadow.mapSize.set(2048, 2048);
    // 石の表面に自分の影の縞が出ないようにずらす
    dirLight.shadow.bias = -0.0005;
    dirLight.shadow.normalBias = 0.02;
    this.scene.add(dirLight);

    this.floor = new THREE.Mesh(
      new THREE.PlaneGeometry(100, 100),
      new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.85, metalness: 0.1 }),
    );
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = -BASE_THICKNESS - 0.01;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);
    this.grid = new THREE.GridHelper(60, 60, 0x2c3440, 0x1c222a);
    this.grid.position.y = -BASE_THICKNESS;
    this.scene.add(this.grid);

    this.scene.add(this.discsGroup, this.highlightGroup);

    const canvas = this.renderer.domElement;
    this.addListener(canvas, "pointerdown", (e) => {
      this.pointerDown = { x: e.clientX, y: e.clientY };
    });
    this.addListener(canvas, "click", (e) => this.onClick(e));
  }

  // --- 盤 ---

  private cellPosition(x: number, y: number) {
    const offset = (this.size - 1) / 2;
    return { px: x - offset, pz: y - offset };
  }

  /** フェルトの盤面の質感（細かいまだらの緑） */
  private feltTexture(): THREE.Texture {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#1d6b3c";
      ctx.fillRect(0, 0, 256, 256);
      // 決まった並びの点で毛羽立ちを描く（毎回同じ見た目にする）
      let seed = 7;
      const rand = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
      };
      for (let i = 0; i < 9000; i++) {
        const shade = rand() < 0.5 ? 0 : 255;
        ctx.fillStyle = `rgba(${shade},${shade},${shade},${0.03 + rand() * 0.05})`;
        ctx.fillRect(rand() * 256, rand() * 256, 1 + rand() * 2, 1 + rand() * 2);
      }
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(this.size / 4, this.size / 4);
    return texture;
  }

  private woodMaterial(repeat: number): THREE.Material {
    // 繰り返しの回数は部品ごとに違うので、部品ごとに読み込む（画像はブラウザのキャッシュから来る）
    const texture = new THREE.TextureLoader().load(FRAME_TEXTURE);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeat, 1);
    return new THREE.MeshStandardMaterial({ map: texture, color: 0xc9a27e, roughness: 0.45 });
  }

  /** 大きさに合わせて盤（土台・縁・フェルト・線・星・当たり判定）を組み立てる */
  private buildBoard(size: number) {
    if (this.boardGroup) {
      this.scene.remove(this.boardGroup);
      this.boardGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose();
      });
    }
    this.size = size;
    this.discsGroup.clear();
    this.discs.clear();
    this.animations = [];
    this.drawn = false;
    const group = new THREE.Group();
    this.boardGroup = group;
    const outer = size + RIM.width * 2;

    // 土台（ウォールナット）
    const base = new THREE.Mesh(
      new RoundedBoxGeometry(outer, BASE_THICKNESS, outer, 4, 0.1),
      this.woodMaterial(outer / 4),
    );
    base.position.y = -BASE_THICKNESS / 2;
    base.receiveShadow = true;
    base.castShadow = true;
    group.add(base);

    // 盤面を囲む縁
    const rails: [number, number, number, number][] = [
      [0, -(size + RIM.width) / 2, outer, RIM.width],
      [0, (size + RIM.width) / 2, outer, RIM.width],
      [-(size + RIM.width) / 2, 0, RIM.width, size],
      [(size + RIM.width) / 2, 0, RIM.width, size],
    ];
    for (const [x, z, w, d] of rails) {
      const rail = new THREE.Mesh(
        new RoundedBoxGeometry(w, RIM.height * 2, d, 3, 0.04),
        this.woodMaterial(Math.max(w, d) / 4),
      );
      rail.position.set(x, 0, z);
      rail.castShadow = true;
      rail.receiveShadow = true;
      group.add(rail);
    }

    // フェルト
    const felt = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshStandardMaterial({ map: this.feltTexture(), roughness: 0.95 }),
    );
    felt.rotation.x = -Math.PI / 2;
    felt.position.y = 0.001;
    felt.receiveShadow = true;
    group.add(felt);

    // 線と星
    const lineMat = new THREE.MeshBasicMaterial({ color: 0x0b1f12 });
    const half = size / 2;
    for (let i = 0; i <= size; i++) {
      const c = i - half;
      const h = new THREE.Mesh(new THREE.BoxGeometry(size + 0.03, 0.004, 0.03), lineMat);
      h.position.set(0, 0.003, c);
      const v = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.004, size + 0.03), lineMat);
      v.position.set(c, 0.003, 0);
      group.add(h, v);
    }
    if (size >= 6) {
      const s = half - 2;
      for (const [x, z] of [
        [-s, -s],
        [s, -s],
        [-s, s],
        [s, s],
      ] as const) {
        const star = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.006, 20), lineMat);
        star.position.set(x, 0.004, z);
        group.add(star);
      }
    }

    // 当たり判定
    this.hitBoxes = [];
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const hitGeom = new THREE.BoxGeometry(1, 0.2, 1);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const { px, pz } = this.cellPosition(x, y);
        const hit = new THREE.Mesh(hitGeom, hitMat);
        hit.position.set(px, 0.05, pz);
        hit.userData = { x, y };
        group.add(hit);
        this.hitBoxes.push(hit);
      }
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
      ? new THREE.Vector3(0, 0.93, 0.37 * this.viewer)
      : new THREE.Vector3(0, 0.8, 0.6 * this.viewer);
    dir.normalize();
    const half = Math.max(this.size, 4) / 2 + RIM.width + 0.4;
    const distance = Math.max(half / (Math.tan(halfFov) * aspect), half / Math.tan(halfFov));
    const target = new THREE.Vector3(0, 0, 0);
    this.camera.position.copy(target).addScaledVector(dir, distance * 1.1);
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

  private loadDisc() {
    if (!this.discModel) {
      this.discModel = this.loader
        .loadAsync(DISC_MODEL)
        .then((gltf) => {
          const object = gltf.scene;
          object.traverse((node) => {
            if (node instanceof THREE.Mesh) {
              node.castShadow = true;
              node.receiveShadow = true;
            }
          });
          const box = new THREE.Box3().setFromObject(object);
          object.position.sub(box.getCenter(new THREE.Vector3()));
          return { object, halfHeight: (box.max.y - box.min.y) / 2 };
        })
        .catch((e: unknown) => {
          console.warn("Failed to load reversi disc model", e);
          // 上が黒・下が白の円柱で代用する
          const geom = new THREE.CylinderGeometry(0.42, 0.42, 0.14, 40);
          const side = new THREE.MeshStandardMaterial({ color: 0x555555 });
          const black = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.3 });
          const white = new THREE.MeshStandardMaterial({ color: 0xeeeeee, roughness: 0.3 });
          const mesh = new THREE.Mesh(geom, [side, black, white]);
          mesh.castShadow = true;
          return { object: mesh, halfHeight: 0.07 };
        });
    }
    return this.discModel;
  }

  /** 黒が上なら 0、白が上なら π（盤の奥行きの軸で返す） */
  private static rotationFor(color: number) {
    return color === 1 ? 0 : Math.PI;
  }

  // --- 描く ---

  public async update(view: ReversiBoardView) {
    const viewerChanged = view.viewer !== this.viewer;
    this.view = view;
    this.viewer = view.viewer;
    const size = view.board.length;
    if (size !== this.size) this.buildBoard(size);
    else if (viewerChanged) this.fitCamera();

    const token = ++this.renderToken;
    const model = await this.loadDisc();
    if (token !== this.renderToken || this.isDisposed) return;

    const now = performance.now();
    const animate = this.drawn;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const color = view.board[y]?.[x] ?? 0;
        const key = `${x},${y}`;
        const disc = this.discs.get(key);
        if (color === 0) {
          if (disc) {
            this.discsGroup.remove(disc.root);
            this.discs.delete(key);
          }
          continue;
        }
        if (!disc) {
          const created = this.createDisc(model, x, y, color);
          this.discs.set(key, created);
          if (animate)
            this.animations.push({ disc: created, start: now, kind: "place", from: 0, to: 0 });
        } else if (disc.color !== color) {
          const from = disc.flipper.rotation.x;
          disc.color = color;
          // 返すたびに同じ向きへ回す（π ずつ進める）
          const to = from + Math.PI;
          if (animate) this.animations.push({ disc, start: now, kind: "flip", from, to });
          else disc.flipper.rotation.x = ReversiUI.rotationFor(color);
        }
      }
    }
    this.drawn = true;
    this.drawHighlights();
  }

  private createDisc(
    model: { object: THREE.Object3D; halfHeight: number },
    x: number,
    y: number,
    color: number,
  ): Disc {
    const { px, pz } = this.cellPosition(x, y);
    const flipper = new THREE.Group();
    flipper.add(model.object.clone());
    flipper.position.y = model.halfHeight + 0.003;
    flipper.rotation.x = ReversiUI.rotationFor(color);
    flipper.userData.baseY = flipper.position.y;
    const root = new THREE.Group();
    root.position.set(px, 0, pz);
    root.add(flipper);
    this.discsGroup.add(root);
    return { root, flipper, color };
  }

  /** 置けるマスとヒントを盤に描く */
  private drawHighlights() {
    this.highlightGroup.clear();
    const view = this.view;
    if (!view) return;
    const mark = (
      cell: ReversiCell,
      geometry: THREE.BufferGeometry,
      color: number,
      opacity: number,
    ) => {
      const { px, pz } = this.cellPosition(cell.x, cell.y);
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }),
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(px, 0.008, pz);
      this.highlightGroup.add(mesh);
    };
    for (const t of view.targets ?? []) mark(t, new THREE.CircleGeometry(0.12, 24), 0xfacc15, 0.85);
    if (view.hint) mark(view.hint, new THREE.RingGeometry(0.34, 0.46, 36), 0x22d3ee, 0.9);
  }

  // --- 毎フレーム ---

  protected override onFrame() {
    if (this.animations.length === 0) return;
    const now = performance.now();
    this.animations = this.animations.filter(({ disc, start, kind, from, to }) => {
      const baseY = disc.flipper.userData.baseY as number;
      if (kind === "place") {
        // 少し上から落として置く
        const t = Math.min((now - start) / PLACE_MS, 1);
        disc.flipper.position.y = baseY + (1 - t * t) * 0.6;
        return t < 1;
      }
      const t = Math.min((now - start) / FLIP_MS, 1);
      const eased = t * t * (3 - 2 * t);
      disc.flipper.rotation.x = from + (to - from) * eased;
      disc.flipper.position.y = baseY + Math.sin(Math.PI * t) * 0.45;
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
    if (hit) {
      const { x, y } = hit.object.userData as ReversiCell;
      this.options.onCell(x, y);
    }
  }
}
