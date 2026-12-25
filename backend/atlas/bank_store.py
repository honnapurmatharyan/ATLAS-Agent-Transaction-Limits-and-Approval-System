"""Pretend bank accounts, in their own database (atlas_bank.sqlite3).

ATLAS invents every account number and IFSC, and nothing here accepts one from the user, so a real
bank account cannot be stored. The account holder's name stays in the profile database; this one
knows a user only by a random id. Payments do not use these accounts: they use the demo wallet.
"""
from __future__ import annotations

import secrets
import sqlite3
from contextlib import contextmanager
from datetime import UTC, datetime
from uuid import uuid4

from .database import DATA_DIR

BANK_DB_PATH = DATA_DIR / "atlas_bank.sqlite3"
MAX_ACCOUNTS = 10

# Invented banks. "DEMO" is not a real bank code, so no IFSC here points at a real branch.
# Names must match frontend/src/Account.tsx BANKS.
BANKS = {
    "Banyan Demo Bank": "DEMO0000101",
    "Lotus Demo Bank": "DEMO0000202",
    "Monsoon Demo Bank": "DEMO0000303",
    "Peacock Demo Bank": "DEMO0000404",
}


@contextmanager
def _connect():
    conn = sqlite3.connect(BANK_DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def initialize_bank_store() -> None:
    with _connect() as conn:
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS bank_accounts (
          account_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, bank_name TEXT NOT NULL,
          account_type TEXT NOT NULL CHECK(account_type IN ('savings','current')),
          account_number TEXT NOT NULL UNIQUE CHECK(account_number LIKE '0000%'), ifsc TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_bank_user ON bank_accounts(user_id, created_at);
        """)


def list_accounts(user_id: str) -> list[dict]:
    with _connect() as conn:
        rows = conn.execute("SELECT account_id,bank_name,account_type,account_number,ifsc,created_at "
                            "FROM bank_accounts WHERE user_id=? ORDER BY created_at", (user_id,)).fetchall()
    return [dict(row) for row in rows]


def add_account(user_id: str, bank_name: str, account_type: str) -> dict:
    account = {
        "account_id": str(uuid4()), "bank_name": bank_name, "account_type": account_type,
        "account_number": f"0000{secrets.randbelow(10**8):08d}", "ifsc": BANKS[bank_name],
        "created_at": datetime.now(UTC).isoformat(),
    }
    with _connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        if conn.execute("SELECT COUNT(*) FROM bank_accounts WHERE user_id=?", (user_id,)).fetchone()[0] >= MAX_ACCOUNTS:
            raise ValueError(f"You can add up to {MAX_ACCOUNTS} bank accounts.")
        conn.execute("""INSERT INTO bank_accounts(user_id,account_id,bank_name,account_type,account_number,ifsc,created_at)
                        VALUES(?,?,?,?,?,?,?)""", (user_id, *account.values()))
    return account


def remove_account(user_id: str, account_id: str) -> bool:
    with _connect() as conn:
        return conn.execute("DELETE FROM bank_accounts WHERE user_id=? AND account_id=?",
                            (user_id, account_id)).rowcount == 1
