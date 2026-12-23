import unittest

from atlas.categories import CATEGORIES, canonical_category, infer_category
from atlas.ranking import rank_candidates
from atlas.schemas import ImageAnalysis, PurchaseIntent
from atlas.service import infer_category_from_listing


class CategoryTaxonomyTests(unittest.TestCase):
    def test_ranking_and_proposal_inference_agree(self):
        listings = [
            ("Samsung Galaxy Buds3 Pro", "headphones"),
            ("Apple AirPods 4", "headphones"),
            ("Sony WH-1000XM6 Wireless Headphones", "headphones"),
            ("Nike Pegasus 41 Running Shoes", "shoes"),
            ("Apple Watch Series 11", "watch"),
            ("iPhone 17 Pro", "phone"),
            ("OnePlus 15 5G Smartphone", "phone"),
            ("MacBook Air 13-inch", "laptop"),
            ("Dell Inspiron 15 Laptop", "laptop"),
            ("Lenovo ThinkPad X1 Carbon", "laptop"),
            ("iPad Air", "tablet"),
            ("Samsung Galaxy Tab S10", "tablet"),
            ("Decathlon 20L Hiking Backpack", "backpack"),
        ]
        for title, expected in listings:
            with self.subTest(title=title):
                self.assertEqual(infer_category_from_listing(title, ""), expected)
                ranked = rank_candidates([{"candidate_id": "c", "title": title, "url": "https://x", "snippet": ""}], expected, [])
                self.assertTrue(ranked[0]["category_match"])

    def test_accessories_never_satisfy_a_device_category(self):
        for title in ("HP Laptop Backpack", "iPhone 17 Silicone Case", "Apple Watch Sport Strap", "MacBook Sleeve"):
            with self.subTest(title=title):
                self.assertNotIn(infer_category(title), {"phone", "laptop", "watch", "tablet"})
        self.assertEqual(infer_category("HP Laptop Backpack"), "backpack")

    def test_ambiguous_or_apparel_titles_fail_closed_to_other(self):
        self.assertEqual(infer_category("Galaxy Watch and Buds Combo"), "other")
        self.assertEqual(infer_category("adidas Running Jacket", "great with running shoes"), "other")

    def test_description_used_only_when_title_names_no_category(self):
        self.assertEqual(infer_category("Galaxy S26 Ultra", "Flagship smartphone with 200MP camera"), "phone")
        self.assertEqual(infer_category("Pegasus Running Shoes", "pairs with a smartwatch"), "shoes")

    def test_schemas_canonicalize_and_reject_unknown_categories(self):
        self.assertEqual(PurchaseIntent(category=" Headphones ", max_price_paise=100).category, "headphones")
        self.assertEqual(canonical_category("Laptops"), "laptop")
        with self.assertRaises(ValueError):
            PurchaseIntent(category="spaceship", max_price_paise=100)
        self.assertIn("phone", CATEGORIES)
        analysis = ImageAnalysis(category="laptop", color="silver", style="slim", features=[],
                                 visual_summary="A thin silver laptop", confidence="medium")
        self.assertEqual(analysis.category, "laptop")


if __name__ == "__main__":
    unittest.main()
