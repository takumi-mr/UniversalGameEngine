# Universal Game Engine — Kubernetes & Cloudflare デプロイガイド

このディレクトリは、Universal Game Engine のバックエンド、ミドルウェア（Redis, MongoDB）、および Cloudflare Tunnel（`cloudflared`）を Kubernetes クラスタ上で稼働させるためのマニフェストと設定手順を管理します。

フロントエンドは **Cloudflare Pages** でホストされ、Cloudflare Tunnel 経由で Kubernetes 上のバックエンド（REST / Socket.io / gRPC）と安全に通信します。

---

## 1. 全体アーキテクチャ

```
[ ブラウザ / クライアント ]
   │                    │
   │ (HTTPS)            │ (HTTPS / WSS)
   ▼                    ▼
[ Cloudflare Pages ]   [ Cloudflare Tunnel (Edge) ]
  (Vue 3 SPA)                   │
                                │ (暗号化トンネル)
                                ▼
               ┌─────────────────────────────────────────┐
               │         Kubernetes Cluster (uge)        │
               │                                         │
               │  [ cloudflared Deployment (x2) ]        │
               │                    │                    │
               │                    ▼                    │
               │     [ backend Service (ClusterIP) ]     │
               │         Port 3000: HTTP/Socket.io       │
               │         Port 50051: gRPC                │
               │                    │                    │
               │                    ▼                    │
               │     [ backend Deployment (x2) ]         │
               │            │               │            │
               │            ▼               ▼            │
               │    [ Redis (StatefulSet) ] [ MongoDB ]  │
               │    (セッション/Socket.IO)  (永続データ) │
               └─────────────────────────────────────────┘
```

- **インバウンドポート開放不要**: Cloudflare Tunnel（アウトバウンド接続）を利用するため、Kubernetes クラスタにパブリック IP や LoadBalancer、ポート開放は不要です。
- **水平スケーリング対応**: バックエンドは複数レプリカ（デフォルト 2）で起動し、Redis アダプタ経由で Socket.io ルームやセッション状態を同期します。
- **データ永続化**: Redis および MongoDB は StatefulSet + PVC でストレージを確保し、再起動後もデータを保持します。

---

## 2. 前提条件

- **Kubernetes クラスタ** (k3s, k3d, minikube, kind, EKS, GKE など)
- **kubectl** コマンドラインツール
- **Docker** (バックエンドイメージのビルド用)
- **Cloudflare アカウント** (ドメイン管理 + Zero Trust)
- **Task** (または bun / npm)

---

## 3. セットアップ手順

### ステップ 1: Cloudflare Tunnel の作成

1. [Cloudflare Zero Trust ダッシュボード](https://one.dash.cloudflare.com/) にログインします。
2. 左メニューの **Networks** > **Tunnels** を選択し、**Create a tunnel** をクリックします。
3. トンネルタイプとして **Cloudflare** (Connector) を選択し、トンネル名（例: `uge-backend-tunnel`）を入力します。
4. トンネル作成画面で **Install and run a connector** が表示されたら、環境として **Docker** または **Kubernetes** を選択し、表示されるコマンド内にある `--token <長い文字列>` のトークン部分をコピーします。
5. **Public Hostname** タブに移動し、バックエンド公開用のルーティングを設定します:
   - **Subdomain**: 例: `api`
   - **Domain**: お手持ちのドメイン (例: `example.com` → `api.example.com` で公開)
   - **Path**: 空欄 (ルート)
   - **Type**: `HTTP`
   - **URL**: `backend.uge.svc.cluster.local:3000` (または `backend:3000`)
   - _Additional application settings_ > _HTTP Settings_:
     - **HTTP2 connection**: 有効（推奨）
     - **No TLS Verify**: 有効（内部通信が HTTP の場合）
6. **Save hostname** をクリックして保存します。
   _(※Cloudflare は WebSocket 通信を標準でプロキシするため、Socket.io もそのまま疎通します)_

---

### ステップ 2: Secret の作成

テンプレート `k8s/env/secret.example.yaml` をコピーして `k8s/env/secret.yaml` を作成します（`.gitignore` で除外されています）:

```bash
cp k8s/env/secret.example.yaml k8s/env/secret.yaml
```

エディタで `k8s/env/secret.yaml` を開き、以下の値を設定します:

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: backend-secret
  namespace: uge
type: Opaque
stringData:
  JWT_SECRET: "32文字以上のセキュアなランダム文字列 (openssl rand -hex 32 など)"
---
apiVersion: v1
kind: Secret
metadata:
  name: db-secret
  namespace: uge
type: Opaque
stringData:
  # Redis・MongoDB のパスワード。backend が URL に埋め込むので記号を含めない（openssl rand -hex 32 など）
  REDIS_PASSWORD: "..."
  MONGO_USERNAME: "uge"
  MONGO_PASSWORD: "..."
---
apiVersion: v1
kind: Secret
metadata:
  name: cloudflared-secret
  namespace: uge
type: Opaque
stringData:
  TUNNEL_TOKEN: "ステップ1で取得したCloudflare Tunnelトークン"
```

Secret をクラスタに適用します:

```bash
kubectl apply -f k8s/env/secret.yaml
```

#### (任意) GitHub Container Registry (GHCR) プライベート用 Secret の作成

バックエンドイメージがプライベートな GitHub Packages (GHCR) の場合、レジストリ認証 Secret を作成します（公開パッケージとして設定した場合は不要です）:

```bash
kubectl create secret docker-registry ghcr-secret \
  --docker-server=ghcr.io \
  --docker-username=takumi-mr \
  --docker-password=<github-personal-access-token> \
  --namespace=uge
```

_(※Personal Access Token には `read:packages` 権限が必要です)_

---

### ステップ 3: バックエンドコンテナのビルドとプッシュ

1. **環境変数の設定 (`.env`)**:
   プロジェクトルートの `.env` で設定します（デフォルトで `ghcr.io/takumi-mr` が設定されています）:

   ```bash
   REGISTRY=ghcr.io/takumi-mr
   IMAGE_TAG=latest
   K8S_NAMESPACE=uge
   ```

2. **レジストリへのログイン**:

   ```bash
   echo <YOUR_GITHUB_PAT> | docker login ghcr.io -u takumi-mr --password-stdin
   ```

3. **ビルド & プッシュ**:
   ワンステップでビルドとプッシュを一括実行できます:
   ```bash
   task k8s:publish
   # 個別に実行する場合:
   # task k8s:build
   # task k8s:push
   ```

---

### ステップ 4: クラスタへのデプロイ

マニフェストを一括適用します:

```bash
task k8s:apply
# または:
# kubectl apply -k k8s/
```

※ `k8s/kustomization.yaml` 内の `images:` で `ghcr.io/takumi-mr/universal-game-engine-backend:latest` が指定されているため、`kubectl apply -k k8s` だけで GHCR のイメージが参照されます。また `task k8s:apply` を使用した場合は、環境変数 `IMAGE_TAG` に応じたイメージタグへの更新も自動で行われます。

クラスタの起動状況を確認します:

```bash
task k8s:status
# または:
# kubectl get all -n uge
```

全 Pod が `Running` になり、`cloudflared` が接続されれば、バックエンドの Kubernetes デプロイは完了です！
ブラウザまたは curl で `https://api.example.com/health` にアクセスし、`{"status":"ok"}` が返ることを確認してください。

### セキュリティの設定

- **Redis・MongoDB の認証**: どちらもパスワードが必須です（`db-secret`）。backend は `REDIS_URL` / `MONGO_URL` を `db-secret` から組み立てます（`backend/deployment.yaml`。ConfigMap には書きません）。
- **NetworkPolicy**（`network-policies.yaml`）: 名前空間 `uge` への受信を既定で断り、Redis・MongoDB へは backend から、backend の 3000 / 50051 へは cloudflared から、メトリクス（9464）はクラスタ内から、だけを通します。効かせるには NetworkPolicy に対応した CNI（Calico・Cilium・k3s の既定など）が要ります（対応していない CNI では何も起きません）。
- **securityContext**: 全 Pod を root 以外（backend 1000・Redis / MongoDB 999・cloudflared 65532）で動かし、権限の昇格・capabilities を落とし、ServiceAccount のトークンをマウントしません。backend・Redis・cloudflared はルートのファイルシステムを読み取り専用にします（backend が書くのは emptyDir の `/tmp` だけ）。

#### 既存の環境に認証を足す（データの入った PVC がある場合）

MongoDB の公式イメージは、空の PVC で最初に起動したときにしかユーザーを作りません。データのある環境では、新しいマニフェストを適用する**前に**ユーザーを作っておきます:

```bash
# 1. db-secret を作る（上の secret.yaml に足して kubectl apply -f k8s/env/secret.yaml）
# 2. いまの（認証なしの）MongoDB に、db-secret と同じユーザーを作る
kubectl exec -n uge mongodb-0 -- mongosh admin --quiet --eval \
  'db.createUser({ user: "uge", pwd: "<MONGO_PASSWORD>", roles: ["root"] })'
# 3. 適用する（Redis・MongoDB が認証つきで再起動し、backend は新しい URL で繋ぐ）
task k8s:apply
```

Redis はパスワードが要るようになるだけで、データはそのまま使えます。

### 運用の設定（`k8s/env/configmap.yaml`）

環境変数の一覧と意味は [AGENTS.md](../AGENTS.md) の「セットアップとよく使うコマンド」と [apps/backend/README.md](../apps/backend/README.md) にあります。この構成で決めているもの:

- **管理者**: ConfigMap に `ADMIN_USERS`（カンマ区切りのユーザー名）を足すと、そのユーザーが管理画面（拡張機能のインストール・ストア・監査ログ・管理者の任命）を使えます。未登録の名前でもよく、その名前で登録すると管理者になります。
- **拡張機能の署名**: `EXTENSION_TRUSTED_KEYS` の鍵で署名した `.ugex` だけをインストール・読み込みします（空なら何も入れられない）。鍵を入れ替える間は 2 つ並べます。ストアのリポジトリを最初から登録しておくなら `EXTENSION_REPOSITORIES`（カタログの URL）を足します。
- **メトリクス**: `METRICS_PORT: "9464"` で各 Pod が `GET :9464/metrics`（Prometheus の書式）を出します。Service には出さず、Pod の annotation（`prometheus.io/scrape` / `port` / `path`）で Prometheus に集めさせます。値は Pod ごとなので `sum` して見ます。
- **ログ**: `LOG_FORMAT: "json"` で 1 行 1 件の JSON（アクセスログ `[http]` と監査ログ `[audit]` も）。
- **監査ログ**: MongoDB の `audit_log` に `AUDIT_RETENTION_DAYS`（365 日）残り、管理画面の `/admin/audit` で見られます。

---

## 4. フロントエンド（Cloudflare Pages + Wrangler）の設定

Universal Game Engine のフロントエンド（Vue 3 / Vite）は、**GitHub Actions と Wrangler** を利用して Cloudflare Pages にデプロイします。
モノレポの依存関係や Bun 環境による高速ビルドを GitHub Actions 上で行い、生成された `apps/frontend/dist` を Wrangler で直接 Cloudflare Pages にアップロードします。

### 設定手順:

1. **Cloudflare API トークンとアカウント ID の取得**:
   - [Cloudflare ダッシュボード](https://dash.cloudflare.com/) の右上のプロフィールアイコン > **My Profile** > **API Tokens** で **Create Token** をクリックします。
   - **Edit Cloudflare Workers** テンプレートを選択（または Pages 編集権限を付与）してトークンを作成・コピーします。
   - Workers & Pages 画面の右サイドバーに表示される **Account ID** をコピーします。
   - Pages で Direct Upload 形式のプロジェクト（例: `universal-game-engine`）を作成しておきます（Wrangler による初回デプロイ時にも自動作成されます）。

2. **GitHub Secrets / Variables の設定**:
   GitHub リポジトリの **Settings** > **Secrets and variables** > **Actions** に以下を登録します:
   - **Repository secrets**:
     - `CLOUDFLARE_API_TOKEN`: ステップ 1 で取得した API トークン
     - `CLOUDFLARE_ACCOUNT_ID`: ステップ 1 で取得したアカウント ID
   - **Repository variables** (または Secrets):
     - `VITE_API_BASE_URL`: バックエンド公開 URL（例: `https://api.example.com`）
     - `CLOUDFLARE_PAGES_PROJECT_NAME` (任意): Pages のプロジェクト名（デフォルト: `universal-game-engine`）

3. **フロントエンドのデプロイ方法**:
   - **GitHub Actions から手動デプロイ**:
     GitHub の **Actions** タブ > **Deploy Frontend (Cloudflare Pages)** を選択し、**Run workflow** をクリックして実行します（必要に応じてバックエンド URL を一時的に上書きすることも可能です）。
   - **ローカルから Wrangler で手動デプロイ**:
     ```bash
     task frontend:deploy
     ```
     _(※ `main` マージ時の自動デプロイは行われず、上記の手動トリガー時のみデプロイされます)_

---

## 5. 日常の運用タスク (Taskfile コマンド)

プロジェクトルートの `Taskfile.yml` に定義された便利なコマンドを利用できます:

| コマンド                | 説明                                                                       |
| :---------------------- | :------------------------------------------------------------------------- |
| `task frontend:build`   | フロントエンドの本番用ビルド (Proto 生成 + Vite build)                     |
| `task frontend:deploy`  | フロントエンドをビルドし、Wrangler で Cloudflare Pages にデプロイ          |
| `task k8s:build`        | バックエンドの Docker イメージをビルド (環境変数 REGISTRY でタグ付与)      |
| `task k8s:push`         | バックエンドの Docker イメージをレジストリにプッシュ (REGISTRY 必須)       |
| `task k8s:publish`      | バックエンドの Docker イメージをビルド＆レジストリに一括プッシュ           |
| `task k8s:apply`        | Kubernetes マニフェスト群を適用 (REGISTRY 設定時はイメージも自動更新)      |
| `task k8s:deploy`       | `k8s:publish` → `k8s:apply` を続けて実行（ビルド・プッシュ・適用を一度に） |
| `task k8s:delete`       | Kubernetes マニフェスト群を削除 (`kubectl delete -k k8s`)                  |
| `task k8s:status`       | Kubernetes リソース状態を一覧表示 (環境変数 K8S_NAMESPACE 参照)            |
| `task k8s:logs:backend` | バックエンド Pod のログをリアルタイム表示 (`-f`)                           |
| `task k8s:logs:tunnel`  | Cloudflare Tunnel Pod のログをリアルタイム表示 (`-f`)                      |

---

## 6. トラブルシューティング

### Q1. Cloudflare Tunnel の Pod で認証エラーが発生する

- `k8s/env/secret.yaml` の `TUNNEL_TOKEN` が正しいか確認してください。
- `kubectl logs -l app=cloudflared -n uge` でエラー詳細を確認できます。

### Q2. バックエンド Pod が CrashLoopBackOff になる

- `kubectl logs -l app=backend -n uge` でログを確認します。
- `JWT_SECRET` が未設定または空の場合、サーバーは安全のため起動を停止します。`secret.yaml` を再確認してください。
- Redis や MongoDB の Pod が起動完了しているか (`task k8s:status`) を確認してください。
- `db-secret` が無いと backend・Redis・MongoDB が起動しません（`CreateContainerConfigError`）。MongoDB の認証エラー（`Authentication failed`）なら、上の「既存の環境に認証を足す」でユーザーを作ったか確認してください。

### Q3. Socket.io の接続がタイムアウトする / 再接続を繰り返す

- Cloudflare Tunnel の設定で WebSocket が許可されているか確認してください（通常はデフォルトで有効）。
- バックエンドの `TRUST_PROXY` が `1` に設定されていることを確認してください（`k8s/env/configmap.yaml`）。
