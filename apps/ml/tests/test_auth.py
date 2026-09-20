"""auth.py（ログインと gRPC メタデータへのトークン付与）の単体テスト。サーバー不要。"""

from __future__ import annotations

import io
import json
import urllib.error
import urllib.request

import grpc
import pytest

from uge_rl.auth import AuthError, AuthInterceptor, login


class _FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        self.close()


def test_login_posts_credentials_and_returns_token(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: dict = {}

    def fake_urlopen(req: urllib.request.Request, timeout: float):
        seen["url"] = req.full_url
        seen["method"] = req.get_method()
        seen["body"] = json.loads(req.data.decode("utf-8"))
        seen["content_type"] = req.get_header("Content-type")
        return _FakeResponse(json.dumps({"token": "tok", "userId": "bot"}).encode("utf-8"))

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    assert login("http://localhost:3000/", "bot", "secret-pass") == "tok"
    assert seen == {
        "url": "http://localhost:3000/auth/login",
        "method": "POST",
        "body": {"username": "bot", "password": "secret-pass"},
        "content_type": "application/json",
    }


def test_login_raises_auth_error_with_server_code(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake_urlopen(req: urllib.request.Request, timeout: float):
        body = json.dumps({"error": "Invalid username or password", "code": "INVALID_CREDENTIALS"}).encode()
        raise urllib.error.HTTPError(req.full_url, 401, "Unauthorized", {}, io.BytesIO(body))

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    with pytest.raises(AuthError) as excinfo:
        login("http://localhost:3000", "bot", "wrong")
    assert excinfo.value.code == "INVALID_CREDENTIALS"
    assert excinfo.value.status == 401
    assert "Invalid username or password" in str(excinfo.value)


def test_login_network_error(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake_urlopen(req: urllib.request.Request, timeout: float):
        raise urllib.error.URLError("connection refused")

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    with pytest.raises(AuthError) as excinfo:
        login("http://localhost:3000", "bot", "x")
    assert excinfo.value.code == "NETWORK"


class _Details(grpc.ClientCallDetails):
    def __init__(self, metadata=None) -> None:
        self.method = "/universal_game_engine.GameService/SubmitTurn"
        self.timeout = 1.0
        self.metadata = metadata
        self.credentials = None
        self.wait_for_ready = None
        self.compression = None


def test_interceptor_adds_bearer_token_from_provider() -> None:
    tokens = ["first"]
    interceptor = AuthInterceptor(lambda: tokens[0])
    captured: list = []

    def continuation(details, request):
        captured.append((details, request))
        return "result"

    assert interceptor.intercept_unary_unary(continuation, _Details(), "req") == "result"
    details, request = captured[0]
    assert request == "req"
    assert details.metadata == [("authorization", "Bearer first")]
    assert details.method == "/universal_game_engine.GameService/SubmitTurn"
    assert details.timeout == 1.0

    # 再ログイン後は同じインターセプタが新しいトークンを付ける（既存の authorization は置き換える）
    tokens[0] = "second"
    interceptor.intercept_unary_stream(continuation, _Details([("authorization", "Bearer stale"), ("x", "y")]), "req")
    assert captured[1][0].metadata == [("x", "y"), ("authorization", "Bearer second")]


def test_interceptor_leaves_metadata_untouched_without_token() -> None:
    interceptor = AuthInterceptor(lambda: None)
    original = _Details([("x", "y")])
    captured: list = []
    interceptor.intercept_unary_unary(lambda d, r: captured.append(d), original, "req")
    assert captured[0] is original
