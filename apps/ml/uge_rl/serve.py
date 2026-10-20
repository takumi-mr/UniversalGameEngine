"""学習済みモデルを、実際の対局の「gRPC External (grpc_bot)」席の指し手として動かす。

    # ゲームサーバーにボット用アカウントで繋ぐ（探索付きの AlphaZero を使うなら学習サーバー task rl も起動して --sim-address）
    python -m uge_rl.serve --checkpoint ../../models/shogi_az.pt --username bot --password ... --sim-address localhost:50052

フロントエンドで「☁️ gRPC External」を選んで部屋を作ると、バックエンドは grpc_bot 種別のボットを着席させ、
手番が来るたびに gRPC WaitForTurn ストリームへ観測・合法手・局面 (state_json) を流す。このスクリプトは

  1. HTTP `GET /rooms/<game_type>` を定期的に見て、grpc_bot が着席している部屋を見つける（要ログイン）
  2. 部屋（ボット）ごとにスレッドで WaitForTurn を張り、手番が来たらモデルで手を選んで SubmitTurn する

AlphaZero 風モデルの木探索は Simulate を使う。Simulate はゲームサーバーには無く、学習サーバー（apps/rl-server、
`task rl`）にあるので、このスクリプトと同じマシンで学習サーバーを動かして --sim-address で指す。
--sim-address が無ければ（または --simulations 0 なら）policy head の argmax（探索なし）で指す。
探索に渡す局面はボット視点でマスクされたもの（完全情報ゲームならそのまま読める）。

ゲームサーバーの gRPC には認証が要る。--username / --password（または環境変数 UGE_USERNAME / UGE_PASSWORD）でボット用アカウントを渡すと
`POST /auth/login` でログインし、部屋一覧の取得と全 RPC にトークンを付ける。期限切れ（UNAUTHENTICATED / 401）になれば再ログインする。

登録済みボット（フロントの「ボット」画面 / POST /bots で登録し、ボットトークン `ugeb_...` を得たもの）として動かすなら
--bot-token（または環境変数 UGE_BOT_TOKEN）を渡す。このモードでは部屋一覧のポーリングはせず、gRPC ServeBot
ストリーム 1 本でこのボットが着席した全部屋の手番を受け取る。ストリームが生きている間はオンライン扱いになり、
部屋作成画面の選択肢に出る（切れると猶予の後に着席中の部屋から離席させられるので、落ちたら自動で再接続する）。

--evaluate を付けると、登録済みボットとして「局面の評価」の依頼も受け付け、リプレイの解析の評価器になる
（リプレイ画面の「AI で解析する」で、このボットを評価器に選べる）。依頼には指さずに SubmitEvaluation で
合法手ごとの値を返す: AlphaZero は木探索の根の Q と訪問回数（--sim-address が要る）、DQN は Q 値（uge_rl/evaluation.py）。
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.request

import grpc
import numpy as np

from proto import game_pb2, game_pb2_grpc

from .auth import AuthError, TokenProvider, login, with_auth
from .az_agent import AZAgent
from .checkpoint import Agent, load_checkpoint
from .dqn import DQNAgent
from .env import GrpcGameEnv
from .evaluation import Evaluation, EvaluationUnavailable, from_q_values, from_search_root

BOT_AI_TYPE = "grpc_bot"
RPC_TIMEOUT = 10.0


def tls_credentials(ca_file: str | None = None) -> grpc.ChannelCredentials:
    """TLS で繋ぐときの資格情報。ca_file（PEM）を渡すとその CA で、無ければ OS の信頼する CA でサーバーの証明書を確かめる。"""
    root = None
    if ca_file:
        with open(ca_file, "rb") as f:
            root = f.read()
    return grpc.ssl_channel_credentials(root_certificates=root)


def is_loopback_address(address: str) -> bool:
    """host:port のホストがこのマシンか（平文で繋いでもトークンが外に流れない）"""
    host = address.rsplit(":", 1)[0] if ":" in address else address
    return host.strip("[]") in ("localhost", "127.0.0.1", "::1")


def connect_game_service(
    address: str,
    token: str | TokenProvider | None,
    wait_ready_sec: float = 30.0,
    credentials: grpc.ChannelCredentials | None = None,
) -> tuple[grpc.Channel, game_pb2_grpc.GameServiceStub]:
    """ゲームサーバーの GameService（WaitForTurn / SubmitTurn / ServeBot）に繋ぐ。全 RPC にトークンを付ける。
    credentials（tls_credentials()）を渡すと TLS で繋ぐ。無ければ平文（トークンもそのまま流れるので、このマシンの中か
    暗号化された経路の中だけで使う）。"""
    channel = (
        grpc.secure_channel(address, credentials) if credentials is not None else grpc.insecure_channel(address)
    )
    grpc.channel_ready_future(channel).result(timeout=wait_ready_sec)
    provider: TokenProvider | None = (lambda: token) if isinstance(token, str) else token
    intercepted = with_auth(channel, provider) if provider else channel
    return channel, game_pb2_grpc.GameServiceStub(intercepted)


def log(msg: str) -> None:
    print(f"[serve {time.strftime('%H:%M:%S')}] {msg}", flush=True)


def normalize_game_type(t: str) -> str:
    return t.lower().replace("-", "_")


class ModelBotServer:
    """1 つのチェックポイントで、同じゲーム種別のすべての grpc_bot 席を担当する。"""

    def __init__(
        self,
        agent: Agent,
        meta: dict,
        grpc_address: str,
        http_base: str,
        simulations: int | None,
        poll_interval: float,
        game_id: str | None = None,
        credentials: tuple[str, str] | None = None,
        sim_address: str | None = None,
        evaluate: bool = False,
        grpc_credentials: grpc.ChannelCredentials | None = None,
    ) -> None:
        self.agent = agent
        # ゲームサーバーに TLS で繋ぐときの資格情報（None なら平文）
        self.grpc_credentials = grpc_credentials
        # 登録済みボットとして評価の依頼（リプレイの解析）も受け付けるか
        self.evaluate = evaluate
        self.game_type = normalize_game_type(meta["game_type"])
        self.grpc_address = grpc_address
        self.http_base = http_base.rstrip("/")
        self.poll_interval = poll_interval
        self.only_game_id = game_id
        # (username, password)。ServeBot（--bot-token）では使わない
        self.credentials = credentials
        # 木探索（Simulate）に使う学習サーバーのアドレス。None なら探索しない
        self.sim_address = sim_address
        self._token: str | None = None
        self._token_lock = threading.Lock()
        # 探索回数。None ならチェックポイントの eval_simulations。DQN では使わない
        if isinstance(agent, AZAgent) and sim_address:
            self.simulations = agent.cfg.eval_simulations if simulations is None else int(simulations)
        else:
            if isinstance(agent, AZAgent) and simulations != 0:
                log("--sim-address is not given; playing policy-only moves (no tree search)")
            self.simulations = 0
        # 推論・探索はスレッドをまたいで直列化する（複数の部屋で同時に手番が来ても 1 局ずつ考える）
        self._think_lock = threading.Lock()
        self._lock = threading.Lock()
        # (game_id, player_id) → WaitForTurn の call（部屋が消えたら cancel する）。接続中は None
        self._streams: dict[tuple[str, str], grpc.Call | None] = {}

    # ------------------------------------------------------------------ 認証
    def login(self) -> None:
        """ボット用アカウントでログインしてトークンを取り直す（credentials がなければ何もしない）。"""
        if self.credentials is None:
            return
        username, password = self.credentials
        with self._token_lock:
            self._token = login(self.http_base, username, password)
        log(f"logged in as {username}")

    def token(self) -> str | None:
        with self._token_lock:
            return self._token

    # ------------------------------------------------------------------ 指し手
    def open_sim_env(self) -> GrpcGameEnv | None:
        """木探索用の学習サーバーへの接続（探索しないなら None）。再接続を伴うことがあるので席・ストリームごとに持つ。"""
        if self.simulations <= 0 or not self.sim_address:
            return None
        return GrpcGameEnv(self.sim_address, game_type=self.game_type).connect()

    def choose(
        self, obs: np.ndarray, legal: np.ndarray, state_json: str, player_id: str, sim_env: GrpcGameEnv | None
    ) -> int:
        with self._think_lock:
            if isinstance(self.agent, AZAgent):
                if sim_env is not None and state_json:
                    self.agent.cfg.eval_simulations = self.simulations
                    return self.agent.select_action(obs, legal, state_json, player_id, sim_env)
                return self.agent.raw_policy_action(obs, legal)
            # DQN は観測だけで決める（環境は使わない）
            return self.agent.select_action(obs, legal, state_json, player_id, sim_env)  # type: ignore[arg-type]

    def evaluate_position(
        self, obs: np.ndarray, legal: np.ndarray, state_json: str, player_id: str, sim_env: GrpcGameEnv | None
    ) -> Evaluation:
        """局面の合法手ごとの評価（手番のプレイヤー視点、0〜1）。評価できない設定なら EvaluationUnavailable。"""
        with self._think_lock:
            if isinstance(self.agent, AZAgent):
                if sim_env is None or not state_json or self.simulations <= 0:
                    raise EvaluationUnavailable("AlphaZero evaluation needs tree search (--sim-address and --simulations > 0)")
                mcts = self.agent.mcts(sim_env, self.simulations)
                root = mcts.make_root(state_json, player_id, legal, obs)
                mcts.run(root, add_noise=False)
                return from_search_root(root)
            if isinstance(self.agent, DQNAgent):
                return from_q_values(self.agent.q_values(obs), legal)
            raise EvaluationUnavailable(f"{type(self.agent).__name__} cannot evaluate positions")

    # ------------------------------------------------------------------ 部屋の発見
    def discover(self) -> list[tuple[str, str]]:
        """grpc_bot が着席している (game_id, player_id) の一覧を HTTP から取る。"""
        url = f"{self.http_base}/rooms/{self.game_type}"
        headers = {}
        token = self.token()
        if token:
            headers["Authorization"] = f"Bearer {token}"
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=5) as res:
                rooms = json.load(res).get("rooms", [])
        except urllib.error.HTTPError as err:
            if err.code == 401:
                # トークンの期限切れ（または未ログイン）。取り直して次のポーリングで再試行する
                log(f"failed to list rooms ({url}): HTTP 401")
                self.relogin()
            else:
                log(f"failed to list rooms ({url}): {err}")
            return []
        except (urllib.error.URLError, TimeoutError, ValueError) as err:
            log(f"failed to list rooms ({url}): {err}")
            return []
        seats: list[tuple[str, str]] = []
        for room in rooms:
            if self.only_game_id and room.get("id") != self.only_game_id:
                continue
            for bot in room.get("bots") or []:
                if bot.get("aiType") == BOT_AI_TYPE and bot.get("playerId"):
                    seats.append((room["id"], bot["playerId"]))
        return seats

    # ------------------------------------------------------------------ 1 席分のループ
    def serve_seat(self, game_id: str, player_id: str) -> None:
        channel, stub = connect_game_service(self.grpc_address, self.token, credentials=self.grpc_credentials)
        sim_env = self.open_sim_env()
        call = stub.WaitForTurn(game_pb2.WaitForTurnRequest(game_id=game_id, player_id=player_id))
        with self._lock:
            self._streams[(game_id, player_id)] = call
        log(f"serving {player_id} in room {game_id}")
        try:
            for turn in call:
                legal = np.asarray(turn.legal_action_ids, dtype=np.int64)
                if legal.size == 0:
                    continue
                obs = np.asarray(turn.state_tensor, dtype=np.float32)
                t0 = time.time()
                action = self.choose(obs, legal, turn.state_json, player_id, sim_env)
                res = stub.SubmitTurn(
                    game_pb2.SubmitTurnRequest(game_id=game_id, player_id=player_id, action_id=int(action)),
                    timeout=RPC_TIMEOUT,
                )
                log(
                    f"{game_id}/{player_id}: action={action} legal={legal.size} "
                    f"sims={self.simulations} {time.time() - t0:.1f}s -> {res.message}"
                )
        except grpc.RpcError as err:
            if err.code() == grpc.StatusCode.UNAUTHENTICATED:
                # トークンの期限切れ（または未ログイン）。取り直して、次のポーリングで席を張り直す
                log(f"{game_id}/{player_id}: {err.details()}")
                self.relogin()
            elif err.code() != grpc.StatusCode.CANCELLED:
                log(f"{game_id}/{player_id}: stream ended ({err.code().name}: {err.details()})")
        except Exception as err:  # noqa: BLE001
            log(f"{game_id}/{player_id}: error: {err!r}")
        finally:
            with self._lock:
                self._streams.pop((game_id, player_id), None)
            channel.close()
            if sim_env is not None:
                sim_env.close()
            log(f"stopped serving {player_id} in room {game_id}")

    def relogin(self) -> None:
        if self.credentials is None:
            log("backend requires authentication: pass --username/--password (or UGE_USERNAME/UGE_PASSWORD)")
            return
        try:
            self.login()
        except AuthError as err:
            log(f"re-login failed: {err}")

    # ------------------------------------------------------------------ 登録済みボット（ServeBot）
    def _play_turn(self, stub: game_pb2_grpc.GameServiceStub, sim_env: GrpcGameEnv | None, turn) -> None:
        game_id, player_id = turn.game_id, turn.player_id
        legal = np.asarray(turn.legal_action_ids, dtype=np.int64)
        if legal.size == 0:
            return
        obs = np.asarray(turn.state_tensor, dtype=np.float32)
        t0 = time.time()
        try:
            action = self.choose(obs, legal, turn.state_json, player_id, sim_env)
            res = stub.SubmitTurn(
                game_pb2.SubmitTurnRequest(game_id=game_id, player_id=player_id, action_id=int(action)),
                timeout=RPC_TIMEOUT,
            )
            log(
                f"{game_id}/{player_id}: action={action} legal={legal.size} "
                f"sims={self.simulations} {time.time() - t0:.1f}s -> {res.message}"
            )
        except grpc.RpcError as err:
            log(f"{game_id}/{player_id}: SubmitTurn failed ({err.code().name}: {err.details()})")
        except Exception as err:  # noqa: BLE001
            log(f"{game_id}/{player_id}: error: {err!r}")

    def _evaluate_turn(self, stub: game_pb2_grpc.GameServiceStub, sim_env: GrpcGameEnv | None, turn) -> None:
        """評価の依頼に答える（指さない）。評価できなければ理由を error で返す。"""
        legal = np.asarray(turn.legal_action_ids, dtype=np.int64)
        obs = np.asarray(turn.state_tensor, dtype=np.float32)
        t0 = time.time()
        try:
            if normalize_game_type(turn.game_type) != self.game_type:
                raise EvaluationUnavailable(f"this process serves {self.game_type}, not {turn.game_type}")
            ev = self.evaluate_position(obs, legal, turn.state_json, turn.player_id, sim_env)
            req = game_pb2.SubmitEvaluationRequest(
                evaluation_id=turn.evaluation_id, action_ids=ev.action_ids, values=ev.values, visits=ev.visits
            )
            detail = f"{len(ev.action_ids)}/{legal.size} moves"
        except EvaluationUnavailable as err:
            req = game_pb2.SubmitEvaluationRequest(evaluation_id=turn.evaluation_id, error=str(err))
            detail = f"unavailable: {err}"
        except Exception as err:  # noqa: BLE001
            req = game_pb2.SubmitEvaluationRequest(evaluation_id=turn.evaluation_id, error=repr(err))
            detail = f"error: {err!r}"
        try:
            stub.SubmitEvaluation(req, timeout=RPC_TIMEOUT)
            log(f"evaluation {turn.evaluation_id[:8]} ({turn.player_id}): {detail} {time.time() - t0:.1f}s")
        except grpc.RpcError as err:
            log(f"evaluation {turn.evaluation_id[:8]}: SubmitEvaluation failed ({err.code().name}: {err.details()})")

    def run_registered(self, bot_token: str) -> None:
        """登録済みボットとして ServeBot ストリームで手番を受け取る。切れたら再接続する（トークンが無効なら終了）。"""
        log(
            f"game={self.game_type} agent={type(self.agent).__name__} sims={self.simulations} "
            f"grpc={self.grpc_address} mode=registered-bot evaluate={self.evaluate}"
        )
        backoff = 1.0
        while True:
            channel: grpc.Channel | None = None
            sim_env: GrpcGameEnv | None = None
            try:
                channel, stub = connect_game_service(self.grpc_address, bot_token, credentials=self.grpc_credentials)
                sim_env = self.open_sim_env()
                call = stub.ServeBot(game_pb2.ServeBotRequest(accept_evaluations=self.evaluate))
                log("ServeBot connected — online; waiting for turns...")
                backoff = 1.0
                for turn in call:
                    if turn.evaluation_id:
                        threading.Thread(target=self._evaluate_turn, args=(stub, sim_env, turn), daemon=True).start()
                        continue
                    if normalize_game_type(turn.game_type) != self.game_type:
                        log(
                            f"{turn.game_id}/{turn.player_id}: skipping {turn.game_type} turn "
                            f"(this process serves {self.game_type}; register the bot only for games it can play)"
                        )
                        continue
                    # 部屋ごとに並行して受け、思考は _think_lock で 1 局ずつ
                    threading.Thread(target=self._play_turn, args=(stub, sim_env, turn), daemon=True).start()
                log("ServeBot stream ended")
            except grpc.RpcError as err:
                if err.code() in (grpc.StatusCode.UNAUTHENTICATED, grpc.StatusCode.PERMISSION_DENIED):
                    log(f"ServeBot rejected ({err.code().name}: {err.details()}); check --bot-token")
                    sys.exit(1)
                log(f"ServeBot disconnected ({err.code().name}: {err.details()}); reconnecting in {backoff:.0f}s")
            except Exception as err:  # noqa: BLE001
                log(f"ServeBot error: {err!r}; reconnecting in {backoff:.0f}s")
            finally:
                if channel is not None:
                    channel.close()
                if sim_env is not None:
                    sim_env.close()
            time.sleep(backoff)
            backoff = min(backoff * 2, 30.0)

    # ------------------------------------------------------------------ メインループ
    def run(self) -> None:
        log(
            f"game={self.game_type} agent={type(self.agent).__name__} sims={self.simulations} "
            f"grpc={self.grpc_address} http={self.http_base} sim={self.sim_address or '-'} "
            f"auth={'yes' if self.credentials else 'no'}"
        )
        self.login()
        log("waiting for rooms with a gRPC External seat...")
        while True:
            seats = set(self.discover())
            with self._lock:
                serving = set(self._streams)
            for game_id, player_id in seats - serving:
                with self._lock:
                    self._streams[(game_id, player_id)] = None  # 次のポーリングで二重起動しないよう先に予約
                threading.Thread(target=self.serve_seat, args=(game_id, player_id), daemon=True).start()
            # 部屋が消えたらストリームを閉じる（サーバーは空室を 5 分で掃除する）
            for key in serving - seats:
                with self._lock:
                    call = self._streams.get(key)
                if call is not None:
                    call.cancel()
            time.sleep(self.poll_interval)


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--checkpoint", required=True)
    p.add_argument("--address", default="localhost:50051", help="ゲームサーバーの gRPC アドレス")
    p.add_argument(
        "--tls",
        action="store_true",
        default=os.environ.get("UGE_GRPC_TLS") == "true",
        help="ゲームサーバーの gRPC に TLS で繋ぐ（サーバーの GRPC_TLS_CERT / GRPC_TLS_KEY。既定: 環境変数 UGE_GRPC_TLS=true）",
    )
    p.add_argument(
        "--tls-ca",
        default=os.environ.get("UGE_GRPC_TLS_CA"),
        help="サーバーの証明書を確かめる CA（PEM）。自己署名の証明書のとき。省略時は OS の信頼する CA（--tls を含意。既定: 環境変数 UGE_GRPC_TLS_CA）",
    )
    p.add_argument(
        "--sim-address",
        default=os.environ.get("UGE_SIM_ADDRESS"),
        help="AlphaZero の木探索（Simulate）に使う学習サーバー（task rl）の gRPC アドレス。例: localhost:50052（既定: 環境変数 UGE_SIM_ADDRESS。無ければ探索しない）",
    )
    p.add_argument("--http", default="http://localhost:3000", help="バックエンドの HTTP アドレス（部屋一覧の取得用）")
    p.add_argument("--simulations", type=int, default=None, help="AlphaZero の探索回数（省略時はチェックポイントの設定、0 = 探索なし）")
    p.add_argument("--poll", type=float, default=2.0, help="部屋一覧を見に行く間隔（秒）")
    p.add_argument("--game-id", default=None, help="この部屋だけを担当する（省略時は同じゲーム種別の全部屋）")
    p.add_argument("--username", default=os.environ.get("UGE_USERNAME"), help="ボット用アカウント（既定: 環境変数 UGE_USERNAME）。通常モードのバックエンドでは必須")
    p.add_argument("--password", default=os.environ.get("UGE_PASSWORD"), help="ボット用アカウントのパスワード（既定: 環境変数 UGE_PASSWORD）")
    p.add_argument("--bot-token", default=os.environ.get("UGE_BOT_TOKEN"), help="登録済みボットのトークン ugeb_...（既定: 環境変数 UGE_BOT_TOKEN）。指定すると ServeBot モードで動く")
    p.add_argument(
        "--evaluate",
        action="store_true",
        help="登録済みボット（--bot-token）として局面の評価の依頼も受け付ける（リプレイの解析の評価器になる）",
    )
    p.add_argument("--device", default=None)
    args = p.parse_args()
    if bool(args.username) != bool(args.password):
        p.error("--username and --password must be given together")
    if args.evaluate and not args.bot_token:
        p.error("--evaluate needs --bot-token (only registered bots can be evaluators)")

    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    grpc_credentials = tls_credentials(args.tls_ca) if args.tls or args.tls_ca else None
    if grpc_credentials is None and not is_loopback_address(args.address):
        log(
            f"warning: connecting to {args.address} without TLS — the token is sent in plain text. "
            "Use --tls if the server has GRPC_TLS_CERT / GRPC_TLS_KEY set"
        )

    agent, meta = load_checkpoint(args.checkpoint, device=args.device)
    log(f"loaded {args.checkpoint}: format={meta['format']} game={meta['game_type']}")
    server = ModelBotServer(
        agent,
        meta,
        grpc_address=args.address,
        http_base=args.http,
        simulations=args.simulations,
        poll_interval=args.poll,
        game_id=args.game_id,
        credentials=(args.username, args.password) if args.username else None,
        sim_address=args.sim_address,
        evaluate=args.evaluate,
        grpc_credentials=grpc_credentials,
    )
    try:
        if args.bot_token:
            server.run_registered(args.bot_token)
        else:
            server.run()
    except AuthError as err:
        log(f"login failed: {err}")
        sys.exit(1)
    except KeyboardInterrupt:
        log("bye")


if __name__ == "__main__":
    main()
