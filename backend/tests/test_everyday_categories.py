"""Everyday peripheral categories, and "for"/"with" context words in listing titles."""
import unittest

from atlas.categories import canonical_category, infer_category, is_known_category
from atlas.ranking import category_matches


class ListingPageTests(unittest.TestCase):
    def test_store_category_and_wholesale_pages_are_not_single_products(self):
        from atlas.agent import looks_like_listing_page
        self.assertTrue(looks_like_listing_page("Buy Black Mouse For Computer Online at Best Prices | Croma",
                                                "https://www.croma.com/computers-tablets/black-mouse/c/1"))
        self.assertTrue(looks_like_listing_page("Black Computer Mouse at ₹ 150/piece", "https://m.indiamart.com/x"))
        url = "https://techlomedia.in/top-products/best-mouse-under-rs-1500/amp"
        self.assertTrue(looks_like_listing_page(url, url))  # a result whose only title is its URL
        self.assertFalse(looks_like_listing_page("Logitech M331 Silent Plus Wireless Mouse, Black",
                                                 "https://www.croma.com/logitech-m331/p/123"))


class EverydayCategoryTests(unittest.TestCase):
    def test_peripherals_are_known_categories(self):
        for name in ("mouse", "keyboard", "monitor", "speaker", "power bank"):
            self.assertTrue(is_known_category(name), name)
        self.assertEqual(canonical_category("Mice"), "mouse")
        self.assertEqual(canonical_category("Keyboards"), "keyboard")

    def test_mouse_listings(self):
        self.assertEqual(infer_category("Logitech M331 Silent Plus Wireless Mouse, Black"), "mouse")
        self.assertEqual(infer_category("HP 150 Wired Mouse for Laptop and Desktop"), "mouse")
        self.assertTrue(category_matches("Dell MS116 Wired Optical Mouse (Black)", "mouse"))
        # A mouse pad is not a mouse.
        self.assertNotEqual(infer_category("Large Gaming Mouse Pad"), "mouse")

    def test_context_words_keep_the_product_itself(self):
        self.assertEqual(infer_category("HP 15s Laptop with Backlit Keyboard"), "laptop")
        self.assertEqual(infer_category("Logitech K380 Keyboard for MacBook and iPad"), "keyboard")
        self.assertEqual(infer_category("Backpack with Laptop Compartment"), "backpack")
        # A cover is still not the device it fits.
        self.assertEqual(infer_category("Silicone Case for iPhone 17"), "other")
        # Earbud accessories are not earbuds, but earbuds sold with their charging case are.
        self.assertEqual(infer_category("AirPods Pro 3 Silicone Case"), "other")
        self.assertEqual(infer_category("Earbuds Case Cover for boAt Airdopes"), "other")
        self.assertEqual(infer_category("Apple AirPods Pro 3"), "headphones")
        self.assertEqual(infer_category("AirPods Pro 2 with MagSafe Charging Case (USB-C)"), "headphones")
        self.assertEqual(infer_category("boAt Airdopes 141 Earbuds, 42H Playtime, Charging Case"), "headphones")
        self.assertEqual(infer_category("iPhone 17 Pro Silicone Case"), "other")
        self.assertEqual(infer_category("iPhone 17 Pro"), "phone")
        # Naming two products with no context word stays ambiguous and fails closed.
        self.assertEqual(infer_category("Wireless Keyboard and Mouse Combo"), "other")


if __name__ == "__main__":
    unittest.main()
