"""Category browsing: saved results are shared, only trusted product pages show, and nothing is payable until chosen."""
import json
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from atlas import browse, database, web_search

FLIPKART = "https://www.flipkart.com/"
PHOTO = "https://rukminim2.flixcart.com/image/300/300/xif0q/mouse/a.jpeg?q=70"


def mouse_results(query, _budget, trusted_only=False):
    assert trusted_only
    return [
        {"candidate_id": "1", "title": "Logitech M331 Wireless Mouse - Buy Logitech M331 Online at Best Price", "score": 0.9,
         "url": FLIPKART + "logitech-m331/p/itm1", "snippet": "Other Mouse ₹999 AD Logitech M331 4.3 | 6,052 42% 2,195 ₹1,295 Buy at ₹1,200", "images": ["https://evil.example/x.png", PHOTO]},
        {"candidate_id": "2", "title": "Mouse Store Online", "url": FLIPKART + "search?q=mouse", "snippet": "₹99", "score": 1.0},
        {"candidate_id": "3", "title": "HP Mouse", "url": "https://shop.example.in/p/hp-mouse", "snippet": "₹400", "score": 0.9},
        {"candidate_id": "4", "title": "Gaming Mouse Pad", "url": FLIPKART + "pad/p/itm2", "snippet": "₹200", "score": 0.9},
        {"candidate_id": "6", "title": "HP Sold Out Mouse", "url": FLIPKART + "hp/p/itm3", "snippet": "HP mouse", "score": 0.9,
         "page_text": "Ask a question Notify Me Similar Products ₹499 AD"},
        {"candidate_id": "5", "title": "Dell Mouse", "url": "https://amaz0n-deals.in/p/dell", "snippet": "₹10", "score": 0.9},
    ]


class BrowseTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory(dir=database.DATA_DIR)
        self.db_patch = patch.object(database, "DB_PATH", Path(self.temp_dir.name) / "test.sqlite3")
        self.db_patch.start()
        database.initialize_database()
        browse._retry_at.clear()
        from atlas.main import app
        self.client = TestClient(app)

    def tearDown(self):
        self.db_patch.stop()
        self.temp_dir.cleanup()

    def open(self, category="mouse", search=mouse_results):
        with patch("atlas.browse.search_products", side_effect=search) as mocked:
            response = self.client.get(f"/api/browse/{category}")
        return response, mocked.call_count

    def choose(self):
        item = self.open()[0].json()["items"][0]
        response = self.client.post(f"/api/browse/mouse/{item['item_id']}/choose")
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def mandate(self):
        return self.client.post("/api/mandates", json={
            "max_total_paise": 500_000, "max_per_transaction_paise": 500_000, "duration_days": 30,
            "approved_sellers": ["www.flipkart.com"]}).json()["mandate_id"]

    def propose(self, candidate, **extra):
        return self.client.post("/api/proposals", json={
            "mandate_id": self.mandate(), "request": "Logitech M331", "candidate_id": candidate["candidate_id"],
            "intent": {"category": "mouse", "required_features": [], "max_price_paise": 2_000_000}, **extra})

    def test_only_trusted_single_product_pages_of_the_category_show(self):
        response, _ = self.open()
        items = response.json()["items"]
        self.assertEqual([i["name"] for i in items], ["Logitech M331 Wireless Mouse"])
        self.assertEqual(items[0]["indicative_price_paise"], 129_500)
        self.assertEqual(items[0]["image_url"], PHOTO)  # never the other image host
        self.assertNotIn("candidate_id", items[0])

    def test_a_price_is_shown_only_when_it_is_the_products_own(self):
        self.assertEqual(browse.own_price_paise("4.3 | 411 ₹3,795 Buy at ₹3,415"), 379_500)
        self.assertEqual(browse.own_price_paise("Vyb 5G ₹15,082 +₹129 Protect Promise Fee Buy at ₹14,327"), 1_508_200)
        self.assertIsNone(browse.own_price_paise("PUMA Glidepacer 55% 8,999 ₹4,050 AD BROOKS ₹16,498 AD"))
        self.assertEqual(browse.own_price_paise("Logitech M221 Mouse, Blue\n\n₹862.00\n\nProduct Info"), 86_200)
        self.assertIsNone(browse.own_price_paise("Bank offers ₹1,095 off"))

    def test_phone_lines_are_phones_but_their_accessories_are_not(self):
        from atlas.categories import infer_category
        for title in ("Samsung Galaxy M35 5G (128 GB Storage)", "REDMI Note 14 5G", "realme Narzo Power 5G", "Moto G85 5G"):
            self.assertEqual(infer_category(title), "phone", title)
        for title in ("realme Narzo 70 Pro 5G Mobile Skin", "Redmi Note 14 Back Cover", "Samsung Galaxy Tab A9", "Redmi Pad tablet"):
            self.assertNotEqual(infer_category(title), "phone", title)

    def test_the_second_visit_costs_no_search(self):
        self.assertEqual(self.open()[1], 2)
        response, searches = self.open()
        self.assertEqual((searches, len(response.json()["items"])), (0, 1))

    def test_the_home_page_never_searches(self):
        with patch("atlas.browse.search_products", side_effect=AssertionError("must not search")):
            self.assertEqual(self.client.get("/api/browse").json(), [])
        self.open()
        self.assertEqual(self.client.get("/api/browse").json(),
                         [{"category": "mouse", "item_count": 1, "image_url": PHOTO}])

    def test_old_products_are_shown_and_refreshed_and_survive_a_failed_refresh(self):
        self.open()
        old = (datetime.now(UTC) - browse.REFRESH_AFTER - timedelta(hours=1)).isoformat()
        with database.database() as conn:
            conn.execute("UPDATE browse_cache SET fetched_at=?", (old,))

        def limit(*_args, **_kwargs):
            raise RuntimeError("limit used up")
        response, searches = self.open(search=limit)
        self.assertEqual((response.status_code, searches, len(response.json()["items"])), (200, 2, 1))
        self.assertEqual(self.open(search=limit)[1], 0)  # waits before trying again
        browse._retry_at.clear()
        self.open()
        self.assertGreater(self.open()[0].json()["fetched_at"], old)

    def test_a_first_visit_without_search_is_503_and_unknown_category_404(self):
        def down(*_args, **_kwargs):
            raise RuntimeError("no key")
        self.assertEqual(self.open(search=down)[0].status_code, 503)
        self.assertEqual(self.open(category="toaster")[0].status_code, 404)

    def test_no_results_is_an_empty_list_and_does_not_search_on_every_visit(self):
        response, _ = self.open(search=lambda *_args, **_kwargs: [])
        self.assertEqual((response.status_code, response.json()["items"]), (200, []))
        self.assertEqual(self.open()[1], 0)

    def test_choosing_proposes_and_pays_nothing(self):
        candidate = self.choose()
        self.assertEqual((candidate["capture_source"], candidate["seller_trust"]), ("browse", "trusted"))
        with database.database() as conn:
            for table in ("proposals", "payments"):
                self.assertEqual(conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0], 0)
        self.assertTrue(self.client.get("/api/audit/verify").json()["valid"])
        self.assertIsNone(self.client.get("/api/cart/latest").json()["capture"])  # not an extension capture

    def test_browsed_price_cannot_be_used_for_one_click(self):
        response = self.propose(self.choose(), simulation_checkout=True)
        self.assertEqual(response.status_code, 409, response.text)
        self.assertIn("confirm the price", response.json()["detail"])

    def test_a_confirmed_price_reaches_review(self):
        response = self.propose(self.choose(), confirmed_price_paise=130_000, price_checked_by_user=True,
                                selected_options="Black")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["policy_status"], "pending_review")
        self.assertEqual(response.json()["product"]["price_paise"], 130_000)

    def test_one_click_from_search_never_uses_an_adverts_price(self):
        advert = "Other Mouse 55% 1,999 ₹999 AD "

        def found(_query, _budget):
            return [{"candidate_id": "own", "title": "Logitech M331 Mouse", "url": FLIPKART + "m331/p/itm1", "score": 0.9,
                     "snippet": advert + "Logitech M331 4.3 | 6,052 42% 2,195 ₹1,295 Buy at ₹1,200"},
                    {"candidate_id": "adverts", "title": "Logitech M185 Mouse", "url": FLIPKART + "m185/p/itm2",
                     "score": 0.9, "snippet": advert}]
        with patch("atlas.main.search_products", side_effect=found):
            shown = self.client.post("/api/agent/search", json={
                "request": "logitech mouse", "category": "mouse", "max_price_paise": 2_000_000}).json()["candidates"]
        self.assertEqual({c["candidate_id"]: c["indicative_price_paise"] for c in shown}, {"own": 129_500, "adverts": None})
        right = self.propose({"candidate_id": "own"}, simulation_checkout=True)
        self.assertEqual(right.json()["product"]["price_paise"], 129_500)
        self.assertEqual(self.propose({"candidate_id": "adverts"}, simulation_checkout=True).status_code, 409)

    def test_an_unknown_item_cannot_be_chosen(self):
        self.open()
        self.assertEqual(self.client.post("/api/browse/mouse/nope/choose").status_code, 409)

    def test_browse_search_is_limited_to_trusted_stores(self):
        class Reply:
            def __enter__(self): return self
            def __exit__(self, *_): return False
            def read(self, _limit): return b'{"results": []}'
        with patch.dict("os.environ", {"TAVILY_API_KEY": "k"}), patch("atlas.web_search.urlopen", return_value=Reply()) as mocked:
            web_search.search_products("mouse", 0, trusted_only=True)
            web_search.search_products("mouse", 100)
        browsing, normal = (json.loads(c.args[0].data) for c in mocked.call_args_list)
        self.assertNotIn("include_domains_mode", browsing)
        self.assertEqual(normal["include_domains_mode"], "prefer")


if __name__ == "__main__":
    unittest.main()
