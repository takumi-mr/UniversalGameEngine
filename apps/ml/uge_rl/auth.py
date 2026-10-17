"""バックエンドの認証（ID / パスワードでログインして JWT を得る）と、gRPC 呼び出しへのトークン付与。

ゲームサーバー（apps/backend）の gRPC はすべて認証が要る。`serve.py` で本番の部屋を相手にするときは、
`POST /auth/login` で得たトークンを `authorization: Bearer <token>` メタデータとして全 RPC に付ける。
学習サーバー（apps/rl-server）は無認証なので、学習ループ（GrpcGameEnv）はトークンを使わない。

    token = login("http://localhost:3000", "bot_account", "password")
    channel = with_auth(grpc.insecure_channel("localhost:50051"), lambda: token)
"""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from collections.abc import Callable

import grpc

TokenProvider = Callable[[], "str | None"]


class AuthError(Exception):
    """ログイン失敗。`code` はバックエンドの機械可読なエラーコード（INVALID_CREDENTIALS 等）。"""

    def __init__(self, message: str, code: str | None = None, status: int | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.status = status


def login(http_base: str, username: str, password: str, timeout: float = 10.0) -> str:
    """`POST /auth/login` でトークンを取る。失敗は AuthError。"""
    url = f"{http_base.rstrip('/')}/auth/login"
    body = json.dumps({"username": username, "password": password}).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            payload = json.load(res)
    except urllib.error.HTTPError as err:
        try:
            detail = json.load(err)
        except ValueError:
            detail = {}
        raise AuthError(
            str(detail.get("error") or f"login failed ({err.code})"),
            code=detail.get("code"),
            status=err.code,
        ) from None
    except (urllib.error.URLError, TimeoutError) as err:
        raise AuthError(f"could not reach {url}: {err}", code="NETWORK") from None
    token = payload.get("token") if isinstance(payload, dict) else None
    if not isinstance(token, str) or not token:
        raise AuthError("login response has no token", code="UNKNOWN")
    return token


class _AuthCallDetails(grpc.ClientCallDetails):
    """ClientCallDetails の差し替え用（grpc.ClientCallDetails は属性を持たない抽象クラス）。"""

    def __init__(self, base: grpc.ClientCallDetails, metadata) -> None:
        self.method = base.method
        self.timeout = base.timeout
        self.metadata = metadata
        self.credentials = base.credentials
        self.wait_for_ready = getattr(base, "wait_for_ready", None)
        self.compression = getattr(base, "compression", None)


class AuthInterceptor(
    grpc.UnaryUnaryClientInterceptor,
    grpc.UnaryStreamClientInterceptor,
    grpc.StreamUnaryClientInterceptor,
    grpc.StreamStreamClientInterceptor,
):
    """全 RPC に `authorization: Bearer <token>` を付ける。

    トークンは呼び出しのたびに `token_provider()` から取るので、期限切れで再ログインしたあとも
    チャネルを張り直さずに新しいトークンが使われる。None を返せばメタデータは付けない。
    """

    def __init__(self, token_provider: TokenProvider) -> None:
        self._token_provider = token_provider

    def _with_auth(self, details: grpc.ClientCallDetails) -> grpc.ClientCallDetails:
        token = self._token_provider()
        if not token:
            return details
        metadata = [m for m in (details.metadata or []) if m[0].lower() != "authorization"]
        metadata.append(("authorization", f"Bearer {token}"))
        return _AuthCallDetails(details, metadata)

    def intercept_unary_unary(self, continuation, details, request):
        return continuation(self._with_auth(details), request)

    def intercept_unary_stream(self, continuation, details, request):
        return continuation(self._with_auth(details), request)

    def intercept_stream_unary(self, continuation, details, request_iterator):
        return continuation(self._with_auth(details), request_iterator)

    def intercept_stream_stream(self, continuation, details, request_iterator):
        return continuation(self._with_auth(details), request_iterator)


def with_auth(channel: grpc.Channel, token_provider: TokenProvider) -> grpc.Channel:
    """チャネルをトークン付与つきで包む。"""
    return grpc.intercept_channel(channel, AuthInterceptor(token_provider))
