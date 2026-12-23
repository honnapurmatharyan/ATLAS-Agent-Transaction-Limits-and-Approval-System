import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from atlas import database
from atlas.cart_capture import DEFAULT_EXTENSION_ID
from atlas.main import app
from atlas.schemas import MandateCreate, PurchaseIntent, PurchaseRequest
from atlas.service import AtlasService

EXT_HEADERS = {"Origin": f"chrome-extension://{DEFAULT_EXTENSION_ID}", "X-ATLAS-Extension": "1"}
SHOE = {
    "url": "https://www.nike.in/t/pegasus-41-running-shoes",
    "title": "Nike Pegasus 41 Men's Road Running Shoes",
    "page_price_paise": 1_179_500,
    "price_origin": "json-ld",
    "selected_options": "Colour: Black/White · Size: UK 8",
}


class CartCaptureTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory(dir=database.DATA_DIR)
        self.db_patch = patch.object(database, "DB_PATH", Path(self.temp_dir.name) / "test.sqlite3")
        self.db_patch.start()
        database.initialize_database()
        self.client = TestClient(app)

    def tearDown(self):
        self.db_patch.stop()
        self.temp_dir.cleanup()

    def test_web_pages_and_other_origins_cannot_add_items(self):
        for headers in ({}, {"Origin": "https://www.nike.in", "X-ATLAS-Extension": "1"},
                        {"Origin": "chrome-extension://someotherextensionid", "X-ATLAS-Extension": "1"},
                        {"Origin": EXT_HEADERS["Origin"]}):
            with self.subTest(headers=headers):
                self.assertEqual(self.client.post("/api/cart/capture", json=SHOE, headers=headers).status_code, 403)
        self.assertIsNone(self.client.get("/api/cart/latest").json()["capture"])

    def test_trusted_and_unknown_sellers_are_labeled(self):
        for url, tier in (("https://www.amazon.in/dp/B0TEST", "trusted"), ("https://www.smallsneakers.in/p/1", "unknown")):
            with self.subTest(url=url):
                response = self.client.post("/api/cart/capture", json={**SHOE, "url": url}, headers=EXT_HEADERS)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.json()["seller_trust"], tier)

    def test_lookalike_and_unsafe_pages_are_rejected(self):
        for url in ("https://amaz0n-deals.in/dp/B0TEST", "https://www.nike.in.evil.example/x", "http://www.nike.in/x",
                    "https://www.apple.com/us/shop/buy-iphone", "https://xn--amzon-9ra.in/x", "https://10.0.0.5/x"):
            with self.subTest(url=url):
                response = self.client.post("/api/cart/capture", json={**SHOE, "url": url}, headers=EXT_HEADERS)
                self.assertEqual(response.status_code, 422)

    def test_capture_becomes_latest_cart_item_and_can_be_dismissed(self):
        captured = self.client.post("/api/cart/capture", json=SHOE, headers=EXT_HEADERS)
        self.assertEqual(captured.status_code, 200)
        latest = self.client.get("/api/cart/latest", params={"category": "shoes"}).json()["capture"]
        self.assertEqual(latest["candidate_id"], captured.json()["capture_id"])
        self.assertEqual(latest["page_price_paise"], 1_179_500)
        self.assertEqual(latest["page_options"], SHOE["selected_options"])
        self.assertTrue(latest["category_match"])
        self.assertEqual(self.client.post(f"/api/cart/captures/{latest['candidate_id']}/dismiss").status_code, 200)
        self.assertIsNone(self.client.get("/api/cart/latest").json()["capture"])

    def test_price_text_fallback_uses_explicit_inr_only(self):
        body = {**SHOE, "page_price_paise": None, "price_text": "MRP : ₹ 11,795.00", "price_origin": "page-text"}
        self.assertEqual(self.client.post("/api/cart/capture", json=body, headers=EXT_HEADERS).json()["page_price_paise"], 1_179_500)
        body = {**SHOE, "page_price_paise": None, "price_text": "11795", "price_origin": "page-text"}
        self.assertIsNone(self.client.post("/api/cart/capture", json=body, headers=EXT_HEADERS).json()["page_price_paise"])

    def test_captured_item_goes_through_the_normal_gate_and_review(self):
        capture_id = self.client.post("/api/cart/capture", json=SHOE, headers=EXT_HEADERS).json()["capture_id"]
        service = AtlasService()
        mandate = service.create_mandate(MandateCreate(max_total_paise=1_500_000, max_per_transaction_paise=1_500_000,
                                                       duration_days=30, approved_sellers=["www.nike.in"]))
        request = dict(mandate_id=mandate.mandate_id, request="Black running shoes", candidate_id=capture_id,
                       confirmed_price_paise=1_179_500, price_checked_by_user=True,
                       selected_options=SHOE["selected_options"])
        over_budget = service.create_proposal(PurchaseRequest(**request, intent=PurchaseIntent(
            category="shoes", required_features=[], max_price_paise=1_000_000)))
        self.assertEqual(over_budget.policy_status, "blocked")
        self.assertIn("OVER_USER_BUDGET", over_budget.reason_codes)
        wrong_category = service.create_proposal(PurchaseRequest(**request, intent=PurchaseIntent(
            category="laptop", required_features=[], max_price_paise=1_500_000)))
        self.assertIn("CATEGORY_MISMATCH", wrong_category.reason_codes)
        proposal = service.create_proposal(PurchaseRequest(**request, intent=PurchaseIntent(
            category="shoes", required_features=[], max_price_paise=1_500_000)))
        self.assertEqual(proposal.policy_status, "pending_review")
        self.assertEqual(proposal.product.capture_source, "extension")
        self.assertEqual(proposal.product.page_price_paise, 1_179_500)
        self.assertEqual(service.review(proposal.proposal_id, "approve").status, "approved")


if __name__ == "__main__":
    unittest.main()
