"""Local fake-money rail. It models reserve, debit, merchant credit, and release only."""

from uuid import uuid4

CUSTOMER_ACCOUNT_ID = "demo-customer"


class SimulatedUPIRail:
    """A provider-shaped adapter for ATLAS's local UPI-like sandbox."""

    def reserve(self, conn, mandate_id: str, amount_paise: int, timestamp: str) -> None:
        account = conn.execute("SELECT * FROM wallet_accounts WHERE account_id=?", (CUSTOMER_ACCOUNT_ID,)).fetchone()
        if account is None:
            raise RuntimeError("Simulated customer wallet is not initialized")
        available = account["balance_paise"] - account["reserved_paise"]
        if amount_paise > available:
            raise ValueError("INSUFFICIENT_SIMULATED_BALANCE")
        conn.execute("UPDATE wallet_accounts SET reserved_paise=reserved_paise+? WHERE account_id=?", (amount_paise, CUSTOMER_ACCOUNT_ID))
        self._ledger(conn, f"mandate:{mandate_id}", CUSTOMER_ACCOUNT_ID, "MANDATE_RESERVE", amount_paise, 0, amount_paise, timestamp)

    def debit_to_merchant(self, conn, mandate_id: str, transaction_id: str, seller: str, amount_paise: int, timestamp: str) -> None:
        customer = conn.execute("SELECT * FROM wallet_accounts WHERE account_id=?", (CUSTOMER_ACCOUNT_ID,)).fetchone()
        if customer is None or customer["reserved_paise"] < amount_paise or customer["balance_paise"] < amount_paise:
            raise ValueError("INSUFFICIENT_SIMULATED_RESERVE")
        updated = conn.execute(
            "UPDATE wallet_accounts SET balance_paise=balance_paise-?,reserved_paise=reserved_paise-? WHERE account_id=? AND balance_paise>=? AND reserved_paise>=?",
            (amount_paise, amount_paise, CUSTOMER_ACCOUNT_ID, amount_paise, amount_paise),
        )
        if updated.rowcount != 1:
            raise ValueError("INSUFFICIENT_SIMULATED_RESERVE")
        merchant_id = f"merchant:{seller}"
        conn.execute(
            "INSERT OR IGNORE INTO wallet_accounts(account_id,owner_name,account_type,balance_paise,reserved_paise,created_at) VALUES (?,?, 'merchant',0,0,?)",
            (merchant_id, seller, timestamp),
        )
        conn.execute("UPDATE wallet_accounts SET balance_paise=balance_paise+? WHERE account_id=?", (amount_paise, merchant_id))
        self._ledger(conn, transaction_id, CUSTOMER_ACCOUNT_ID, "SIMULATED_UPI_DEBIT", amount_paise, -amount_paise, -amount_paise, timestamp)
        self._ledger(conn, transaction_id, merchant_id, "SIMULATED_MERCHANT_CREDIT", amount_paise, amount_paise, 0, timestamp)

    def release_reserve(self, conn, mandate_id: str, amount_paise: int, timestamp: str, reason: str) -> None:
        if amount_paise <= 0:
            return
        updated = conn.execute(
            "UPDATE wallet_accounts SET reserved_paise=reserved_paise-? WHERE account_id=? AND reserved_paise>=?",
            (amount_paise, CUSTOMER_ACCOUNT_ID, amount_paise),
        )
        if updated.rowcount != 1:
            raise RuntimeError("Simulated wallet reserve did not reconcile with mandate")
        self._ledger(conn, f"mandate:{mandate_id}", CUSTOMER_ACCOUNT_ID, f"MANDATE_RESERVE_RELEASE:{reason}", amount_paise, 0, -amount_paise, timestamp)

    @staticmethod
    def wallet_snapshot() -> list[dict]:
        from .database import database

        with database() as conn:
            rows = conn.execute("SELECT * FROM wallet_accounts ORDER BY account_type,owner_name").fetchall()
        return [{
            "account_id": row["account_id"],
            "owner_name": row["owner_name"],
            "balance_paise": row["balance_paise"],
            "reserved_paise": row["reserved_paise"],
            "available_paise": row["balance_paise"] - row["reserved_paise"],
            "account_type": row["account_type"],
        } for row in rows]

    @staticmethod
    def ledger_entries(limit: int = 200) -> list[dict]:
        from .database import database

        with database() as conn:
            rows = conn.execute(
                """SELECT l.*,w.owner_name FROM ledger_entries l JOIN wallet_accounts w USING(account_id)
                ORDER BY l.created_at DESC LIMIT ?""",
                (limit,),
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
