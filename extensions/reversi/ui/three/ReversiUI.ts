// extensions/reversi/ui/three/ReversiUI.ts
import * as THREE from "three";
import type { ReversiState, ReversiAction } from "@engine/ext-reversi/rules/ReversiRuleset";
import { BaseThreeUI } from "@engine/sdk/ui/three/BaseThreeUI";

export class ReversiUI extends BaseThreeUI {
  private onAction: (action: ReversiAction) => void;

  private pieces: (THREE.Mesh | null)[][] = [];
  private hitBoxes: THREE.Mesh[][] = [];

  private currentState: ReversiState | null = null;
  private size = 0; // initBoard() が呼ばれるまで未確定
  private boardGroup: THREE.Group | null = null; // 盤面本体・木枠・グリッド・当たり判定をまとめて破棄できるように

  // アニメーション管理用
  private flipAnimations: {
    mesh: THREE.Mesh;
    startRot: number;
    targetRot: number;
    progress: number;
  }[] = [];

  // マテリアル定義
  private matBoard = new THREE.MeshLambertMaterial({ color: 0x1e5631 }); // 深い緑色（フェルト生地風）
  private matBorder = new THREE.MeshLambertMaterial({ color: 0x4a2e00 }); // 木枠風
  private matHighlight = new THREE.MeshBasicMaterial({
    color: 0x00ffcc,
    transparent: true,
    opacity: 0.3,
  });
  private matInvisible = new THREE.MeshBasicMaterial({ visible: false });
  // おすすめの手（ヒント・ヘルプ）
  private matHint = new THREE.MeshBasicMaterial({
    color: 0xffc107,
    transparent: true,
    opacity: 0.7,
  });

  // 石のジオメトリ（円柱）とマテリアル [側面, 上面(黒), 下面(白)]
  private pieceGeom = new THREE.CylinderGeometry(0.4, 0.4, 0.1, 32);
  private pieceMaterials = [
    new THREE.MeshPhongMaterial({ color: 0x444444, shininess: 30 }), // 側面
    new THREE.MeshPhongMaterial({ color: 0x111111, shininess: 80 }), // 黒
    new THREE.MeshPhongMaterial({ color: 0xeeeeee, shininess: 80 }), // 白
  ];

  constructor(container: HTMLElement, onActionCallback: (action: ReversiAction) => void) {
    super(container, {
      fov: 50,
      cameraPosition: [0, 7, 7],
      background: 0x1a1a2e, // 少し青みがかったダークな背景
      shadowMap: true, // 影を有効化してリッチに
    });
    this.onAction = onActionCallback;
    this.controls!.maxPolarAngle = Math.PI / 2 - 0.1; // 真下からは見えないように制限

    // --- ライティング ---
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.4));
    const dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
    dirLight.position.set(5, 10, 5);
    dirLight.castShadow = true;
    this.scene.add(dirLight);

    // 盤面は最初の renderState() で state.size を見てから構築する
    this.addListener(window, "click", this.onClick.bind(this));
  }

  private initBoard(size: number) {
    if (this.boardGroup) {
      // サイズが変わった場合に備えて古い盤面一式を破棄
      this.scene.remove(this.boardGroup);
      this.boardGroup.traverse((obj) => {
        const geom = (obj as THREE.Mesh | THREE.LineSegments).geometry;
        geom?.dispose();
      });
    }

    this.size = size;
    const group = new THREE.Group();
    this.boardGroup = group;

    // 配列をサイズ分初期化
    this.pieces = [];
    this.hitBoxes = [];
    for (let y = 0; y < size; y++) {
      this.pieces[y] = Array(size).fill(null);
      this.hitBoxes[y] = [];
    }

    // 1. 盤面のベース（緑の部分）
    const boardGeom = new THREE.BoxGeometry(size, 0.3, size);
    const boardMesh = new THREE.Mesh(boardGeom, this.matBoard);
    boardMesh.position.y = -0.145;
    boardMesh.receiveShadow = true;
    group.add(boardMesh);

    // 2. 木枠
    const borderGeom = new THREE.BoxGeometry(size + 0.4, 0.4, size + 0.4);
    const borderMesh = new THREE.Mesh(borderGeom, this.matBorder);
    borderMesh.position.y = -0.2;
    borderMesh.receiveShadow = true;
    group.add(borderMesh);

    // 3. グリッド線
    const gridHelper = new THREE.GridHelper(size, size, 0x000000, 0x000000);
    gridHelper.position.y = 0.01;

    // 型を明示してあげることで ts-ignore 自体を消し去る
    const material = gridHelper.material as THREE.Material;
    material.transparent = true;
    material.opacity = 0.3;

    group.add(gridHelper);

    // 4. 当たり判定（レイキャスト用）とハイライト用の見えないマス
    const offset = (size - 1) / 2;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const px = x - offset;
        const pz = y - offset;

        const hitGeom = new THREE.PlaneGeometry(0.9, 0.9);
        const hitMesh = new THREE.Mesh(hitGeom, this.matInvisible);
        hitMesh.rotation.x = -Math.PI / 2;
        hitMesh.position.set(px, 0.02, pz);
        hitMesh.userData = { x, y }; // 座標を記録

        group.add(hitMesh);
        this.hitBoxes[y][x] = hitMesh;
      }
    }

    this.scene.add(group);
  }

  public renderState(
    state: ReversiState,
    legalActions: ReversiAction[] = [],
    hint?: { x?: number; y?: number },
  ) {
    this.currentState = state;
    const validMoves = legalActions.map((a) => ({ x: a.x, y: a.y }));

    if (state.size !== this.size) {
      this.initBoard(state.size);
    }

    const offset = (this.size - 1) / 2;
    for (let y = 0; y < this.size; y++) {
      for (let x = 0; x < this.size; x++) {
        const color = state.board[y][x];
        let piece = this.pieces[y][x];

        // --- 1. 石の新規配置 ---
        if (color !== 0 && !piece) {
          piece = new THREE.Mesh(this.pieceGeom, this.pieceMaterials);
          piece.position.set(x - offset, 0.06, y - offset); // Z-fighting回避のため0.05から少し上げる
          piece.castShadow = true;
          // 黒なら上面が上(0)、白ならひっくり返す(Math.PI)
          piece.rotation.x = color === 1 ? 0 : Math.PI;
          piece.userData = { color };
          this.scene.add(piece);
          this.pieces[y][x] = piece;

          // 置いた瞬間のちょっとした落下アニメーション（オプション）
          piece.position.y = 0.5;
        }

        // --- 2. 石の裏返り検知とアニメーション登録 ---
        if (piece && color !== 0 && piece.userData.color !== color) {
          piece.userData.color = color; // 色を更新

          const targetRot = color === 1 ? 0 : Math.PI;
          // キューにアニメーションを積む
          this.flipAnimations.push({
            mesh: piece,
            startRot: piece.rotation.x,
            targetRot: targetRot,
            progress: 0,
          });
        }

        // --- 3. 合法手のハイライト表示 ---
        const hitBox = this.hitBoxes[y][x];
        const isValid = validMoves.some((m) => m.x === x && m.y === y);
        const isHint = hint?.x === x && hint?.y === y;
        hitBox.material = isHint ? this.matHint : isValid ? this.matHighlight : this.matInvisible;
      }
    }
  }

  private onClick(event: MouseEvent) {
    // window で受けているので、ほかの要素（ヘルプのダイアログ・別の盤面）の上での操作は無視する
    if (event.target !== this.renderer.domElement) return;
    if (!this.currentState || this.currentState.status !== "PLAYING") return;

    this.updateMouse(event);
    this.raycaster.setFromCamera(this.mouse, this.camera);

    // 当たり判定用ボックス（hitBoxes）のみを対象にする
    const targets = this.hitBoxes.flat();
    const intersects = this.raycaster.intersectObjects(targets);

    if (intersects.length > 0) {
      const hit = intersects[0].object.userData;
      // UI側での再チェックは行わず、上位層にアクションを投げる
      // または、renderStateで受け取ったvalidMovesをメンバ変数に保持してチェックする
      // ここではシンプルに、クリック座標をそのまま投げてサーバー側のバリデーションに任せるか、
      // メンバ変数として保持しておく。
      this.onAction({
        type: "PLACE_PIECE",
        x: hit.x,
        y: hit.y,
        color: this.currentState.currentTurn,
      });
    }
  }

  // --- イージング関数（滑らかなアニメーション用） ---
  private easeInOutSine(x: number): number {
    return -(Math.cos(Math.PI * x) - 1) / 2;
  }

  protected override onFrame() {
    // --- アニメーションの進行処理 ---
    for (let i = this.flipAnimations.length - 1; i >= 0; i--) {
      const anim = this.flipAnimations[i];
      anim.progress += 0.05; // アニメーション速度

      if (anim.progress >= 1) {
        // 完了
        anim.mesh.rotation.x = anim.targetRot;
        anim.mesh.position.y = 0.05; // 元の高さに戻す
        this.flipAnimations.splice(i, 1);
      } else {
        // イージングを適用して回転
        const t = this.easeInOutSine(anim.progress);
        anim.mesh.rotation.x = THREE.MathUtils.lerp(anim.startRot, anim.targetRot, t);

        // フワッと浮き上がる演出（放物線を描く）
        // sinカーブを使って、progress 0.5 の時に一番高くなるようにする
        anim.mesh.position.y = 0.05 + Math.sin(anim.progress * Math.PI) * 0.4;
      }
    }

    // 新規配置時の落下アニメーション（簡易）
    for (let y = 0; y < this.size; y++) {
      for (let x = 0; x < this.size; x++) {
        const piece = this.pieces[y][x];
        if (
          piece &&
          piece.position.y > 0.06 &&
          !this.flipAnimations.find((a) => a.mesh === piece)
        ) {
          piece.position.y -= 0.05;
          if (piece.position.y < 0.06) piece.position.y = 0.06;
        }
      }
    }
  }
}
