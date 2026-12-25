"""Seller trust labels and how they interact with mandates, one-click, and approval."""
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from atlas import database
from atlas.schemas import MandateCreate, PurchaseIntent, PurchaseRequest
from atlas.seller_trust import assess_url, label_results
from signed_in import HOME, user_service


class SellerLabelTests(unittest.TestCase):
    CASES = {
        "https://www.amazon.in/dp/B0X": "trusted",
        "https://www.flipkart.com/p/itm1": "trusted",
        "https://www.croma.com/p/1": "trusted",
        "https://www.apple.com/in/shop/buy-iphone": "trusted",
        "https://in.puma.com/in/en/pd/x": "trusted",
        "https://www.headphonezone.in/products/x": "unknown",
        "https://pineapple.in/": "unknown",
        "https://pay.amazon.in/": "unknown",
        "https://amaz0n-deals.in/x": "blocked",
        "https://amazoon.in/x": "blocked",
        "https://flipkart.com.offer.shop/x": "blocked",
        "https://www.samsung-india-sale.com/x": "blocked",
        "https://myntra.co.in/": "blocked",
        "https://www.decathl0n.in/": "blocked",
        "https://nike-outlet.in/": "blocked",
        "https://xn--amzon-9ra.in/": "blocked",
        "https://192.168.1.10/shop": "blocked",
        "http://www.croma.com/": "blocked",
        "https://user:pw@www.croma.com/": "blocked",
        "https://www.croma.com:8443/": "blocked",
        "https://www.apple.com/us/shop": "blocked",
    }

    def test_labels(self):
        for url, tier in self.CASES.items():
            with self.subTest(url=url):
                self.assertEqual(assess_url(url).tier, tier, assess_url(url).reason)

    def test_label_results_drops_blocked_and_labels_rest(self):
        out = label_results([{"url": "https://amaz0n-deals.in/x"}, {"url": "https://www.croma.com/p"},
                             {"url": "https://shop.example.in/p"}])
        self.assertEqual([(r["url"], r["seller_trust"]) for r in out],
                         [("https://www.croma.com/p", "trusted"), ("https://shop.example.in/p", "unknown")])
        self.assertEqual(out[0]["allowlisted_site"], "Croma")


class SellerPolicyTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory(dir=database.DATA_DIR)
        self.db_patch = patch.object(database, "DB_PATH", Path(self.temp_dir.name) / "test.sqlite3")
        self.db_patch.start()
        database.initialize_database()
        self.service = user_service(self)

    def tearDown(self):
        self.db_patch.stop()
        self.temp_dir.cleanup()

    def mandate(self, sellers, acknowledged=()):
        return self.service.create_mandate(MandateCreate(bank_account_id="test-account", 
            max_total_paise=500_000, max_per_transaction_paise=300_000, duration_days=30,
            approved_sellers=sellers, acknowledged_unknown_sellers=list(acknowledged)))

    def candidate(self, domain, title="Black Backpack with Laptop Compartment",
                  snippet="Black backpack with a padded laptop compartment. ₹2,500", cid="cand-1"):
        created = datetime.now(UTC)
        with database.database() as conn:
            conn.execute(
                "INSERT INTO search_candidates(candidate_id,title,url,source_domain,snippet,created_at,expires_at) VALUES (?,?,?,?,?,?,?)",
                (cid, title, f"https://{domain}/p/bag", domain, snippet, created.isoformat(),
                 (created + timedelta(minutes=5)).isoformat()))
        return cid

    def request(self, mandate, cid, one_click=False):
        return PurchaseRequest(
            mandate_id=mandate.mandate_id, request="black backpack with laptop compartment", candidate_id=cid,
            confirmed_price_paise=None if one_click else 250_000, price_checked_by_user=not one_click,
            selected_options=None if one_click else "Black", simulation_checkout=one_click,
            intent=PurchaseIntent(category="backpack", required_features=["black", "laptop compartment"],
                                  max_price_paise=300_000))

    def test_unknown_seller_needs_explicit_acknowledgement(self):
        with self.assertRaisesRegex(ValueError, "Acknowledge it explicitly"):
            self.mandate(["www.smallbags.in"])
        mandate = self.mandate(["www.smallbags.in"], acknowledged=["www.smallbags.in"])
        self.assertIn("www.smallbags.in", mandate.approved_sellers)

    def test_lookalike_seller_cannot_enter_a_mandate_even_if_acknowledged(self):
        with self.assertRaisesRegex(ValueError, "cannot be added"):
            self.mandate(["amaz0n-deals.in"], acknowledged=["amaz0n-deals.in"])

    def test_trusted_marketplace_one_click_reaches_review_not_payment(self):
        mandate = self.mandate(["www.amazon.in"])
        proposal = self.service.create_proposal(self.request(mandate, self.candidate("www.amazon.in"), one_click=True))
        self.assertEqual(proposal.policy_status, "pending_review")
        self.assertEqual(proposal.product.seller_trust, "trusted")
        with database.database() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM payments").fetchone()[0], 0)

    def test_unknown_seller_has_no_one_click_but_manual_path_works(self):
        mandate = self.mandate(["www.smallbags.in"], acknowledged=["www.smallbags.in"])
        cid = self.candidate("www.smallbags.in")
        with self.assertRaisesRegex(ValueError, "only available for trusted sellers"):
            self.service.create_proposal(self.request(mandate, cid, one_click=True))
        proposal = self.service.create_proposal(self.request(mandate, cid))
        self.assertEqual(proposal.policy_status, "pending_review")
        self.assertEqual(proposal.product.seller_trust, "unknown")
        self.assertEqual(self.service.review(proposal.proposal_id, "approve", HOME).status, "approved")

    def test_unknown_seller_not_in_mandate_is_blocked(self):
        mandate = self.mandate(["www.amazon.in"])
        proposal = self.service.create_proposal(self.request(mandate, self.candidate("www.smallbags.in")))
        self.assertEqual(proposal.policy_status, "blocked")
        self.assertIn("UNAPPROVED_SELLER", proposal.reason_codes)

    def test_seller_judged_lookalike_after_mandate_is_blocked_at_approval(self):
        mandate = self.mandate(["www.smallbags.in"], acknowledged=["www.smallbags.in"])
        proposal = self.service.create_proposal(self.request(mandate, self.candidate("www.smallbags.in")))
        self.assertEqual(proposal.policy_status, "pending_review")
        with patch("atlas.policy.seller_tier", return_value="blocked"):
            result = self.service.review(proposal.proposal_id, "approve", HOME)
        self.assertEqual(result.status, "blocked")
        self.assertIn("SELLER_BLOCKED_LOOKALIKE_OR_UNSAFE", result.message)


class SellerEndpointTests(unittest.TestCase):
    def test_assess_endpoint(self):
        from atlas.main import app
        client = TestClient(app)
        self.assertEqual(client.get("/api/sellers/assess", params={"url": "https://amaz0n-deals.in/x"}).json()["tier"], "blocked")
        self.assertEqual(client.get("/api/sellers/assess", params={"url": "https://www.flipkart.com/p"}).json()["label"], "Flipkart")


if __name__ == "__main__":
    unittest.main()
