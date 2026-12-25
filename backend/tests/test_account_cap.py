"""The most an account can pay in 30 days, whatever happens to its limits, and changing a limit in one step."""
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from atlas import bank_store, database
from atlas.schemas import MandateCreate, PurchaseIntent, PurchaseRequest
from signed_in import ACCOUNT, HOME, user_service


class AccountCapTests(unittest.TestCase):
    """The savings account may pay 10,000 rupees in 30 days. The demo backpack costs 2,499."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=database.DATA_DIR)
        self.addCleanup(self.temp.cleanup)
        path = patch.object(database, "DB_PATH", Path(self.temp.name) / "atlas.sqlite3")
        path.start()
        self.addCleanup(path.stop)
        database.initialize_database()
        self.service = user_service(self)
        with bank_store._connect() as conn:
            conn.execute("UPDATE bank_accounts SET account_type='savings'")

    def limit(self, rupees, **more):
        return self.service.create_mandate(MandateCreate(bank_account_id=ACCOUNT, max_total_paise=rupees * 100,
                                                         max_per_transaction_paise=rupees * 100, duration_days=30, **more))

    def propose(self, mandate):
        return self.service.create_proposal(PurchaseRequest(mandate_id=mandate.mandate_id, request="Black backpack",
                                                            intent=PurchaseIntent(category="backpack", max_price_paise=300_000)))

    def pay(self, mandate, times=1):
        for _ in range(times):
            self.assertEqual(self.service.review(self.propose(mandate).proposal_id, "approve", HOME).status, "approved")

    def move_payments_back(self, days):
        with database.database() as conn:
            conn.execute("UPDATE payments SET created_at=?", ((datetime.now(UTC) - timedelta(days=days)).isoformat(),))

    def wallet(self):
        return self.service.wallet_snapshot()[0]

    def test_a_new_limit_does_not_restart_the_cap(self):
        first = self.limit(10_000)
        self.pay(first, 3)  # 7,497
        self.service.revoke_mandate(first.mandate_id)
        self.assertEqual((self.wallet()["spent_30_days_paise"], self.wallet()["limit_left_paise"]), (749_700, 250_300))
        with self.assertRaisesRegex(ValueError, "at most ₹2,503 now"):
            self.limit(10_000)
        second = self.limit(2_503)
        self.pay(second)
        self.assertEqual(self.wallet()["limit_left_paise"], 400)
        self.move_payments_back(31)
        self.service.revoke_mandate(second.mandate_id)
        self.assertEqual(self.limit(10_000).status, "active")

    def test_an_older_limit_is_held_to_the_cap_when_proposing_and_paying(self):
        """Limits made before this rule could add up to more than the cap."""
        first = self.limit(10_000)
        self.pay(first, 3)
        self.service.revoke_mandate(first.mandate_id)
        self.move_payments_back(31)
        second = self.limit(10_000)
        waiting = self.propose(second)
        self.assertEqual(waiting.policy_status, "pending_review")
        self.move_payments_back(1)
        self.pay(second)  # 9,996 in all
        self.assertIn("OVER_ACCOUNT_30_DAY_CAP", self.propose(second).reason_codes)
        blocked = self.service.review(waiting.proposal_id, "approve", HOME)
        self.assertEqual((blocked.status, "OVER_ACCOUNT_30_DAY_CAP" in blocked.message), ("blocked", True))

    def test_replacing_a_limit_is_one_step(self):
        old = self.limit(5_000)
        self.pay(old)
        with self.assertRaisesRegex(ValueError, "at most ₹7,501 now"):
            self.limit(9_000, replaces_mandate_id=old.mandate_id)
        with patch.object(self.service.payment_rail, "reserve", side_effect=ValueError("INSUFFICIENT_SIMULATED_BALANCE")), self.assertRaises(ValueError):
            self.limit(6_000, replaces_mandate_id=old.mandate_id)
        kept = self.service.get_mandate(old.mandate_id)
        self.assertEqual((kept.status, kept.reserve_remaining_paise), ("active", 250_100))
        with self.assertRaisesRegex(ValueError, "already has a spending limit"):
            self.limit(6_000, replaces_mandate_id="another")
        new = self.limit(6_000, replaces_mandate_id=old.mandate_id)
        self.assertEqual((self.service.get_mandate(old.mandate_id).status, new.status), ("revoked", "active"))
        self.assertEqual(self.wallet()["reserved_paise"], 600_000)

    def test_an_account_that_paid_lately_cannot_be_removed(self):
        mandate = self.limit(5_000)
        self.pay(mandate)
        with self.assertRaisesRegex(ValueError, "can be removed from"):
            self.service.close_bank_account(ACCOUNT)
        self.assertEqual(self.service.get_mandate(mandate.mandate_id).status, "active")
        self.move_payments_back(31)
        self.service.close_bank_account(ACCOUNT)
        self.assertEqual(self.service.get_mandate(mandate.mandate_id).status, "revoked")


if __name__ == "__main__":
    unittest.main()
