import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from atlas import database


class DatabaseMigrationTests(unittest.TestCase):
    def test_previous_prototype_schema_gets_transaction_cap_and_intent_snapshot(self):
        with tempfile.TemporaryDirectory(dir=database.DATA_DIR) as temp:
            db_path = Path(temp) / "legacy.sqlite3"
            with patch.object(database, "DB_PATH", db_path):
                conn = sqlite3.connect(db_path)
                conn.executescript(
                    """
                    CREATE TABLE mandates (
                        mandate_id TEXT PRIMARY KEY,
                        max_total_paise INTEGER NOT NULL,
                        amount_spent_paise INTEGER NOT NULL DEFAULT 0,
                        approved_sellers_json TEXT NOT NULL,
                        status TEXT NOT NULL,
                        created_at TEXT NOT NULL,
                        expires_at TEXT NOT NULL,
                        revoked_at TEXT
                    );
                    CREATE TABLE proposals (
                        proposal_id TEXT PRIMARY KEY,
                        mandate_id TEXT NOT NULL,
                        request_text TEXT NOT NULL,
                        budget_paise INTEGER NOT NULL,
                        product_json TEXT NOT NULL,
                        policy_status TEXT NOT NULL,
                        reason_codes_json TEXT NOT NULL,
                        created_at TEXT NOT NULL
                    );
                    INSERT INTO mandates VALUES ('m1',400000,0,'["Atlas Demo Store"]','active','2026-01-01T00:00:00+00:00','2026-02-01T00:00:00+00:00',NULL);
                    INSERT INTO proposals VALUES ('p1','m1','old request',300000,'{"category":"backpack"}','pending_review','[]','2026-01-01T00:00:00+00:00');
                    """
                )
                conn.commit()
                conn.close()

                database.initialize_database()
                with database.database() as migrated:
                    mandate = migrated.execute("SELECT max_per_transaction_paise FROM mandates WHERE mandate_id='m1'").fetchone()
                    legacy_status = migrated.execute("SELECT status FROM mandates WHERE mandate_id='m1'").fetchone()["status"]
                    proposal = migrated.execute("SELECT intent_json FROM proposals WHERE proposal_id='p1'").fetchone()
                    migration_event = migrated.execute("SELECT COUNT(*) FROM audit_events WHERE event_type='legacy_mandate_closed'").fetchone()[0]

                self.assertEqual(mandate["max_per_transaction_paise"], 400000)
                self.assertEqual(legacy_status, "revoked")
                self.assertEqual(migration_event, 1)
                self.assertEqual(database.json_load(proposal["intent_json"]), {
                    "category": "backpack", "required_features": [], "max_price_paise": 300000,
                })


if __name__ == "__main__":
    unittest.main()
