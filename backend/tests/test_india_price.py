import unittest

from atlas.india_price import extract_indicative_inr_paise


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


if __name__ == "__main__":
    unittest.main()
