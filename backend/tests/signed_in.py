"""Helpers for tests that act as one signed-in user. test_accounts.py tests signing in itself."""
from fastapi.testclient import TestClient

from atlas.main import app, require_login
from atlas.payment_rail import open_wallet
from atlas.service import AtlasService

USER = "test-user"


def user_service() -> AtlasService:
    open_wallet(USER)
    return AtlasService(USER)


def signed_in_client(test) -> TestClient:
    open_wallet(USER)
    app.dependency_overrides[require_login] = lambda: USER
    test.addCleanup(app.dependency_overrides.clear)
    return TestClient(app)
