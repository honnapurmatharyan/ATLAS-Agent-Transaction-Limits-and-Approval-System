import hashlib
import json
import sqlite3
from datetime import UTC, datetime
from contextlib import contextmanager
from pathlib import Path
from collections.abc import Iterator
from uuid import uuid4


DATA_DIR = Path(__file__).resolve().parents[1] / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "atlas.sqlite3"


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=10, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


@contextmanager
def database() -> Iterator[sqlite3.Connection]:
    conn = connect()
    try:
        yield conn
    finally:
        conn.close()


AUDIT_GENESIS_HASH = "0" * 64


def _audit_hash(prev_hash: str, seq: int, event_id: str, event_type: str, mandate_id: str | None,
                proposal_id: str | None, decision: str | None, details_json: str, created_at: str) -> str:
    material = json.dumps([prev_hash, seq, event_id, event_type, mandate_id, proposal_id, decision,
                           details_json, created_at], separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(material.encode("utf-8")).hexdigest()


def append_audit_event(conn: sqlite3.Connection, event_type: str, mandate_id: str | None, proposal_id: str | None,
                       decision: str | None, details: dict, created_at: str | None = None) -> str:
    """Append one audit event to the hash chain. Each event's hash covers the previous event's
    hash, so editing, deleting or reordering a past event breaks verify_audit_chain()."""
    own_transaction = not conn.in_transaction
    if own_transaction:
        conn.execute("BEGIN IMMEDIATE")
    try:
        last = conn.execute("SELECT seq,event_hash FROM audit_events WHERE seq IS NOT NULL ORDER BY seq DESC LIMIT 1").fetchone()
        seq = last["seq"] + 1 if last else 1
        prev_hash = last["event_hash"] if last else AUDIT_GENESIS_HASH
        event_id = str(uuid4())
        created = created_at or datetime.now(UTC).isoformat()
        details_json = json_dump(details)
        event_hash = _audit_hash(prev_hash, seq, event_id, event_type, mandate_id, proposal_id, decision, details_json, created)
        conn.execute(
            """INSERT INTO audit_events(event_id,event_type,mandate_id,proposal_id,decision,details_json,created_at,
            seq,prev_hash,event_hash) VALUES (?,?,?,?,?,?,?,?,?,?)""",
            (event_id, event_type, mandate_id, proposal_id, decision, details_json, created, seq, prev_hash, event_hash),
        )
        if own_transaction:
            conn.commit()
        return event_id
    except BaseException:
        if own_transaction:
            conn.rollback()
        raise


def verify_audit_chain(conn: sqlite3.Connection) -> dict:
    """Recompute the audit hash chain. Returns {valid, event_count, head_hash, first_invalid_seq, problem}."""
    expected_prev, expected_seq, count = AUDIT_GENESIS_HASH, 1, 0
    if conn.execute("SELECT COUNT(*) FROM audit_events WHERE seq IS NULL OR event_hash IS NULL").fetchone()[0]:
        return {"valid": False, "event_count": 0, "head_hash": None, "first_invalid_seq": None,
                "problem": "An audit event is missing from the hash chain."}
    for row in conn.execute("SELECT * FROM audit_events ORDER BY seq"):
        problem = None
        if row["seq"] != expected_seq:
            problem = "An audit event is missing or out of order."
        elif row["prev_hash"] != expected_prev:
            problem = "An audit event does not link to the one before it."
        elif row["event_hash"] != _audit_hash(row["prev_hash"], row["seq"], row["event_id"], row["event_type"],
                                              row["mandate_id"], row["proposal_id"], row["decision"],
                                              row["details_json"], row["created_at"]):
            problem = "An audit event was changed after it was written."
        if problem:
            return {"valid": False, "event_count": count, "head_hash": expected_prev,
                    "first_invalid_seq": row["seq"], "problem": problem}
        expected_prev, expected_seq, count = row["event_hash"], expected_seq + 1, count + 1
    return {"valid": True, "event_count": count, "head_hash": expected_prev, "first_invalid_seq": None, "problem": None}


def _migrate_audit_chain(conn: sqlite3.Connection) -> None:
    """Add hash-chain columns and chain any events written before the chain existed (oldest first)."""
    audit_columns = {row["name"] for row in conn.execute("PRAGMA table_info(audit_events)")}
    for column, ddl in (("seq", "INTEGER"), ("prev_hash", "TEXT"), ("event_hash", "TEXT")):
        if column not in audit_columns:
            conn.execute(f"ALTER TABLE audit_events ADD COLUMN {column} {ddl}")
    conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_audit_seq ON audit_events(seq)")
    unchained = conn.execute("SELECT rowid,* FROM audit_events WHERE seq IS NULL ORDER BY created_at, rowid").fetchall()
    if not unchained:
        return
    conn.execute("BEGIN IMMEDIATE")
    last = conn.execute("SELECT seq,event_hash FROM audit_events WHERE seq IS NOT NULL ORDER BY seq DESC LIMIT 1").fetchone()
    seq, prev_hash = (last["seq"], last["event_hash"]) if last else (0, AUDIT_GENESIS_HASH)
    for row in unchained:
        seq += 1
        event_hash = _audit_hash(prev_hash, seq, row["event_id"], row["event_type"], row["mandate_id"],
                                 row["proposal_id"], row["decision"], row["details_json"], row["created_at"])
        conn.execute("UPDATE audit_events SET seq=?,prev_hash=?,event_hash=? WHERE rowid=?",
                     (seq, prev_hash, event_hash, row["rowid"]))
        prev_hash = event_hash
    conn.commit()


def initialize_database() -> None:
    with database() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS mandates (
                mandate_id TEXT PRIMARY KEY,
                max_total_paise INTEGER NOT NULL CHECK(max_total_paise > 0),
                max_per_transaction_paise INTEGER NOT NULL CHECK(max_per_transaction_paise > 0),
                amount_spent_paise INTEGER NOT NULL DEFAULT 0 CHECK(amount_spent_paise >= 0),
                reserve_remaining_paise INTEGER NOT NULL DEFAULT 0 CHECK(reserve_remaining_paise >= 0),
                released_paise INTEGER NOT NULL DEFAULT 0 CHECK(released_paise >= 0),
                approved_sellers_json TEXT NOT NULL,
                status TEXT NOT NULL CHECK(status IN ('active','revoked','expired')),
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                revoked_at TEXT
            );
            CREATE TABLE IF NOT EXISTS proposals (
                proposal_id TEXT PRIMARY KEY,
                mandate_id TEXT NOT NULL REFERENCES mandates(mandate_id),
                request_text TEXT NOT NULL,
                budget_paise INTEGER NOT NULL,
                intent_json TEXT NOT NULL,
                product_json TEXT NOT NULL,
                policy_status TEXT NOT NULL CHECK(policy_status IN ('pending_review','approved','rejected','blocked')),
                reason_codes_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS payments (
                transaction_id TEXT PRIMARY KEY,
                proposal_id TEXT NOT NULL UNIQUE REFERENCES proposals(proposal_id),
                mandate_id TEXT NOT NULL REFERENCES mandates(mandate_id),
                amount_paise INTEGER NOT NULL CHECK(amount_paise > 0),
                status TEXT NOT NULL CHECK(status = 'simulated'),
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS audit_events (
                event_id TEXT PRIMARY KEY,
                event_type TEXT NOT NULL,
                mandate_id TEXT,
                proposal_id TEXT,
                decision TEXT,
                details_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS search_candidates (
                candidate_id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                url TEXT NOT NULL,
                source_domain TEXT NOT NULL,
                snippet TEXT NOT NULL,
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                inspection_json TEXT,
                inspected_at TEXT
            );
            CREATE TABLE IF NOT EXISTS browse_cache (
                category TEXT PRIMARY KEY,
                items_json TEXT NOT NULL,
                fetched_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS wallet_accounts (
                account_id TEXT PRIMARY KEY,
                owner_name TEXT NOT NULL,
                account_type TEXT NOT NULL CHECK(account_type IN ('customer','merchant')),
                balance_paise INTEGER NOT NULL CHECK(balance_paise >= 0),
                reserved_paise INTEGER NOT NULL DEFAULT 0 CHECK(reserved_paise >= 0 AND reserved_paise <= balance_paise),
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS ledger_entries (
                entry_id TEXT PRIMARY KEY,
                reference_id TEXT NOT NULL,
                account_id TEXT NOT NULL REFERENCES wallet_accounts(account_id),
                entry_type TEXT NOT NULL,
                amount_paise INTEGER NOT NULL CHECK(amount_paise > 0),
                balance_delta_paise INTEGER NOT NULL,
                reserved_delta_paise INTEGER NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS orders (
                order_id TEXT PRIMARY KEY,
                mandate_id TEXT NOT NULL REFERENCES mandates(mandate_id),
                total_paise INTEGER NOT NULL CHECK(total_paise > 0),
                status TEXT NOT NULL CHECK(status IN ('pending_review','approved','rejected','blocked')),
                cart_item_ids_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS cart_items (
                cart_item_id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                category TEXT NOT NULL,
                item_id TEXT NOT NULL,
                name TEXT NOT NULL,
                seller TEXT NOT NULL,
                image_url TEXT,
                typed_price_paise INTEGER CHECK(typed_price_paise IS NULL OR typed_price_paise > 0),
                options TEXT NOT NULL DEFAULT '',
                quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 5),
                added_at TEXT NOT NULL,
                UNIQUE(user_id, category, item_id, options)
            );
            CREATE TABLE IF NOT EXISTS messages (
                message_id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                body TEXT NOT NULL,
                channel TEXT NOT NULL CHECK(channel IN ('queued','screen','telegram')),
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS deliveries (
                purchase_id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                bill_no TEXT NOT NULL,
                placed_at TEXT NOT NULL,
                sealed_address BLOB NOT NULL,
                told_step INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS idx_messages_user ON messages(user_id, created_at);
            CREATE INDEX IF NOT EXISTS idx_proposals_mandate ON proposals(mandate_id, created_at);
            CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_events(created_at);
            CREATE INDEX IF NOT EXISTS idx_ledger_account ON ledger_entries(account_id, created_at);
            """
        )
        # Lightweight forward migration for databases created by earlier prototypes.
        _migrate_audit_chain(conn)
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(mandates)")}
        if "max_per_transaction_paise" not in columns:
            conn.execute("ALTER TABLE mandates ADD COLUMN max_per_transaction_paise INTEGER NOT NULL DEFAULT 100000000")
            conn.execute("UPDATE mandates SET max_per_transaction_paise=max_total_paise")
        if "reserve_remaining_paise" not in columns:
            conn.execute("ALTER TABLE mandates ADD COLUMN reserve_remaining_paise INTEGER NOT NULL DEFAULT 0")
            conn.execute("ALTER TABLE mandates ADD COLUMN released_paise INTEGER NOT NULL DEFAULT 0")
            # Old prototype mandates were only policy records; they held no simulated funds.
            # Close them so none are accidentally treated as funded mandates after upgrade.
            legacy = conn.execute("SELECT mandate_id FROM mandates WHERE status='active'").fetchall()
            migration_time = datetime.now(UTC).isoformat()
            for row in legacy:
                conn.execute("UPDATE mandates SET status='revoked',revoked_at=? WHERE mandate_id=?", (migration_time, row["mandate_id"]))
                append_audit_event(conn, "legacy_mandate_closed", row["mandate_id"], None, "revoked",
                                   {"reason": "Legacy prototype mandate had no simulated funds reserved"}, migration_time)
        proposal_columns = {row["name"] for row in conn.execute("PRAGMA table_info(proposals)")}
        if "intent_json" not in proposal_columns:
            conn.execute("ALTER TABLE proposals ADD COLUMN intent_json TEXT NOT NULL DEFAULT '{}' ")
            rows = conn.execute("SELECT proposal_id,budget_paise,product_json FROM proposals").fetchall()
            for row in rows:
                product = json_load(row["product_json"])
                migrated_intent = {
                    "category": product.get("category", "unspecified"),
                    "required_features": [],
                    "max_price_paise": row["budget_paise"],
                }
                conn.execute("UPDATE proposals SET intent_json=? WHERE proposal_id=?", (json_dump(migrated_intent), row["proposal_id"]))
        # An order from the cart is one proposal for each product, approved and paid together.
        for column, ddl in (("order_id", "TEXT REFERENCES orders(order_id)"), ("quantity", "INTEGER NOT NULL DEFAULT 1 CHECK(quantity > 0)")):
            if column not in proposal_columns:
                conn.execute(f"ALTER TABLE proposals ADD COLUMN {column} {ddl}")
        candidate_columns = {row["name"] for row in conn.execute("PRAGMA table_info(search_candidates)")}
        if "inspection_json" not in candidate_columns:
            conn.execute("ALTER TABLE search_candidates ADD COLUMN inspection_json TEXT")
        if "inspected_at" not in candidate_columns:
            conn.execute("ALTER TABLE search_candidates ADD COLUMN inspected_at TEXT")
        # Extension add-to-cart captures reuse search_candidates so the proposal and
        # approval-time freshness checks apply to them unchanged.
        for column, ddl in (
            ("capture_source", "TEXT"),
            ("page_price_paise", "INTEGER CHECK(page_price_paise IS NULL OR page_price_paise > 0)"),
            ("page_price_origin", "TEXT"),
            ("page_options", "TEXT"),
            ("dismissed_at", "TEXT"),
            ("user_id", "TEXT"),  # whose captured item it is
        ):
            if column not in candidate_columns:
                conn.execute(f"ALTER TABLE search_candidates ADD COLUMN {column} {ddl}")
        # Each wallet and spending limit belongs to one user. Rows from before logins existed have no user
        # until the first person signs in and takes them over (payment_rail.open_wallet).
        for table in ("mandates", "wallet_accounts"):
            if "user_id" not in {row["name"] for row in conn.execute(f"PRAGMA table_info({table})")}:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN user_id TEXT")
        # Later each bank account got its own demo money and limit (payment_rail.open_wallets links old rows).
        for table in ("mandates", "wallet_accounts"):
            if "bank_account_id" not in {row["name"] for row in conn.execute(f"PRAGMA table_info({table})")}:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN bank_account_id TEXT")
        conn.execute("DROP INDEX IF EXISTS idx_wallet_user")
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_bank_account ON wallet_accounts(bank_account_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_mandates_user ON mandates(user_id, created_at)")
        conn.execute("PRAGMA user_version = 12")
        seed_time = datetime.now(UTC).isoformat()
        inserted = conn.execute(
            "INSERT OR IGNORE INTO wallet_accounts(account_id,owner_name,account_type,balance_paise,reserved_paise,created_at) VALUES ('demo-customer','ATLAS Demo Customer','customer',2000000,0,?)",
            (seed_time,),
        )
        if inserted.rowcount:
            conn.execute(
                """INSERT INTO ledger_entries(entry_id,reference_id,account_id,entry_type,amount_paise,balance_delta_paise,reserved_delta_paise,created_at)
                VALUES (?,?,?,?,?,?,?,?)""",
                (str(uuid4()), "sim-genesis", "demo-customer", "SIMULATED_INITIAL_CREDIT", 2_000_000, 2_000_000, 0, seed_time),
            )


def json_dump(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def json_load(value: str) -> object:
    return json.loads(value)
