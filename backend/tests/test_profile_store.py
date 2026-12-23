import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from atlas import profile_store
from atlas.schemas import LocalProfileInput, RetailerConsentInput


class ProfileStoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path_patch = patch.object(profile_store, "PROFILE_DB_PATH", Path(self.temp.name) / "profile.sqlite3")
        self.path_patch.start()
        profile_store.initialize_profile_store()

    def tearDown(self):
        self.path_patch.stop()
        self.temp.cleanup()

    @unittest.skipUnless(os.name == "nt", "DPAPI is Windows-specific")
    def test_profile_is_encrypted_on_disk_and_round_trips(self):
        profile_store.save_profile("Atlas Test Person", "private@example.test", "+910000000000")
        conn = sqlite3.connect(profile_store.PROFILE_DB_PATH)
        raw = conn.execute("SELECT encrypted_payload FROM profile WHERE profile_id=1").fetchone()[0]
        conn.close()
        self.assertNotIn(b"private@example.test", raw)
        self.assertEqual(profile_store.read_profile()["email"], "private@example.test")

    def test_explicit_storage_consent_and_nonempty_details_are_required(self):
        with self.assertRaises(ValueError):
            LocalProfileInput(full_name="Person", save_consent=False)
        with self.assertRaises(ValueError):
            LocalProfileInput(save_consent=True)

    def test_retailer_consent_schema_limits_shared_fields(self):
        consent = RetailerConsentInput(host="www.adidas.co.in", fields=["email"], consent=True)
        self.assertEqual(consent.fields, ["email"])
        with self.assertRaises(ValueError):
            RetailerConsentInput(host="www.adidas.co.in", fields=["password"], consent=True)
        with self.assertRaises(ValueError):
            RetailerConsentInput(host="www.adidas.co.in", fields=["email"], consent=False)


if __name__ == "__main__":
    unittest.main()
