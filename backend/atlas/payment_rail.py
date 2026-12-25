"""Local fake-money rail. It models reserve, debit, merchant credit, and release only."""

from datetime import UTC, datetime
from uuid import uuid4

from .bank_store import OPENING_BALANCE_PAISE

FIRST_WALLET_ID = "demo-customer"  # seeded by database.py; the first user to sign in owns it


def open_wallets(user_id: str, accounts: list[dict]) -> None:
    """Give each of this user's bank accounts its demo money. Safe to call at any time.

    The first user takes over the wallet, limits and payments from before logins existed, and a wallet
    from before accounts held money becomes the balance of its owner's first savings account.
    """
    from .database import database

    with database() as conn:
        opened = {row[0] for row in conn.execute("SELECT bank_account_id FROM wallet_accounts WHERE user_id=?", (user_id,))}
        if opened and all(a["account_id"] in opened for a in accounts):
            return
        conn.execute("BEGIN IMMEDIATE")
        if conn.execute("UPDATE wallet_accounts SET user_id=? WHERE account_id=? AND user_id IS NULL", (user_id, FIRST_WALLET_ID)).rowcount:
            conn.execute("UPDATE mandates SET user_id=? WHERE user_id IS NULL", (user_id,))
        for account in sorted(accounts, key=lambda a: (a["account_type"] != "savings", a["created_at"])):
            bank_id = account["account_id"]
            if conn.execute("SELECT 1 FROM wallet_accounts WHERE bank_account_id=?", (bank_id,)).fetchone():
                continue
            old = conn.execute("SELECT account_id FROM wallet_accounts WHERE user_id=? AND bank_account_id IS NULL", (user_id,)).fetchone()
            if old and account["account_type"] == "savings":
                conn.execute("UPDATE wallet_accounts SET bank_account_id=? WHERE account_id=?", (bank_id, old["account_id"]))
                conn.execute("UPDATE mandates SET bank_account_id=? WHERE user_id=? AND bank_account_id IS NULL", (bank_id, user_id))
                continue
            amount, now = OPENING_BALANCE_PAISE[account["account_type"]], datetime.now(UTC).isoformat()
            conn.execute(
                "INSERT INTO wallet_accounts(account_id,owner_name,account_type,balance_paise,reserved_paise,created_at,user_id,bank_account_id) VALUES (?,'ATLAS Demo Customer','customer',?,0,?,?,?)",
                (f"bank:{bank_id}", amount, now, user_id, bank_id))
            SimulatedUPIRail._ledger(conn, "sim-genesis", f"bank:{bank_id}", "SIMULATED_INITIAL_CREDIT", amount, amount, 0, now)
        conn.commit()


def _customer(conn, mandate_id: str):
    """The demo money of the bank account this mandate is for. A payment can only ever debit that account.
    IS also matches a mandate and wallet from before users or bank accounts existed."""
    account = conn.execute(
        """SELECT w.* FROM wallet_accounts w JOIN mandates m ON m.user_id IS w.user_id AND m.bank_account_id IS w.bank_account_id
        WHERE m.mandate_id=? AND w.account_type='customer'""", (mandate_id,)).fetchone()
    if account is None:
        raise RuntimeError("Simulated customer wallet is not initialized")
    return account


class SimulatedUPIRail:
    """A provider-shaped adapter for ATLAS's local UPI-like sandbox."""

    def reserve(self, conn, mandate_id: str, amount_paise: int, timestamp: str) -> None:
        account = _customer(conn, mandate_id)
        available = account["balance_paise"] - account["reserved_paise"]
        if amount_paise > available:
            raise ValueError("INSUFFICIENT_SIMULATED_BALANCE")
        conn.execute("UPDATE wallet_accounts SET reserved_paise=reserved_paise+? WHERE account_id=?", (amount_paise, account["account_id"]))
        self._ledger(conn, f"mandate:{mandate_id}", account["account_id"], "MANDATE_RESERVE", amount_paise, 0, amount_paise, timestamp)

    def debit_to_merchant(self, conn, mandate_id: str, transaction_id: str, seller: str, amount_paise: int, timestamp: str) -> None:
        customer = _customer(conn, mandate_id)
        if customer["reserved_paise"] < amount_paise or customer["balance_paise"] < amount_paise:
            raise ValueError("INSUFFICIENT_SIMULATED_RESERVE")
        updated = conn.execute(
            "UPDATE wallet_accounts SET balance_paise=balance_paise-?,reserved_paise=reserved_paise-? WHERE account_id=? AND balance_paise>=? AND reserved_paise>=?",
            (amount_paise, amount_paise, customer["account_id"], amount_paise, amount_paise),
        )
        if updated.rowcount != 1:
            raise ValueError("INSUFFICIENT_SIMULATED_RESERVE")
        merchant_id = f"merchant:{seller}"
        conn.execute(
            "INSERT OR IGNORE INTO wallet_accounts(account_id,owner_name,account_type,balance_paise,reserved_paise,created_at) VALUES (?,?, 'merchant',0,0,?)",
            (merchant_id, seller, timestamp),
        )
        conn.execute("UPDATE wallet_accounts SET balance_paise=balance_paise+? WHERE account_id=?", (amount_paise, merchant_id))
        self._ledger(conn, transaction_id, customer["account_id"], "SIMULATED_UPI_DEBIT", amount_paise, -amount_paise, -amount_paise, timestamp)
        self._ledger(conn, transaction_id, merchant_id, "SIMULATED_MERCHANT_CREDIT", amount_paise, amount_paise, 0, timestamp)

    def release_reserve(self, conn, mandate_id: str, amount_paise: int, timestamp: str, reason: str) -> None:
        if amount_paise <= 0:
            return
        account_id = _customer(conn, mandate_id)["account_id"]
        updated = conn.execute(
            "UPDATE wallet_accounts SET reserved_paise=reserved_paise-? WHERE account_id=? AND reserved_paise>=?",
            (amount_paise, account_id, amount_paise),
        )
        if updated.rowcount != 1:
            raise RuntimeError("Simulated wallet reserve did not reconcile with mandate")
        self._ledger(conn, f"mandate:{mandate_id}", account_id, f"MANDATE_RESERVE_RELEASE:{reason}", amount_paise, 0, -amount_paise, timestamp)

    @staticmethod
    def wallet_snapshot(user_id: str) -> list[dict]:
        from .database import database

        with database() as conn:
            rows = conn.execute("SELECT * FROM wallet_accounts WHERE user_id=? AND bank_account_id IS NOT NULL", (user_id,)).fetchall()
        return [{
            "account_id": row["account_id"],
            "bank_account_id": row["bank_account_id"],
            "owner_name": row["owner_name"],
            "balance_paise": row["balance_paise"],
            "reserved_paise": row["reserved_paise"],
            "available_paise": row["balance_paise"] - row["reserved_paise"],
            "account_type": row["account_type"],
        } for row in rows]

    @staticmethod
    def ledger_entries(user_id: str, limit: int = 200) -> list[dict]:
        from .database import database

        with database() as conn:
            rows = conn.execute(
                """SELECT l.*,w.owner_name FROM ledger_entries l JOIN wallet_accounts w USING(account_id)
                WHERE w.user_id=? ORDER BY l.created_at DESC LIMIT ?""",
                (user_id, limit),
            ).fetchall()
        return [{
            "entry_id": row["entry_id"],
            "reference_id": row["reference_id"],
            "account_id": row["account_id"],
            "owner_name": row["owner_name"],
            "entry_type": row["entry_type"],
            "amount_paise": row["amount_paise"],
            "balance_delta_paise": row["balance_delta_paise"],
            "reserved_delta_paise": row["reserved_delta_paise"],
            "created_at": row["created_at"],
        } for row in rows]

    @staticmethod
    def _ledger(conn, reference_id: str, account_id: str, entry_type: str, amount: int, balance_delta: int, reserved_delta: int, timestamp: str) -> None:
        conn.execute(
            """INSERT INTO ledger_entries(entry_id,reference_id,account_id,entry_type,amount_paise,balance_delta_paise,reserved_delta_paise,created_at)
            VALUES (?,?,?,?,?,?,?,?)""",
            (str(uuid4()), reference_id, account_id, entry_type, amount, balance_delta, reserved_delta, timestamp),
        )


rail = SimulatedUPIRail()
