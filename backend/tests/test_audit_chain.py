"""Tamper-evident audit log: every event is hash-chained to the one before it."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from atlas import database
from atlas.schemas import MandateCreate
from atlas.service import AtlasService


class AuditChainTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory(dir=database.DATA_DIR)
        self.db_patch = patch.object(database, "DB_PATH", Path(self.temp_dir.name) / "test.sqlite3")
        self.db_patch.start()
        database.initialize_database()
        service = AtlasService()
        mandate = service.create_mandate(MandateCreate(max_total_paise=500_000, max_per_transaction_paise=500_000,
                                                       duration_days=30))
        service.revoke_mandate(mandate.mandate_id)

    def tearDown(self):
        self.db_patch.stop()
        self.temp_dir.cleanup()

    def verify(self):
        with database.database() as conn:
            return database.verify_audit_chain(conn)

    def test_untouched_log_verifies(self):
        result = self.verify()
        self.assertTrue(result["valid"], result)
        self.assertGreaterEqual(result["event_count"], 2)
        self.assertEqual(len(result["head_hash"]), 64)

    def test_edited_event_is_detected(self):
        with database.database() as conn:
            conn.execute("UPDATE audit_events SET decision='approved' WHERE seq=1")
        result = self.verify()
        self.assertFalse(result["valid"])
        self.assertEqual(result["first_invalid_seq"], 1)

    def test_deleted_event_is_detected(self):
        with database.database() as conn:
            conn.execute("DELETE FROM audit_events WHERE seq=1")
        self.assertFalse(self.verify()["valid"])

    def test_events_written_before_the_chain_are_chained_on_upgrade(self):
        with database.database() as conn:
            conn.execute("""INSERT INTO audit_events(event_id,event_type,mandate_id,proposal_id,decision,details_json,created_at)
                            VALUES ('old','legacy_event',NULL,NULL,'ok','{}','2099-01-01T00:00:00+00:00')""")
        self.assertFalse(self.verify()["valid"])
        database.initialize_database()
        self.assertTrue(self.verify()["valid"])

    def test_verify_endpoint(self):
        from fastapi.testclient import TestClient
        from atlas.main import app
        response = TestClient(app).get("/api/audit/verify")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["valid"])


if __name__ == "__main__":
    unittest.main()
