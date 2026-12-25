"""Helpers for tests that act as one signed-in user. test_accounts.py tests signing in itself."""
from unittest.mock import patch

from fastapi.testclient import TestClient

from atlas import bank_store, database
from atlas.main import app, require_login
from atlas.service import AtlasService

USER, ACCOUNT = "test-user", "test-account"


def user_service(test) -> AtlasService:
    """A user with one current account, which holds the seeded wallet's 20,000 rupees."""
    path = patch.object(bank_store, "BANK_DB_PATH", database.DB_PATH.with_name("bank.sqlite3"))
    path.start()
    test.addCleanup(path.stop)
    bank_store.initialize_bank_store()
    with bank_store._connect() as conn:
        conn.execute("INSERT OR IGNORE INTO bank_accounts VALUES (?,?,'HDFC Bank','current','000000000001','DEMO0000001','2026-01-01')", (ACCOUNT, USER))
    with database.database() as conn:
        conn.execute("UPDATE wallet_accounts SET user_id=?,bank_account_id=? WHERE account_id='demo-customer'", (USER, ACCOUNT))
    return AtlasService(USER)


def signed_in_client(test) -> TestClient:
    user_service(test)
    app.dependency_overrides[require_login] = lambda: USER
    test.addCleanup(app.dependency_overrides.clear)
    return TestClient(app)
