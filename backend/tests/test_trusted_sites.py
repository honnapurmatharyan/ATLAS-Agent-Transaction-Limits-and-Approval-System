import unittest

from atlas.trusted_sites import allowlisted_host_for_url


class TrustedSiteTests(unittest.TestCase):
    def test_official_brand_store_hosts_are_allowlisted(self):
        self.assertEqual(allowlisted_host_for_url("https://www.apple.com/in/shop/item"), "www.apple.com")
        self.assertEqual(allowlisted_host_for_url("https://www.samsung.com/in/item"), "www.samsung.com")
        self.assertEqual(allowlisted_host_for_url("https://www.nike.in/t/item"), "www.nike.in")
        self.assertEqual(allowlisted_host_for_url("https://in.puma.com/in/en/p/item"), "in.puma.com")
        self.assertIsNone(allowlisted_host_for_url("https://www.in.puma.com/item"))

    def test_lookalikes_and_non_https_urls_are_rejected(self):
        self.assertIsNone(allowlisted_host_for_url("https://apple.com.attacker.example/item"))
        self.assertIsNone(allowlisted_host_for_url("https://fakeapple.com/item"))
        self.assertIsNone(allowlisted_host_for_url("https://www.appple.com/item"))
        self.assertIsNone(allowlisted_host_for_url("http://apple.com/item"))
        self.assertIsNone(allowlisted_host_for_url("https://user@apple.com/item"))
        self.assertIsNone(allowlisted_host_for_url("https://apple.com:8443/item"))
        self.assertIsNone(allowlisted_host_for_url("https://www.apple.com/us/shop/item"))
        self.assertIsNone(allowlisted_host_for_url("https://www.lenovo.com/us/en/p/item"))
        self.assertEqual(allowlisted_host_for_url("https://www.lenovo.com/in/en/p/item"), "www.lenovo.com")
        self.assertEqual(allowlisted_host_for_url("https://www.hp.com/in-en/shop/item"), "www.hp.com")



if __name__ == "__main__":
    unittest.main()
