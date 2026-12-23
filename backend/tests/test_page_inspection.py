import unittest
from unittest.mock import patch

from atlas.page_inspection import inspect_product_page


class PageInspectionPolicyTests(unittest.TestCase):
    def test_current_brand_domain_returns_manual_review_without_fetching(self):
        with patch("atlas.page_inspection._robots_parser") as robots, patch("atlas.page_inspection._fetch_same_host") as fetch:
            result = inspect_product_page(
                "candidate-1", "https://www.apple.com/in/shop/product/example", "www.apple.com", "Apple product"
            )
        self.assertEqual(result.status, "manual_review_required")
        robots.assert_not_called()
        fetch.assert_not_called()

    def test_trusted_marketplace_returns_manual_review_without_fetching(self):
        with patch("atlas.page_inspection._fetch_same_host") as fetch:
            result = inspect_product_page(
                "candidate-2", "https://www.flipkart.com/item", "www.flipkart.com", "product"
            )
        self.assertEqual(result.status, "manual_review_required")
        fetch.assert_not_called()

    def test_lookalike_host_is_blocked_before_fetching(self):
        with patch("atlas.page_inspection._fetch_same_host") as fetch:
            result = inspect_product_page(
                "candidate-3", "https://flipkart.com.offer.shop/item", "flipkart.com.offer.shop", "product"
            )
        self.assertEqual(result.status, "blocked")
        fetch.assert_not_called()


if __name__ == "__main__":
    unittest.main()
