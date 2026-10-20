"""uge_rl.serve: ゲームサーバーの gRPC に TLS で繋ぐ設定"""

import grpc
import pytest

from uge_rl.serve import is_loopback_address, tls_credentials


@pytest.mark.parametrize(
    "address, expected",
    [
        ("localhost:50051", True),
        ("127.0.0.1:50051", True),
        ("[::1]:50051", True),
        ("example.com:50051", False),
        ("10.0.0.5:50051", False),
    ],
)
def test_is_loopback_address(address: str, expected: bool) -> None:
    assert is_loopback_address(address) is expected


def test_tls_credentials(tmp_path) -> None:
    assert isinstance(tls_credentials(), grpc.ChannelCredentials)
    with pytest.raises(FileNotFoundError):
        tls_credentials(str(tmp_path / "missing.pem"))
