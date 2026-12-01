import pytest
from app.core.config import Settings
from app.core.security import hash_password, verify_password, create_access_token, decode_access_token
from app.domain.enums import UserRole

def test_password_hashing_and_verification():
    plain = "RaisAdmin@2026"
    hashed = hash_password(plain)
    assert hashed != plain
    assert verify_password(plain, hashed) is True
    assert verify_password("WrongPassword", hashed) is False

def test_jwt_token_generation_and_payload():
    user_id = "test-user-uuid-123"
    role = UserRole.ADMIN.value
    token = create_access_token(subject=user_id, role=role)
    
    payload = decode_access_token(token)
    assert payload is not None
    assert payload["sub"] == user_id
    assert payload["role"] == role
    assert (payload["exp"] - payload["iat"]) >= 43200 * 60


def test_legacy_8h_env_override_enforces_30_day_session(monkeypatch):
    monkeypatch.setenv("ACCESS_TOKEN_EXPIRE_MINUTES", "480")
    cfg = Settings(_env_file=None)
    assert cfg.ACCESS_TOKEN_EXPIRE_MINUTES == 43200

    monkeypatch.setenv("ACCESS_TOKEN_EXPIRE_MINUTES", "")
    cfg_empty = Settings(_env_file=None)
    assert cfg_empty.ACCESS_TOKEN_EXPIRE_MINUTES == 43200
