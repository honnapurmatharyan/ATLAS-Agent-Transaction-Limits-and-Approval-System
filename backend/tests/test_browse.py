"""Category browsing: saved results are shared, only trusted product pages show, and nothing is payable until chosen."""
import json
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from atlas import browse, database, web_search
from signed_in import HOME, signed_in_client

FLIPKART = "https://www.flipkart.com/"
PHOTO = "https://rukminim2.flixcart.com/image/300/300/xif0q/mouse/a.jpeg?q=70"


SEARCHES = len(browse.BROWSE_SEARCHES["mouse"])


def mouse_results(query, _budget, store=None):
    if store != "flipkart.com":
        return []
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
        self.client = signed_in_client(self)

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

    def mandate(self):  # one per test: an account can have only one active limit
        self.made = getattr(self, "made", None) or self.client.post("/api/mandates", json={
            "bank_account_id": "test-account", "max_total_paise": 500_000, "max_per_transaction_paise": 500_000, "duration_days": 30,
            "approved_sellers": ["www.flipkart.com"]}).json()["mandate_id"]
        return self.made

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
        self.assertEqual(browse.own_price_paise(FLIPKART, "4.3 | 411 ₹3,795 Buy at ₹3,415"), 379_500)
        self.assertEqual(browse.own_price_paise(FLIPKART, "Vyb 5G ₹15,082 +₹129 Protect Promise Fee Buy at ₹14,327"), 1_508_200)
        self.assertIsNone(browse.own_price_paise(FLIPKART, "PUMA Glidepacer 55% 8,999 ₹4,050 AD BROOKS ₹16,498 AD"))
        self.assertEqual(browse.own_price_paise("https://www.reliancedigital.in/product/m221", "Logitech M221 Mouse, Blue\n\n₹862.00\n\nProduct Info"), 86_200)
        self.assertIsNone(browse.own_price_paise(FLIPKART, "Bank offers ₹1,095 off"))

    def test_each_store_is_read_from_its_own_price_block(self):
        cases = {
            "https://www.tatacliq.com/x/p-mp1": ("## Titan\n\n### ₹3413\n\nMRP: ₹5250\n\nInclusive", 341_300),
            "https://www.myntra.com/b/s/x/1/buy": ("Maximum Retail PriceRs. 2349\n\nDiscount70% OFF\n\n**Selling Price**Rs. 699\n", 69_900),
            "https://www.jiomart.com/p/x/1": ("(Black)\n\n131\n\n₹1,099.00\n56% Off\n\nM.R.P:\n₹2,499.00", 109_900),
            "https://www.reliancedigital.in/product/x": ("Deal Price ₹78,490.00\n\nOffer Price₹82,995.00\n\nMRP ₹1,15,890.00", 7_849_000),
            "https://www.gonoise.com/products/x": ("## ₹1,499\n\n₹5,999\n\n75% off\n\n(MRP Inclusive", 149_900),
            "https://www.ajio.com/x/p/1": ("Online in India at Rs. 9,999. Shop for more", 999_900),
        }
        for url, (text, paise) in cases.items():
            self.assertEqual(browse.own_price_paise(url, text), paise, url)
        # Amazon pages list related products' prices, so none is trusted there.
        self.assertIsNone(browse.own_price_paise("https://www.amazon.in/dp/B0", "-46% ₹1,399.00₹1,399.00 M.R.P: ₹2,599.00"))
        self.assertIsNone(browse.own_price_paise("https://notmyntra.com/1/buy", "Selling Price Rs. 1"))

    def test_photos_adverts_accessories_and_address_titles(self):
        amazon = "https://m.media-amazon.com/images/I/"
        self.assertEqual(browse._product_image([amazon + "51advert._SL75_.jpg", amazon + "41badge.jpg", amazon + "31own._SS40_.jpg"]),
                         amazon + "31own._SL400_.jpg")
        self.assertIsNone(browse._product_image([amazon + "51advert._SL75_.jpg"]))
        self.assertIsNone(browse._product_image(["https://img.tatacliq.com.evil.example/images/i1/437Wx649H/a.jpg"]))
        photo = "https://cdn1.jiomartjcp.com/v2/catalog-cloud/ccprod/original/products/a.jpg"
        def page(number, title, text=""):
            return {"title": title, "url": f"https://www.jiomart.com/p/electronics/x/{number}", "snippet": "Mouse",
                    "score": 1, "images": [photo.replace("a.jpg", f"{number}.jpg")], "page_text": text}
        address = "https://www.jiomart.com/p/electronics/x/3"
        items = browse._to_items([page(1, "Logitech M221 Wireless Mouse"), page(2, "Leather case for Logitech Wireless Mouse"),
                                  page(3, address, "# HP 150 Wired Mouse\n"), page(4, address, "no heading")], "mouse")
        self.assertEqual({i["name"] for i in items}, {"Logitech M221 Wireless Mouse", "HP 150 Wired Mouse"})

    def test_a_mostly_failed_refresh_keeps_the_fuller_list(self):
        fuller = [{"item_id": str(n), "name": f"Mouse {n}", "title": "Mouse", "url": f"https://www.flipkart.com/m/p/itm{n}", "snippet": "",
                   "seller": "Flipkart", "image_url": None, "indicative_price_paise": 100} for n in range(50)]
        with browse.database() as conn:
            conn.execute("INSERT OR REPLACE INTO browse_cache(category,items_json,fetched_at) VALUES ('mouse',?,'2020-01-01T00:00:00+00:00')",
                         (browse.json_dump(fuller),))
            conn.commit()
        with patch("atlas.browse.search_products", side_effect=mouse_results):
            browse.refresh("mouse")
        self.assertEqual(len(browse._saved("mouse")[0]), 50)

    def find(self, request, previous=None):
        with patch("atlas.browse.search_products", side_effect=AssertionError("must not search")), \
                patch("atlas.ai_client.generate_json", side_effect=AssertionError("must not use the AI")):
            response = self.client.post("/api/find", json={"request": request, "previous": previous})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_chat_finds_saved_products_and_follows_up(self):
        def item(number, name, price, seller="Flipkart"):
            return {"item_id": str(number), "name": name, "title": name, "url": f"https://www.flipkart.com/m/p/itm{number}",
                    "snippet": "", "seller": seller, "image_url": None, "indicative_price_paise": price}
        saved = [item(1, "Logitech M221 Wireless Mouse Black", 89_900), item(2, "HP 150 Wired Mouse Black", 29_900),
                 item(3, "Dell WM126 Wireless Mouse White", 69_900), item(4, "Razer Wireless Mouse Black", 499_900),
                 item(5, "Lenovo 300 Wireless Mouse Black", None, "Amazon India")]
        with browse.database() as conn:
            conn.execute("INSERT OR REPLACE INTO browse_cache(category,items_json,fetched_at) VALUES ('mouse',?,?)",
                         (browse.json_dump(saved), "2020-01-01T00:00:00+00:00"))
            conn.commit()
        saved[2]["snippet"] = "Also available in Black"  # another option's colour is not this product's
        ids = lambda result: [i["item_id"] for i in result["items"]]
        first = self.find("wireless mouse under 1500")
        self.assertEqual((set(ids(first)), first["items"][0]["category"]), ({"1", "3"}, "mouse"))  # no unknown prices
        white = self.find("in white", first)
        self.assertEqual((ids(white), white["max_price_rupees"]), (["3"], 1500))
        self.assertEqual(ids(self.find("black instead", white)), ["1"])
        self.assertEqual(ids(self.find("cheaper", first)), ["3", "1"])
        self.assertEqual(ids(self.find("something from Logitech")), ["1"])
        # A new product is never answered with the last one.
        bottle = self.find("steel water bottle", first)
        self.assertEqual((bottle["category"], bottle["items"]), ("other", []))
        self.assertIn("bottle", self.find("under 500", bottle)["search_text"])

    def test_scrolling_into_an_unsaved_category_never_searches(self):
        with patch("atlas.browse.search_products", side_effect=AssertionError("must not search")):
            response = self.client.get("/api/browse/mouse?saved_only=true")
        self.assertEqual((response.status_code, response.json()["items"]), (200, []))

    def test_phone_lines_are_phones_but_their_accessories_are_not(self):
        from atlas.categories import infer_category
        for title in ("Samsung Galaxy M35 5G (128 GB Storage)", "REDMI Note 14 5G", "realme Narzo Power 5G", "Moto G85 5G"):
            self.assertEqual(infer_category(title), "phone", title)
        for title in ("realme Narzo 70 Pro 5G Mobile Skin", "Redmi Note 14 Back Cover", "Samsung Galaxy Tab A9", "Redmi Pad tablet"):
            self.assertNotEqual(infer_category(title), "phone", title)

    def test_the_second_visit_costs_no_search(self):
        self.assertEqual(self.open()[1], SEARCHES)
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
        self.assertEqual((response.status_code, searches, len(response.json()["items"])), (200, SEARCHES, 1))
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

    def test_add_to_cart_uses_the_saved_price_and_still_needs_approval(self):
        candidate = self.choose()
        # A price sent by the page cannot change the saved one.
        self.assertEqual(self.propose(candidate, simulation_checkout=True, confirmed_price_paise=100).status_code, 409)
        response = self.propose(candidate, simulation_checkout=True)
        self.assertEqual(response.status_code, 200, response.text)
        proposal = response.json()
        self.assertEqual((proposal["policy_status"], proposal["product"]["price_paise"], proposal["product"]["simulation_only"]),
                         ("pending_review", 129_500, True))
        with database.database() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM payments").fetchone()[0], 0)
        paid = self.client.post(f"/api/proposals/{proposal['proposal_id']}/review", json={"action": "approve", "address_id": HOME}).json()
        self.assertEqual(paid["status"], "approved")

    def test_add_to_cart_is_blocked_over_the_limit_and_refused_without_a_price(self):
        candidate = self.choose()
        small = self.client.post("/api/mandates", json={
            "bank_account_id": "test-account", "max_total_paise": 100_000, "max_per_transaction_paise": 100_000,
            "duration_days": 30, "approved_sellers": ["www.flipkart.com"]}).json()["mandate_id"]
        with patch.object(self, "mandate", lambda: small):
            blocked = self.propose(candidate, simulation_checkout=True).json()
            self.assertEqual(blocked["policy_status"], "blocked")
            self.assertIn("OVER_PER_TRANSACTION_LIMIT", blocked["reason_codes"])
            with database.database() as conn:
                conn.execute("UPDATE search_candidates SET page_price_paise=NULL")
                conn.commit()
            self.assertEqual(self.propose(candidate, simulation_checkout=True).status_code, 409)

    def test_a_confirmed_price_must_be_the_one_atlas_holds(self):
        def confirm(rupees):
            return self.propose(self.choose(), confirmed_price_paise=rupees * 100, price_checked_by_user=True, selected_options="Black")
        for rupees in (1, 1_294, 1_296):
            self.assertEqual(confirm(rupees).status_code, 409)
        response = confirm(1_295)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["policy_status"], "pending_review")
        self.assertEqual(response.json()["product"]["price_paise"], 129_500)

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
            web_search.search_products("mouse", 0, store="croma.com")
            web_search.search_products("mouse", 100)
        browsing, normal = (json.loads(c.args[0].data) for c in mocked.call_args_list)
        self.assertNotIn("include_domains_mode", browsing)
        self.assertEqual(browsing["include_domains"], ["croma.com"])
        with patch.dict("os.environ", {"TAVILY_API_KEY": "k"}), self.assertRaises(ValueError):
            web_search.search_products("mouse", 0, store="shop.example.in")
        self.assertEqual(normal["include_domains_mode"], "prefer")


if __name__ == "__main__":
    unittest.main()
