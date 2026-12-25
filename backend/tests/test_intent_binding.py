import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import patch

from atlas import database
from atlas.schemas import MandateCreate, PurchaseIntent, PurchaseRequest
from signed_in import HOME, user_service


class IntentBindingTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory(dir=database.DATA_DIR)
        self.db_patch = patch.object(database, "DB_PATH", Path(self.temp_dir.name) / "test.sqlite3")
        self.db_patch.start()
        database.initialize_database()
        self.service = user_service(self)
        self.mandate = self.service.create_mandate(MandateCreate(
            bank_account_id="test-account",
            max_total_paise=500_000,
            max_per_transaction_paise=300_000,
            duration_days=30,
            approved_sellers=["Atlas Demo Store", "www.apple.com"],
        ))

    def tearDown(self):
        self.db_patch.stop()
        self.temp_dir.cleanup()

    def request(self, intent: PurchaseIntent) -> PurchaseRequest:
        return PurchaseRequest(
            mandate_id=self.mandate.mandate_id,
            request="Find a black backpack with laptop compartment",
            intent=intent,
        )

    def add_live_candidate(self, expires_in_minutes=5, domain="www.apple.com", title="Black Backpack with Laptop Compartment", snippet="Black backpack with a padded laptop compartment, ₹2,500"):
        from datetime import timedelta
        created = datetime.now(UTC)
        candidate_id = "candidate-test"
        with database.database() as conn:
            conn.execute(
                "INSERT INTO search_candidates(candidate_id,title,url,source_domain,snippet,created_at,expires_at) VALUES (?,?,?,?,?,?,?)",
                (candidate_id, title, f"https://{domain}/in/product", domain,
                 snippet, created.isoformat(),
                 (created + timedelta(minutes=expires_in_minutes)).isoformat()),
            )
        return candidate_id

    def live_request(self, candidate_id, price=None, price_checked=True):
        return PurchaseRequest(
            mandate_id=self.mandate.mandate_id,
            request="Find a black backpack with laptop compartment",
            candidate_id=candidate_id,
            confirmed_price_paise=price,
            price_checked_by_user=price_checked,
            selected_options="Black · UK 8",
            intent=PurchaseIntent(category="backpack", required_features=["black", "laptop compartment"], max_price_paise=300_000),
        )

    def test_live_candidate_is_bound_to_proposal_then_approved_through_simulated_rail(self):
        candidate_id = self.add_live_candidate()
        proposal = self.service.create_proposal(self.live_request(candidate_id))
        self.assertEqual(proposal.policy_status, "pending_review")
        self.assertEqual(proposal.product.source_candidate_id, candidate_id)
        self.assertEqual(proposal.product.source_domain, "www.apple.com")
        self.assertEqual(proposal.product.price_paise, 250_000)
        self.assertEqual(proposal.product.selected_options, "Black · UK 8")
        result = self.service.review(proposal.proposal_id, "approve", HOME)
        self.assertEqual(result.status, "approved")

    def test_one_click_simulation_uses_indicative_inr_and_waits_for_review(self):
        candidate_id = self.add_live_candidate(snippet="India backpack price ₹2,499.00")
        proposal = self.service.create_proposal(PurchaseRequest(
            mandate_id=self.mandate.mandate_id,
            request="Find a black backpack with laptop compartment",
            candidate_id=candidate_id,
            simulation_checkout=True,
            intent=PurchaseIntent(category="backpack", required_features=["black"], max_price_paise=300_000),
        ))
        self.assertEqual(proposal.policy_status, "pending_review")
        self.assertEqual(proposal.product.price_paise, 249_900)
        self.assertTrue(proposal.product.simulation_only)
        self.assertIn("not selected", proposal.product.selected_options)

    def test_one_click_simulation_rejects_preview_without_inr_price(self):
        candidate_id = self.add_live_candidate(snippet="Backpack listed at $25")
        with self.assertRaisesRegex(ValueError, "no price of its own"):
            self.service.create_proposal(PurchaseRequest(
                mandate_id=self.mandate.mandate_id,
                request="Find a black backpack with laptop compartment",
                candidate_id=candidate_id,
                simulation_checkout=True,
                intent=PurchaseIntent(category="backpack", required_features=[], max_price_paise=300_000),
            ))

    def test_one_click_simulation_requires_category_in_title(self):
        candidate_id = self.add_live_candidate(title="adidas Samba collection", snippet="Shoes under ₹10,999")
        with self.assertRaisesRegex(ValueError, "does not clearly identify"):
            self.service.create_proposal(PurchaseRequest(
                mandate_id=self.mandate.mandate_id,
                request="Find adidas Samba shoes",
                candidate_id=candidate_id,
                simulation_checkout=True,
                intent=PurchaseIntent(category="shoes", required_features=[], max_price_paise=300_000),
            ))

    def test_live_proposal_requires_confirmed_variant_or_size(self):
        with self.assertRaisesRegex(ValueError, "exact color, size, model"):
            PurchaseRequest(
                mandate_id=self.mandate.mandate_id,
                request="Find a black backpack with laptop compartment",
                candidate_id=self.add_live_candidate(),
                confirmed_price_paise=250_000,
                price_checked_by_user=True,
                intent=PurchaseIntent(category="backpack", required_features=["black"], max_price_paise=300_000),
            )

    def test_approval_blocks_if_selected_options_are_removed(self):
        proposal = self.service.create_proposal(self.live_request(self.add_live_candidate()))
        product = proposal.product.model_dump(mode="json")
        product["selected_options"] = None
        with database.database() as conn:
            conn.execute("UPDATE proposals SET product_json=? WHERE proposal_id=?", (database.json_dump(product), proposal.proposal_id))
        result = self.service.review(proposal.proposal_id, "approve", HOME)
        self.assertEqual(result.status, "blocked")
        self.assertIn("USER_SELECTED_OPTIONS_MISSING", result.message)

    def test_live_candidate_price_over_budget_is_blocked(self):
        proposal = self.service.create_proposal(self.live_request(self.add_live_candidate(snippet="Black backpack with a laptop compartment, ₹3,500")))
        self.assertEqual(proposal.policy_status, "blocked")
        self.assertIn("OVER_USER_BUDGET", proposal.reason_codes)

    def test_a_typed_price_is_never_paid(self):
        priced = self.add_live_candidate()
        for price in (100, 249_900, 250_100):
            with self.assertRaisesRegex(ValueError, "cannot pay a different one"):
                self.service.create_proposal(self.live_request(priced, price=price))
        with database.database() as conn:
            conn.execute("UPDATE search_candidates SET snippet='Black backpack with a laptop compartment'")
        with self.assertRaisesRegex(ValueError, "no price of its own"):
            self.service.create_proposal(self.live_request(priced, price=250_000))

    def test_approval_blocks_a_price_other_than_the_one_atlas_holds(self):
        proposal = self.service.create_proposal(self.live_request(self.add_live_candidate()))
        product = {**proposal.product.model_dump(mode="json"), "price_paise": 100}
        with database.database() as conn:
            conn.execute("UPDATE proposals SET product_json=? WHERE proposal_id=?", (database.json_dump(product), proposal.proposal_id))
        self.assertIn("PRICE_CHANGED", self.service.review(proposal.proposal_id, "approve", HOME).message)

    def test_a_page_that_lists_many_products_cannot_be_paid(self):
        listing = self.add_live_candidate(title="10 Best Backpacks Under 3000")
        with self.assertRaisesRegex(ValueError, "lists many products"):
            self.service.create_proposal(self.live_request(listing))

    def test_live_candidate_category_comes_from_listing_text(self):
        proposal = self.service.create_proposal(self.live_request(self.add_live_candidate(
            title="Wireless Headphones", snippet="Wireless headphones with noise cancellation, ₹2,500",
        )))
        self.assertEqual(proposal.policy_status, "blocked")
        self.assertIn("CATEGORY_MISMATCH", proposal.reason_codes)

    def test_unallowlisted_live_candidate_cannot_be_proposed(self):
        candidate_id = self.add_live_candidate(domain="www.fake-apple.example")
        with self.assertRaisesRegex(ValueError, "blocked as unsafe or a look-alike"):
            self.service.create_proposal(self.live_request(candidate_id))

    def test_live_candidate_expiry_is_rechecked_before_payment(self):
        proposal = self.service.create_proposal(self.live_request(self.add_live_candidate()))
        with database.database() as conn:
            conn.execute("UPDATE search_candidates SET expires_at=? WHERE candidate_id=?", ("2020-01-01T00:00:00+00:00", "candidate-test"))
        result = self.service.review(proposal.proposal_id, "approve", HOME)
        self.assertEqual(result.status, "blocked")
        self.assertIn("LIVE_SEARCH_RESULT_EXPIRED_OR_CHANGED", result.message)

    def test_matching_product_waits_for_user_then_records_one_payment(self):
        proposal = self.service.create_proposal(self.request(PurchaseIntent(
            category="backpack",
            required_features=["black", "laptop compartment"],
            max_price_paise=300_000,
        )))
        self.assertEqual(proposal.policy_status, "pending_review")
        self.assertEqual(proposal.intent.required_features, ["black", "laptop compartment"])

        result = self.service.review(proposal.proposal_id, "approve", HOME)
        retry = self.service.review(proposal.proposal_id, "approve", HOME)
        self.assertEqual(result.status, "approved")
        self.assertEqual(retry.status, "approved")
        with database.database() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM payments").fetchone()[0], 1)
            customer = conn.execute("SELECT * FROM wallet_accounts WHERE account_id='demo-customer'").fetchone()
            merchant = conn.execute("SELECT * FROM wallet_accounts WHERE account_id='merchant:Atlas Demo Store'").fetchone()
            self.assertEqual(customer["balance_paise"], 1_750_100)
            self.assertEqual(customer["reserved_paise"], 250_100)
            self.assertEqual(merchant["balance_paise"], 249_900)
            mandate = conn.execute("SELECT reserve_remaining_paise FROM mandates WHERE mandate_id=?", (self.mandate.mandate_id,)).fetchone()
            self.assertEqual(mandate["reserve_remaining_paise"], 250_100)

    def test_revoke_releases_unused_reserve(self):
        proposal = self.service.create_proposal(self.request(PurchaseIntent(
            category="backpack", required_features=[], max_price_paise=300_000,
        )))
        self.service.review(proposal.proposal_id, "approve", HOME)
        revoked = self.service.revoke_mandate(self.mandate.mandate_id)
        self.assertEqual(revoked.status, "revoked")
        self.assertEqual(revoked.reserve_remaining_paise, 0)
        self.assertEqual(revoked.released_paise, 250_100)
        with database.database() as conn:
            customer = conn.execute("SELECT balance_paise,reserved_paise FROM wallet_accounts WHERE account_id='demo-customer'").fetchone()
        self.assertEqual(customer["reserved_paise"], 0)
        self.assertEqual(customer["balance_paise"], 1_750_100)

    def test_expired_mandate_releases_unused_reserve(self):
        with database.database() as conn:
            conn.execute("UPDATE mandates SET expires_at=? WHERE mandate_id=?", (datetime(2020, 1, 1, tzinfo=UTC).isoformat(), self.mandate.mandate_id))
        expired = next(m for m in self.service.list_mandates() if m.mandate_id == self.mandate.mandate_id)
        self.assertEqual(expired.status, "expired")
        self.assertEqual(expired.released_paise, 500_000)
        with database.database() as conn:
            customer = conn.execute("SELECT reserved_paise FROM wallet_accounts WHERE account_id='demo-customer'").fetchone()
        self.assertEqual(customer["reserved_paise"], 0)

    def limit(self, rupees):
        return self.service.create_mandate(MandateCreate(bank_account_id="test-account", max_total_paise=rupees * 100,
                                                         max_per_transaction_paise=rupees * 100, duration_days=30))

    def test_an_account_has_one_active_limit_at_a_time(self):
        with self.assertRaisesRegex(ValueError, "already has a spending limit"):
            self.limit(1_000)
        self.service.revoke_mandate(self.mandate.mandate_id)
        self.assertEqual(self.limit(1_000).status, "active")

    def test_fake_money_refuses_reserving_more_than_available(self):
        self.service.revoke_mandate(self.mandate.mandate_id)
        with self.assertRaisesRegex(ValueError, "INSUFFICIENT_SIMULATED_BALANCE"):
            self.limit(20_001)
        self.assertEqual(self.limit(20_000).reserve_remaining_paise, 2_000_000)
        with database.database() as conn:
            customer = conn.execute("SELECT balance_paise,reserved_paise FROM wallet_accounts WHERE account_id='demo-customer'").fetchone()
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM mandates").fetchone()[0], 2)
        self.assertEqual(customer["reserved_paise"], 2_000_000)

    def test_demo_proposal_only_offers_an_item_of_the_requested_category(self):
        # The request text says backpack, but the binding intent says headphones: the demo
        # item must follow the intent, never offer a backpack for a headphones purchase.
        proposal = self.service.create_proposal(self.request(PurchaseIntent(
            category="headphones", required_features=[], max_price_paise=300_000,
        )))
        self.assertEqual(proposal.product.category, "headphones")
        self.assertNotIn("CATEGORY_MISMATCH", proposal.reason_codes)

    def test_demo_proposal_without_matching_demo_item_is_refused(self):
        with self.assertRaisesRegex(ValueError, "no demo item for laptop"):
            self.service.create_proposal(PurchaseRequest(
                mandate_id=self.mandate.mandate_id,
                request="Find a black laptop",
                intent=PurchaseIntent(category="laptop", required_features=["black"], max_price_paise=3_000_000),
            ))
        with database.database() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM proposals").fetchone()[0], 0)

    def test_missing_required_feature_is_blocked(self):
        proposal = self.service.create_proposal(self.request(PurchaseIntent(
            category="backpack", required_features=["solar charging"], max_price_paise=300_000,
        )))
        self.assertEqual(proposal.policy_status, "blocked")
        self.assertIn("MISSING_REQUIRED_FEATURE:solar charging", proposal.reason_codes)

    def test_matching_headphones_intent_is_allowed(self):
        proposal = self.service.create_proposal(PurchaseRequest(
            mandate_id=self.mandate.mandate_id,
            request="Find wireless headphones",
            intent=PurchaseIntent(category="headphones", required_features=["wireless"], max_price_paise=300_000),
        ))
        self.assertEqual(proposal.policy_status, "pending_review")
        self.assertEqual(proposal.product.category, "headphones")

    def test_price_above_intent_ceiling_is_blocked(self):
        proposal = self.service.create_proposal(self.request(PurchaseIntent(
            category="backpack", required_features=[], max_price_paise=200_000,
        )))
        self.assertEqual(proposal.policy_status, "blocked")
        self.assertIn("OVER_USER_BUDGET", proposal.reason_codes)

    def test_approval_rechecks_intent_snapshot(self):
        proposal = self.service.create_proposal(self.request(PurchaseIntent(
            category="backpack", required_features=["laptop compartment"], max_price_paise=300_000,
        )))
        with database.database() as conn:
            conn.execute(
                "UPDATE proposals SET intent_json=? WHERE proposal_id=?",
                ('{"category":"headphones","required_features":[],"max_price_paise":300000}', proposal.proposal_id),
            )
        result = self.service.review(proposal.proposal_id, "approve", HOME)
        self.assertEqual(result.status, "blocked")
        with database.database() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM payments").fetchone()[0], 0)


if __name__ == "__main__":
    unittest.main()

