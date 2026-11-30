import pytest

from atlas_cloud import auth


def _patch(monkeypatch, claims=None, exc=None):
    def fake(token, request, audience=None):
        assert token == "tok" and audience == "aud"
        if exc:
            raise exc
        return claims

    monkeypatch.setattr(auth.id_token, "verify_oauth2_token", fake)


OK = {"email": "sa@x.iam", "email_verified": True}


def test_missing_header():
    with pytest.raises(PermissionError):
        auth.verify_push_token(None, "aud", ["sa@x.iam"])


def test_wrong_scheme(monkeypatch):
    _patch(monkeypatch, OK)
    with pytest.raises(PermissionError):
        auth.verify_push_token("Basic tok", "aud", ["sa@x.iam"])


def test_wrong_email(monkeypatch):
    _patch(monkeypatch, {"email": "evil@x", "email_verified": True})
    with pytest.raises(PermissionError):
        auth.verify_push_token("Bearer tok", "aud", ["sa@x.iam"])


def test_unverified_email(monkeypatch):
    _patch(monkeypatch, {"email": "sa@x.iam", "email_verified": False})
    with pytest.raises(PermissionError):
        auth.verify_push_token("Bearer tok", "aud", ["sa@x.iam"])


def test_invalid_token(monkeypatch):
    _patch(monkeypatch, exc=ValueError("bad"))
    with pytest.raises(PermissionError):
        auth.verify_push_token("Bearer tok", "aud", ["sa@x.iam"])


def test_success(monkeypatch):
    _patch(monkeypatch, OK)
    auth.verify_push_token("Bearer tok", "aud", ["sa@x.iam"])


def test_request_object_is_reused(monkeypatch):
    seen = []

    def fake(token, request, audience=None):
        seen.append(request)
        return OK

    monkeypatch.setattr(auth.id_token, "verify_oauth2_token", fake)
    for _ in range(2):
        auth.verify_push_token("Bearer tok", "aud", ["sa@x.iam"])
    assert seen[0] is seen[1] is auth._REQUEST
