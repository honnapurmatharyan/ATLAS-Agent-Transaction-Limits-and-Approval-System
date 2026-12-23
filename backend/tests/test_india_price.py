import unittest

from atlas.india_price import extract_indicative_inr_paise, listing_price_paise


class IndiaPriceTests(unittest.TestCase):
    def test_parses_only_explicit_inr_amounts(self):
        self.assertEqual(extract_indicative_inr_paise("Special price ₹1,299.50 today"), 129_950)
        self.assertEqual(extract_indicative_inr_paise("Price₹10 999.00"), 1_099_900)
        self.assertEqual(extract_indicative_inr_paise("INR 12,499"), 1_249_900)
        self.assertEqual(extract_indicative_inr_paise("INR 10999"), 1_099_900)
        self.assertEqual(extract_indicative_inr_paise("Rs. 999"), 99_900)
        self.assertIsNone(extract_indicative_inr_paise("Only $29.99"))
        self.assertIsNone(extract_indicative_inr_paise("₹0"))
        self.assertIsNone(extract_indicative_inr_paise("₹1,20,00,000"))

    def test_flipkart_uses_the_products_own_price_never_an_adverts(self):
        url = "https://www.flipkart.com/nike-pegasus-41/p/itm1"
        advert = "BROOKS GLYCERIN 23 ₹17,999 AD PUMA Glidepacer 55% 8,999 ₹4,050 AD "
        self.assertEqual(listing_price_paise(url, advert + "NIKE Pegasus 41 4.3 | 411 ₹11,895 Buy at ₹10,705"), 1_189_500)
        self.assertIsNone(listing_price_paise(url, advert, "NIKE Pegasus ₹99"))
        self.assertEqual(listing_price_paise("https://www.croma.com/p/1", "Mouse ₹599"), 59_900)


if __name__ == "__main__":
    unittest.main()
