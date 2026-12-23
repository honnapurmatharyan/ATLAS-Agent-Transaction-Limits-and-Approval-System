import unittest

from atlas.ranking import category_matches, rank_candidates


class ProductRankingTests(unittest.TestCase):
    def test_relevant_category_and_requested_features_rank_first(self):
        candidates = [
            {"candidate_id": "a", "title": "Travel bag", "snippet": "A navy canvas carry bag", "score": 0.9},
            {"candidate_id": "b", "title": "Black Laptop Backpack", "snippet": "Black backpack with laptop compartment", "score": 0.5},
        ]
        ranked = rank_candidates(candidates, "backpack", ["black", "laptop compartment"], request="black backpack")
        self.assertEqual(ranked[0]["candidate_id"], "b")
        self.assertEqual(ranked[0]["matched_features"], ["black", "laptop compartment"])
        self.assertEqual(ranked[0]["missing_features"], [])

    def test_search_snippet_does_not_rescue_a_conflicting_product_title(self):
        ranked = rank_candidates([
            {
                "candidate_id": "samba",
                "title": "adidas Samba OG Shoes - Black",
                "snippet": "Core Black / Cloud White / Gum",
                "score": 0.8,
            },
            {
                "candidate_id": "jacket",
                "title": "adidas Primegreen Warm-Up Track Jacket",
                "snippet": "Shop the jacket. Related products include Samba OG Shoes.",
                "score": 1.0,
            },
        ], "shoes", ["Samba OG", "gum sole"], request="Adidas Samba OG shoes India")
        self.assertEqual(ranked[0]["candidate_id"], "samba")
        jacket = next(item for item in ranked if item["candidate_id"] == "jacket")
        self.assertTrue(jacket["hard_category_conflict"])
        self.assertFalse(jacket["category_match"])
        self.assertLessEqual(jacket["rank_score"], 24)
        self.assertIn("gum sole", ranked[0]["matched_features"])

    def test_name_variants_and_category_synonyms_are_recognized(self):
        self.assertTrue(category_matches("Wireless Earbuds", "headphones"))
        ranked = rank_candidates([
            {"candidate_id": "variant", "title": "Sambas OG Sneakers - Core Black", "snippet": "Adidas Originals", "score": 0.7},
            {"candidate_id": "generic", "title": "Running Shoes", "snippet": "Adidas sports shoes", "score": 0.9},
        ], "shoes", [], request="Adidas Samba OG shoes")
        self.assertEqual(ranked[0]["candidate_id"], "variant")

    def test_identical_titles_collapse_but_distinct_variants_remain(self):
        ranked = rank_candidates([
            {"candidate_id": "black", "title": "Adidas Samba OG Shoes - Black", "snippet": "Core Black", "score": 0.8},
            {"candidate_id": "white-a", "title": "Adidas Samba OG Shoes - White", "snippet": "Cloud White", "score": 0.8},
            {"candidate_id": "white-b", "title": "ADIDAS SAMBA OG SHOES WHITE", "snippet": "Cloud White", "score": 0.7},
        ], "shoes", [], request="Adidas Samba OG shoes")
        self.assertEqual({item["candidate_id"] for item in ranked}, {"black", "white-a"})

    def test_missing_features_and_unverified_price_are_explained(self):
        ranked = rank_candidates(
            [{"candidate_id": "a", "title": "Wireless Headphones", "snippet": "Over-ear headphones", "score": 1.5}],
            "headphones", ["wireless", "noise cancellation"], request="wireless headphones",
        )
        self.assertEqual(ranked[0]["matched_features"], ["wireless"])
        self.assertEqual(ranked[0]["missing_features"], ["noise cancellation"])
        self.assertEqual(ranked[0]["price_status"], "unverified")
        self.assertEqual(ranked[0]["score"], 1.0)

    def test_category_mismatch_is_capped_below_matching_category(self):
        ranked = rank_candidates([
            {"candidate_id": "wrong", "title": "Wireless Headphones", "snippet": "black with laptop compartment", "score": 1.0},
            {"candidate_id": "right", "title": "Black Backpack", "snippet": "basic bag", "score": 0.0},
        ], "backpack", [], request="black backpack")
        self.assertEqual(ranked[0]["candidate_id"], "right")
        self.assertLessEqual(ranked[1]["rank_score"], 24)


if __name__ == "__main__":
    unittest.main()
