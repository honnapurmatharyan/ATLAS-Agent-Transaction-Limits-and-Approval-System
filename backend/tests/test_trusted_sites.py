import unittest

from atlas.trusted_sites import allowlisted_host_for_url, filter_allowlisted_results, is_allowlisted_host, retailer_label_for_host


class TrustedSiteTests(unittest.TestCase):
    def test_official_brand_store_hosts_are_allowlisted(self):
        self.assertEqual(allowlisted_host_for_url("https://www.apple.com/in/shop/item"), "www.apple.com")
        self.assertEqual(allowlisted_host_for_url("https://www.samsung.com/in/item"), "www.samsung.com")
        self.assertEqual(retailer_label_for_host("www.nike.in"), "Nike India Store")
        self.assertEqual(allowlisted_host_for_url("https://in.puma.com/in/en/p/item"), "in.puma.com")
        self.assertIsNone(allowlisted_host_for_url("https://www.in.puma.com/item"))

    def test_lookalikes_and_non_https_urls_are_rejected(self):
        self.assertIsNone(allowlisted_host_for_url("https://apple.com.attacker.example/item"))
        self.assertIsNone(allowlisted_host_for_url("https://fakeapple.com/item"))
        self.assertIsNone(allowlisted_host_for_url("https://www.appple.com/item"))
        self.assertIsNone(allowlisted_host_for_url("http://apple.com/item"))
        self.assertIsNone(allowlisted_host_for_url("https://user@apple.com/item"))
        self.assertIsNone(allowlisted_host_for_url("https://apple.com:8443/item"))
        self.assertFalse(is_allowlisted_host("fakeapple.com"))
        self.assertIsNone(allowlisted_host_for_url("https://www.apple.com/us/shop/item"))
        self.assertIsNone(allowlisted_host_for_url("https://www.lenovo.com/us/en/p/item"))
        self.assertEqual(allowlisted_host_for_url("https://www.lenovo.com/in/en/p/item"), "www.lenovo.com")
        self.assertEqual(allowlisted_host_for_url("https://www.hp.com/in-en/shop/item"), "www.hp.com")

    def test_search_provider_results_are_filtered_again_by_backend(self):
        results = filter_allowlisted_results([
            {"title": "Brand store", "url": "https://www.apple.com/in/shop/p/real"},
            {"title": "Wrong region", "url": "https://www.apple.com/us/shop/p/real"},
            {"title": "Marketplace", "url": "https://www.flipkart.com/p/item"},
            {"title": "Lookalike", "url": "https://www.appple.com/p/fake"},
            {"title": "Subdomain spoof", "url": "https://apple.com.attacker.example/p/fake"},
        ])
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["allowlisted_site"], "Apple Store")


if __name__ == "__main__":
    unittest.main()
