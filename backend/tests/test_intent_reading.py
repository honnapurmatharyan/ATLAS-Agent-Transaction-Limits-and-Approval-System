"""Reading messy shopper sentences: product type, brand, features and budget.

Each case is a sentence people actually type. The keyword reader (no AI) must read every
case correctly, and the AI path must never add what the sentence does not say.
"""
from __future__ import annotations

import os
import unittest
from unittest import mock

from atlas import agent
from atlas.intent_reader import ground_features, read_brand, read_budget, read_sentence, search_text

# (sentence, category, brand, features that must be read, budget)
CASES: list[tuple[str, str, str | None, list[str], int | None]] = [
    ("black wild craft bag budged 5000", "backpack", "Wildcraft", ["black"], 5000),
    ("black wildcraft bag budget 5000", "backpack", "Wildcraft", ["black"], 5000),
    ("wildcrft backpack under 3k", "backpack", "Wildcraft", [], 3000),
    ("sky bags college bag rs 1500", "backpack", "Skybags", [], 1500),
    ("skybag backpack for school below 1200", "backpack", "Skybags", [], 1200),
    ("american tourister laptop backpack around 4000 rupees", "backpack", "American Tourister", [], 4000),
    ("laptop bag with laptop compartment under ₹2,500", "backpack", None, ["laptop compartment"], 2500),
    ("waterproof travel backpack 40 litre within 3500", "backpack", None, ["waterproof"], 3500),
    ("black wireless mouse under 1500", "mouse", None, ["black", "wireless"], 1500),
    ("logitech wirless mouse budjet 1000", "mouse", "Logitech", [], 1000),
    ("logitec mouse 800", "mouse", "Logitech", [], 800),
    ("gaming mouse rgb max 2000", "mouse", None, ["gaming", "rgb"], 2000),
    ("mechanical keyboard backlit between 2000 and 5000", "keyboard", None, ["mechanical", "backlit"], 5000),
    ("redgear gaming keyboard 2k", "keyboard", "Redgear", ["gaming"], 2000),
    ("boat bluetooth speaker for my room around 2000 rupees", "speaker", "boAt", ["bluetooth"], 2000),
    ("jbl speaker less than 5000", "speaker", "JBL", [], 5000),
    ("portable speaker waterproof under 3,000", "speaker", None, ["portable", "waterproof"], 3000),
    ("noise cancelling headphones sony under 10k", "headphones", "Sony", ["noise cancelling"], 10000),
    ("noise earbuds under 2000", "headphones", "Noise", [], 2000),
    ("boat earbuds with anc rs.2500", "headphones", "boAt", ["anc"], 2500),
    ("wireless earphones for gym upto 1500", "headphones", None, ["wireless"], 1500),
    ("airpods pro 2 budget 25000", "headphones", "Apple", [], 25000),
    ("nothing ear 2 earbuds 8000 rs", "headphones", "Nothing", [], 8000),
    ("samsang phone under 20k", "phone", "Samsung", [], 20000),
    ("redmi note 13 5g phone below 18000", "phone", "Redmi", ["5g"], 18000),
    ("one plus mobile 30000 budget", "phone", "OnePlus", [], 30000),
    ("iphone 15 under 70000", "phone", "Apple", [], 70000),
    ("realme phone 5g between 12k-15k", "phone", "Realme", ["5g"], 15000),
    ("lenova laptop for college 16gb ram under 60k", "laptop", "Lenovo", ["16gb ram"], 60000),
    ("hp laptop between 40000 to 55000", "laptop", "HP", [], 55000),
    ("dell inspiron 3520 laptop", "laptop", "Dell", [], None),
    ("gaming laptop 1 lakh", "laptop", None, ["gaming"], 100000),
    ("asus laptop 1.2 lakh max", "laptop", "Asus", [], 120000),
    ("samsung tablet under 25k", "tablet", "Samsung", [], 25000),
    ("ipad 10th gen budget 35000", "tablet", "Apple", [], 35000),
    ("puma running shoes white under 4000", "shoes", "Puma", ["white", "running"], 4000),
    ("addidas sneakers black 5k", "shoes", "Adidas", ["black"], 5000),
    ("nike shoes size 9 under 6000", "shoes", "Nike", [], 6000),
    ("campus shoes for running 1500", "shoes", "Campus", ["running"], 1500),
    ("bata leather formal shoes rs 2000", "shoes", "Bata", ["leather"], 2000),
    ("smart watch with calling under 3000", "watch", None, ["calling"], 3000),
    ("fire boltt smartwatch 2000", "watch", "Fire-Boltt", [], 2000),
    ("noise smartwatch with gps under 4k", "watch", "Noise", ["gps"], 4000),
    ("titan watch for my dad around 5000", "watch", "Titan", [], 5000),
    ("27 inch monitor 144hz under 15000", "monitor", None, ["144hz"], 15000),
    ("lg 4k monitor budget is 20000", "monitor", "LG", ["4k"], 20000),
    ("power bank 10000mah under 1000", "power bank", None, ["10000mah"], 1000),
    ("mi powerbank 20000mah 1500 rs", "power bank", "Mi", ["20000mah"], 1500),
    ("ambrane power bank fast charging", "power bank", "Ambrane", ["fast charging"], None),
    ("i need a black bag", "backpack", None, ["black"], None),
    ("something for my kitchen under 500", "other", None, [], 500),
    ("phone case for iphone 15 under 500", "other", "Apple", [], 500),
    ("laptop stand under 1000", "other", None, [], 1000),
    ("mouse pad 300 rs", "other", None, [], 300),
    ("blue headphones 5000 ka", "headphones", None, ["blue"], 5000),
    ("speaker 3000 tak", "speaker", None, [], 3000),
    ("rs5000 shoes", "shoes", None, [], 5000),
    ("5000rs wildcraft bag", "backpack", "Wildcraft", [], 5000),
    ("bag not more than 2000", "backpack", None, [], 2000),
    ("earbuds within 1,999", "headphones", None, [], 1999),
    ("laptop 50,000", "laptop", None, [], 50000),
    ("laptop under 1,50,000", "laptop", None, [], 150000),
]


# Sentences written after the reader was built, to check it generalises.
CASES += [
    ("need a wildcraft rucksack, budget around 4.5k", "backpack", "Wildcraft", [], 4500),
    ("skybags trolly bag under 6000", "other", "Skybags", [], 6000),
    ("pink school bag for my daughter max rs 800", "backpack", None, ["pink"], 800),
    ("boAt rockerz 450 headphones under 1.5k", "headphones", "boAt", [], 1500),
    ("sony wh-1000xm5 noise cancelling headphone 25k", "headphones", "Sony", ["noise cancelling"], 25000),
    ("wireless gaming mouse logitech g304 1800", "mouse", "Logitech", ["wireless", "gaming"], 1800),
    ("keyboard and mouse combo wireless under 1200", "other", None, ["wireless"], 1200),
    ("zebronics speakers for pc 1000 rs budget", "speaker", "Zebronics", [], 1000),
    ("samsung galaxy s24 between 50k and 65k", "phone", "Samsung", [], 65000),
    ("vivo phone with good camera under twenty thousand", "phone", "Vivo", [], 20000),
    ("macbook air m2 1 lakh", "laptop", "Apple", [], 100000),
    ("acer laptop i5 16gb ram 512gb ssd under 55k", "laptop", "Acer", ["16gb ram"], 55000),
    ("lenovo tab for kids below 15000", "tablet", "Lenovo", [], 15000),
    ("red tape shoes black 2500", "shoes", "Red Tape", ["black"], 2500),
    ("skechers walking shoes for my mom under 5,000", "shoes", "Skechers", [], 5000),
    ("woodland boots brown budget 4000", "shoes", "Woodland", ["brown"], 4000),
    ("amazfit smartwatch with gps 6k", "watch", "Amazfit", ["gps"], 6000),
    ("casio digital watch around 3000", "watch", "Casio", [], 3000),
    ("dell 24 inch monitor under 12k", "monitor", "Dell", [], 12000),
    ("anker power bank 20000mah fast charging under 3000", "power bank", "Anker", ["20000mah", "fast charging"], 3000),
    ("black backpack waterproof budjet 2000", "backpack", None, ["black", "waterproof"], 2000),
    ("earphones with mic 500 rs", "headphones", None, ["mic"], 500),
    ("good bluetooth speaker", "speaker", None, ["bluetooth"], None),
    ("white sneakers", "shoes", None, ["white"], None),
    ("jbl tune 510bt blue under 3500", "headphones", "JBL", ["blue"], 3500),
]


# A third set, also written after the reader was built.
CASES += [
    ("wildcraft hiking backpack 45 l under rs 3999", "backpack", "Wildcraft", [], 3999),
    ("Skybags black backpack for office use, budget 2.5k", "backpack", "Skybags", ["black"], 2500),
    ("a grey laptop backpack, anti-theft, upto 3000/-", "backpack", None, ["grey", "anti-theft"], 3000),
    ("boult earbuds gaming under 1299", "headphones", "Boult", ["gaming"], 1299),
    ("ptron neckband below rs 700", "headphones", "pTron", [], 700),
    ("sennheiser wired earphones 2-3k", "headphones", "Sennheiser", ["wired"], 3000),
    ("portronics wireless keyboard 1200 max", "keyboard", "Portronics", ["wireless"], 1200),
    ("cosmic byte mechanical keyboard rgb ~2500", "keyboard", "Cosmic Byte", ["mechanical", "rgb"], 2500),
    ("hp wireless mouse silent click within 900", "mouse", "HP", ["wireless", "silent"], 900),
    ("benq monitor 27 inch 4k 25-30k", "monitor", "BenQ", ["4k"], 30000),
    ("marshall speaker under 20,000 rupees", "speaker", "Marshall", [], 20000),
    ("sony bluetooth speaker for party, around 8k", "speaker", "Sony", ["bluetooth"], 8000),
    ("motorola phone 15k", "phone", "Motorola", [], 15000),
    ("poco x6 phone budget 22000", "phone", "POCO", [], 22000),
    ("oneplus nord 5g below 30k", "other", "OnePlus", ["5g"], 30000),
    ("msi gaming laptop rtx under 90k", "laptop", "MSI", ["gaming"], 90000),
    ("apple watch se under 30000", "watch", "Apple", [], 30000),
    ("garmin running watch gps 35k", "watch", "Garmin", ["running", "gps"], 35000),
    ("asics running shoes blue 6k", "shoes", "ASICS", ["running", "blue"], 6000),
    ("crocs for men under 3500", "other", "Crocs", [], 3500),
    ("new balance sneakers white budget 8000", "shoes", "New Balance", ["white"], 8000),
    ("i want a black wildcraft bag my budged is 5000", "backpack", "Wildcraft", ["black"], 5000),
    ("bag of wild craft black colour 5000 budget", "backpack", "Wildcraft", ["black"], 5000),
]


class KeywordReadingTests(unittest.TestCase):
    def test_every_case_is_read_correctly_without_ai(self):
        failures = []
        for sentence, category, brand, features, budget in CASES:
            reading = read_sentence(sentence)
            got_features = [f.casefold() for f in reading["required_features"]]
            problems = []
            if reading["category"] != category:
                problems.append(f"category {reading['category']!r} != {category!r}")
            if reading["brand"] != brand:
                problems.append(f"brand {reading['brand']!r} != {brand!r}")
            if reading["max_price_rupees"] != budget:
                problems.append(f"budget {reading['max_price_rupees']!r} != {budget!r}")
            for feature in features:
                if feature.casefold() not in got_features:
                    problems.append(f"missing feature {feature!r} in {reading['required_features']}")
            if problems:
                failures.append(f"{sentence!r}: {'; '.join(problems)}")
        self.assertEqual(failures, [], "\n".join(failures))

    def test_no_brand_is_found_in_plain_sentences(self):
        for sentence in ("black wireless mouse under 1500", "noise cancelling headphones under 5000",
                         "nothing fancy, just a simple black bag", "speaker for my room",
                         "running shoes white", "bag for laptop", "mechanical keyboard"):
            self.assertIsNone(read_brand(sentence)[0], sentence)

    def test_numbers_that_are_specifications_are_not_budgets(self):
        for sentence in ("35l backpack", "16 gb ram laptop", "power bank 10000 mah", "27 inch monitor",
                         "return within 30 days", "iphone 15", "galaxy s24", "logitech m235 mouse",
                         "65w charger", "dell inspiron 3520"):
            self.assertIsNone(read_budget(sentence), sentence)

    def test_numeric_specifications_match_however_they_are_spaced(self):
        from atlas.policy import _feature_in, normalize
        self.assertTrue(_feature_in("16gb ram", normalize("Lenovo IdeaPad 16 GB RAM 512 GB SSD")))
        self.assertTrue(_feature_in("10000mah", normalize("Ambrane 10000 mAh Power Bank")))
        self.assertFalse(_feature_in("20000mah", normalize("Ambrane 10000 mAh Power Bank")))

    def test_search_text_drops_the_price_phrase_and_fixes_the_brand(self):
        self.assertEqual(search_text("black wild craft bag budged 5000", "Wildcraft"), "black Wildcraft bag")
        self.assertEqual(search_text("boat earbuds under 2k", "boAt"), "boAt earbuds")
        self.assertEqual(search_text("hp laptop between 40000 to 55000", "HP"), "HP laptop")
        self.assertEqual(search_text("i want a black wildcraft bag my budged is 5000", "Wildcraft"), "black Wildcraft bag")
        self.assertEqual(search_text("can you find me a phone case for iphone 15 under 500", "Apple"), "phone case for iphone 15")

    def test_a_sentence_naming_two_product_types_is_not_guessed(self):
        with mock.patch.dict(os.environ, {"GROQ_API_KEY": "", "GEMINI_API_KEY": ""}):
            reading = agent.suggest_intent("keyboard and mouse combo wireless under 1200", llm_fn=lambda *_a, **_k: {
                "category": "mouse", "required_features": ["wireless"], "max_price_rupees": 1200, "summary": ""})
        self.assertEqual(reading["category"], "other")


class AiGroundingTests(unittest.TestCase):
    def test_features_the_sentence_does_not_state_are_dropped(self):
        sentence = "black wild craft bag budged 5000"
        kept = ground_features(["black", "with compartments", "wild craft bag", "Wildcraft", "laptop compartment",
                                "budget 5000", "black colour"], sentence, "Wildcraft", "backpack")
        self.assertEqual(kept, ["black"])

    def test_typos_and_synonyms_still_ground_a_feature(self):
        self.assertEqual(ground_features(["wireless"], "logitech wirless mouse", "Logitech", "mouse"), ["wireless"])
        self.assertEqual(ground_features(["noise cancellation"], "boat earbuds with anc", "boAt", "headphones"),
                         ["noise cancellation"])
        self.assertEqual(ground_features(["bluetooth speaker", "room"], "boat bluetooth speaker for my room",
                                         "boAt", "speaker"), ["bluetooth"])

    def _ai_reading(self, sentence: str, raw: dict) -> dict:
        with mock.patch.dict(os.environ, {"GROQ_API_KEY": "", "GEMINI_API_KEY": ""}):
            return agent.suggest_intent(sentence, llm_fn=lambda *_args, **_kw: raw)

    def test_ai_reading_is_checked_against_the_sentence(self):
        reading = self._ai_reading("black wild craft bag budged 5000", {
            "category": "other", "required_features": ["black", "wild craft bag", "with compartments"],
            "max_price_rupees": 0, "summary": "A black bag.",
        })
        self.assertEqual(reading["mode"], "llm")
        self.assertEqual(reading["category"], "backpack")
        self.assertEqual(reading["brand"], "Wildcraft")
        self.assertEqual(reading["required_features"], ["Wildcraft", "black"])
        self.assertEqual(reading["max_price_rupees"], 5000)
        self.assertEqual(reading["search_text"], "black Wildcraft bag")

    def test_ai_cannot_invent_a_budget(self):
        reading = self._ai_reading("black wireless mouse", {
            "category": "mouse", "required_features": ["black", "wireless"], "max_price_rupees": 1500, "summary": "",
        })
        self.assertIsNone(reading["max_price_rupees"])

    def test_ai_budget_in_words_is_kept(self):
        reading = self._ai_reading("headphones for about five thousand", {
            "category": "headphones", "required_features": [], "max_price_rupees": 5000, "summary": "",
        })
        self.assertEqual(reading["max_price_rupees"], 5000)

    def test_ai_brand_must_appear_in_the_sentence(self):
        reading = self._ai_reading("black wireless mouse", {
            "category": "mouse", "required_features": ["black", "wireless"], "brand": "Logitech",
            "max_price_rupees": 0, "summary": "",
        })
        self.assertIsNone(reading["brand"])
        self.assertNotIn("Logitech", reading["required_features"])

    def test_every_case_with_a_scripted_ai_that_adds_things(self):
        """An AI that pads every answer with invented features and a budget changes nothing it should not."""
        failures = []
        for sentence, category, brand, features, budget in CASES:
            reading = self._ai_reading(sentence, {
                "category": category, "required_features": [*features, "premium quality", "with extra pockets"],
                "max_price_rupees": budget or 2999, "summary": "",
            })
            invented = {"premium quality", "with extra pockets", "extra pockets", "premium", "pockets"}
            got = {f.casefold() for f in reading["required_features"]}
            if got & invented or reading["max_price_rupees"] != budget or reading["brand"] != brand:
                failures.append(f"{sentence!r}: {reading}")
        self.assertEqual(failures, [], "\n".join(failures))

    def test_keyword_fallback_reads_the_same_when_the_ai_fails(self):
        def broken(*_args, **_kw):
            raise agent.gemini_client.GeminiProviderError("down")
        with mock.patch.dict(os.environ, {"GROQ_API_KEY": "", "GEMINI_API_KEY": ""}):
            reading = agent.suggest_intent("black wild craft bag budged 5000", llm_fn=broken)
        self.assertEqual(reading["mode"], "fallback")
        self.assertEqual((reading["category"], reading["brand"], reading["max_price_rupees"]), ("backpack", "Wildcraft", 5000))
        self.assertEqual(reading["required_features"], ["Wildcraft", "black"])


if __name__ == "__main__":
    unittest.main()
