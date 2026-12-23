"""Deterministic reading of a shopper's free-text sentence.

This module runs with or without an AI key. It finds the budget, the brand, the product
type and plain attributes in sentences people actually type ("black wild craft bag budged
5000", "boat earbuds under 2k", "laptop between 40k and 55k"), and it checks what an AI
reader returns against the sentence so nothing the person did not say is added.

Everything here only suggests an intent for the person to review. The policy gate still
decides every proposal on its own.
"""
from __future__ import annotations

import difflib
import re

from .categories import CATEGORY_TERMS, OTHER, categories_in_text, tokens as category_tokens

MIN_BUDGET_RUPEES = 50
MAX_BUDGET_RUPEES = 1_000_000

# ------------------------------------------------------------------ text helpers

_NUMBER = r"(\d{1,3}(?:,\d{2,3})+|\d+(?:\.\d+)?)"


def _words(text: str) -> list[str]:
    return re.findall(r"[a-z0-9]+", text.casefold())


def _similar(a: str, b: str, cutoff: float = 0.8) -> bool:
    if a == b:
        return True
    if min(len(a), len(b)) < 4 or a[0] != b[0]:
        return False
    return difflib.SequenceMatcher(None, a, b).ratio() >= cutoff


# ------------------------------------------------------------------ budget

# Words that say the number is a price. Misspellings of "budget" are matched separately.
_PRICE_CUES = {
    "under", "below", "within", "upto", "max", "maximum", "less", "than", "around", "about",
    "approx", "approximately", "roughly", "near", "price", "priced", "cost", "costing", "spend",
    "rs", "inr", "rupees", "rupee", "rupaye", "rupay", "budget", "range", "limit", "cheaper",
    "not", "more", "till", "bellow", "undr", "inder", "ceiling", "only", "tak", "ka", "ke", "andar",
}
_AFTER_CUES = {"rs", "inr", "rupees", "rupee", "rupaye", "rupay", "only", "budget", "tak", "ka", "ke",
               "max", "maximum", "range", "limit", "price", "andar"}
_MULTIPLIERS = {"k": 1_000, "thousand": 1_000, "thousands": 1_000, "grand": 1_000,
                "lakh": 100_000, "lakhs": 100_000, "lac": 100_000, "lacs": 100_000}
# A number followed by one of these is a specification, not a price: "35l", "16 gb", "30 days".
_UNITS = {
    "gb", "tb", "mb", "mah", "w", "watt", "watts", "hz", "inch", "inches", "in", "mm", "cm", "m",
    "kg", "g", "gm", "gms", "grams", "l", "ltr", "ltrs", "litre", "litres", "liter", "liters",
    "day", "days", "hour", "hours", "hr", "hrs", "h", "min", "mins", "minutes", "year", "years",
    "yr", "yrs", "month", "months", "mp", "gen", "th", "st", "nd", "rd", "pcs", "pc", "pack",
    "pair", "pairs", "x", "v", "volt", "dpi", "keys", "key", "port", "ports", "core", "cores",
    "ghz", "fps", "ms", "uk", "us", "eu", "size", "no", "number", "series", "pro", "plus",
    "ultra", "lite", "mini", "fe", "s", "nos", "people", "person", "seater", "rpm", "db", "c",
}


def _is_budget_word(word: str) -> bool:
    # "budget", "budged", "bugdet", "buget", "budjet", "budgt", "bdgt"
    return word in {"budget", "bdgt", "budgt"} or (word.startswith("b") and _similar(word, "budget", 0.72))


def _value(number: str, multiplier: str | None) -> int | None:
    try:
        value = float(number.replace(",", ""))
    except ValueError:
        return None
    return int(round(value * _MULTIPLIERS.get(multiplier or "", 1)))


_SMALL_NUMBERS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9,
    "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16,
    "seventeen": 17, "eighteen": 18, "nineteen": 19, "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50,
    "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90,
}
_SCALE_WORDS = {"hundred": 100, "thousand": 1_000, "k": 1_000, "lakh": 100_000, "lakhs": 100_000, "lac": 100_000}


def _number_words_to_digits(text: str) -> str:
    """"twenty thousand" -> "20000", "fifteen hundred" -> "1500", "two lakh" -> "200000"."""
    pattern = re.compile(
        rf"\b((?:{'|'.join(_SMALL_NUMBERS)})(?:[\s-]+(?:{'|'.join(_SMALL_NUMBERS)}))?)\s+(hundred|thousand|lakhs?|lac)\b")

    def convert(match: re.Match) -> str:
        parts = re.split(r"[\s-]+", match.group(1))
        base = sum(_SMALL_NUMBERS[p] for p in parts)
        return str(base * _SCALE_WORDS[match.group(2)])
    return pattern.sub(convert, text)


def _prepare(text: str) -> str:
    text = _number_words_to_digits(text.casefold()).replace("₹", " rs ").replace("/-", " rs ")
    text = re.sub(r"\brs\.", " rs ", text)
    text = re.sub(r"(?<=\d)(rs|inr|k|lakhs?|lacs?)\b", r" \1", text)   # "5000rs", "5k", "2lakh"
    text = re.sub(r"\b(rs|inr)(?=\d)", r"\1 ", text)                   # "rs5000"
    return text


_MENTION = re.compile(rf"(?<![a-z0-9.,]){_NUMBER}(?:\s*(k|thousands?|grand|lakhs?|lacs?)\b)?(?![a-z0-9])")
_RANGE = re.compile(
    rf"(?:between|from)?\s*{_NUMBER}\s*(k|thousand|lakhs?|lacs?)?\s*(?:-|–|to|and|se)\s*"
    rf"(?:rs\s*)?{_NUMBER}\s*(k|thousands?|lakhs?|lacs?)?(?![a-z0-9])"
)


def read_budget(text: str) -> int | None:
    """The highest price the sentence allows, in whole rupees, or None if it states none."""
    prepared = _prepare(text)
    # Ranges: "between 2000 and 5000", "2k-5k", "40 to 55k" (a shared multiplier applies to both).
    for match in _RANGE.finditer(prepared):
        low_mul, high_mul = match.group(2), match.group(4)
        before = _words(prepared[:match.start()])[-3:]
        after = _words(prepared[match.end():])[:1]
        following = after[0] if after else ""
        if following in _UNITS:
            continue
        low = _value(match.group(1), low_mul or high_mul)
        high = _value(match.group(3), high_mul or low_mul)
        if low is None or high is None or high < low:
            continue
        cued = (bool(set(before) & _PRICE_CUES) or any(_is_budget_word(w) for w in before)
                or following in _AFTER_CUES or "between" in prepared[max(0, match.start() - 9):match.start() + 8])
        if MIN_BUDGET_RUPEES <= high <= MAX_BUDGET_RUPEES and (cued or (low >= 300 and (low_mul or high_mul))):
            return high

    mentions = []
    for match in _MENTION.finditer(prepared):
        value = _value(match.group(1), match.group(2))
        if value is None or not MIN_BUDGET_RUPEES <= value <= MAX_BUDGET_RUPEES:
            continue
        before = _words(prepared[:match.start()])[-3:]
        after = _words(prepared[match.end():])[:2]
        following = after[0] if after else ""
        if following in _UNITS and not match.group(2):
            continue
        cued = (bool(set(before) & _PRICE_CUES) or any(_is_budget_word(w) for w in before)
                or following in _AFTER_CUES or _is_budget_word(following) or bool(match.group(2)))
        trailing = not _words(prepared[match.end():])
        mentions.append((value, cued, trailing, before[-1] if before else ""))
    cued_values = [value for value, cued, _, _ in mentions if cued]
    if cued_values:
        return max(cued_values)
    # A bare number at the end, right after a product word: "black wildcraft bag 5000".
    product_words = {t for terms in CATEGORY_TERMS.values() for term in terms for t in category_tokens(term)}
    product_words |= {"bag", "bags", "case", "cover", "earbuds", "shoes", "speaker", "mouse"}
    for value, _, trailing, previous in mentions:
        model_code = bool(re.fullmatch(r"(?=.*[a-z])(?=.*\d)[a-z0-9]+", previous))
        if trailing and value >= 300 and (_in_words(previous, product_words) or previous in KEYWORD_ATTRIBUTES
                                          or model_code or previous in _BRAND_KEYS):
            return value
    return None


def _in_words(word: str, words: set[str]) -> bool:
    """True if the word, or its singular form, is one of the words."""
    return word in words or bool(set(category_tokens(word)) & words)


def strip_budget(text: str) -> str:
    """The sentence without its price phrase, so search words are product words only."""
    prepared = _prepare(text)
    cue = r"(?:under|below|within|upto|up to|max(?:imum)?|less than|not more than|around|about|approx(?:imately)?|" \
          r"roughly|near|price|cost(?:ing)?|spend|budget|budged|bugdet|buget|budjet|budgt|bdgt|my budget is|budget is|" \
          r"budget of|range|between|from|bellow|undr)?"
    amount = rf"(?:rs\s*)?{_NUMBER}\s*(?:k|thousands?|grand|lakhs?|lacs?)?\s*(?:rs|inr|rupees?|only)?"
    pattern = rf"\b{cue}\s*(?:of|is|around|about)?\s*{amount}(?:\s*(?:-|–|to|and)\s*{amount})?(?:\s*(?:budget|max|tak|ka|ke andar|range))?"
    budget = read_budget(text)
    if budget is None:
        return " ".join(text.split())
    def remove_price(match: re.Match) -> str:
        # Only the phrase that holds the budget goes; "iphone 15" or "16gb" stay.
        values = [_value(n, m) for n, m in re.findall(
            rf"{_NUMBER}\s*(k|thousands?|grand|lakhs?|lacs?)?", match.group(0))]
        return " " if budget in values else match.group(0)

    cleaned = re.sub(pattern, remove_price, prepared, flags=re.IGNORECASE)
    # Remove a stranded "budget"-like word or currency word left behind.
    kept = [w for w in cleaned.split() if not _is_budget_word(re.sub(r"[^a-z]", "", w) or "x")
            and w not in {"rs", "inr", "rupees", "rupee", "under", "below", "within", "upto", "max", "around"}]
    return " ".join(kept)


# ------------------------------------------------------------------ brands

# Canonical spelling -> extra spellings. Keys are compared with spaces and punctuation removed,
# so "wild craft", "Wild-Craft" and "WILDCRAFT" are all Wildcraft; near misses are matched fuzzily.
BRANDS: dict[str, tuple[str, ...]] = {
    "Wildcraft": (), "Skybags": ("skybag", "sky bag"), "American Tourister": ("american tourist",),
    "Safari": (), "VIP": (), "Mokobara": (), "Aristocrat": (), "Gear": (), "Tommy Hilfiger": ("tommy",),
    "Lavie": (), "Caprese": (), "Baggit": (), "Fastrack": ("fast track",), "Titan": (),
    "Puma": (), "Nike": (), "Adidas": ("addidas", "adiddas"), "Reebok": ("rebok",), "Skechers": ("sketchers",),
    "ASICS": (), "New Balance": (), "Bata": (), "Campus": (), "Red Tape": (), "Woodland": (),
    "Sparx": (), "Crocs": (), "Liberty": (), "Metro": (), "Hush Puppies": (),
    "boAt": (), "Noise": (), "JBL": (), "Sony": (), "Bose": (), "Sennheiser": ("senheiser",),
    "Boult": ("boult audio",), "pTron": (), "Marshall": (), "Skullcandy": (), "Mivi": (), "Zebronics": ("zebronic",),
    "Portronics": (), "Philips": ("phillips",), "Realme": ("real me",), "OnePlus": ("one plus",),
    "Samsung": ("samsang",), "Apple": (), "Xiaomi": ("mi",), "Redmi": (), "POCO": (), "Vivo": (), "Oppo": (),
    "iQOO": ("iqoo",), "Motorola": ("moto",), "Nokia": (), "Nothing": (), "Google Pixel": ("pixel",),
    "Infinix": (), "Tecno": (), "Lava": (), "Honor": (), "Huawei": (),
    "HP": (), "Dell": (), "Lenovo": ("lenova",), "Asus": (), "Acer": (), "MSI": (), "Microsoft": (),
    "Logitech": ("logitec", "logi"), "Razer": (), "Corsair": (), "HyperX": (), "Redgear": ("red gear",),
    "Cosmic Byte": (), "Ant Esports": (), "TVS": (), "BenQ": (), "LG": (), "ViewSonic": (), "AOC": (),
    "Anker": (), "Ambrane": (), "Mi": (), "Syska": (), "Intex": (), "URBN": (), "Croma": (),
    "Fire-Boltt": ("fireboltt", "fire bolt", "fireboult"), "Amazfit": (), "Garmin": (), "Casio": (),
    "Fossil": (), "Timex": (), "Crossbeats": (), "Pebble": (), "Gizmore": (), "Hammer": (),
}
# Brands that are also ordinary words: matched only with a nearby word that shows they are brands.
_CONTEXT_BRANDS = {
    "Noise": lambda after: not (after.startswith("cancel") or after in {"free", "less", "reduction", "isolation", "isolating"}),
    "Nothing": lambda after: after in {"phone", "ear", "earbud", "earbuds", "buds", "headphone", "headphones", "cmf"},
    "Gear": lambda after: after in {"backpack", "bag", "bags", "rucksack"},
    "Metro": lambda after: after in {"shoe", "shoes", "sandal", "sandals", "slippers", "heels"},
    "Liberty": lambda after: after in {"shoe", "shoes", "sandal", "sandals", "slippers"},
    "Campus": lambda after: after in {"shoe", "shoes", "sneaker", "sneakers", "running", "sports", "slippers", "sandals"},
    "Hammer": lambda after: after in {"earbuds", "headphones", "speaker", "watch", "smartwatch", "neckband"},
    "Pebble": lambda after: after in {"watch", "smartwatch", "earbuds", "speaker"},
    "Lava": lambda after: after in {"phone", "mobile", "smartphone"},
    "Honor": lambda after: after in {"phone", "mobile", "smartphone", "band", "watch", "tablet", "pad"},
    "Apple": lambda after: after not in {"juice", "fruit", "cider"},
    "Safari": lambda after: after not in {"browser"},
    "Titan": lambda after: True,
    "Mi": lambda after: after in {"band", "phone", "tv", "power", "powerbank", "smart", "earbuds", "router"},
    "Xiaomi": lambda after: True,
}
_BRAND_KEYS: dict[str, str] = {}
for _name, _extra in BRANDS.items():
    for _spelling in (_name, *_extra):
        _BRAND_KEYS[re.sub(r"[^a-z0-9]", "", _spelling.casefold())] = _name
_SHORT_EXTRA = {"mi", "moto", "logi", "pixel", "tommy"}  # extra spellings that must match exactly

# Words that are never read as a misspelled brand.
_NOT_BRANDS = {
    "black", "white", "brown", "green", "bluetooth", "budget", "budged", "speaker", "speakers", "headphones",
    "laptop", "laptops", "wireless", "rupees", "phone", "mobile", "backpack", "shoes", "sneakers", "watch",
    "watches", "under", "below", "within", "monitor", "keyboard", "mouse", "gaming", "running", "school",
    "college", "office", "travel", "leather", "silver", "purple", "yellow", "orange", "maroon", "medium",
    "large", "small", "light", "lightweight", "waterproof", "noise", "cancelling", "charger", "charging",
    "cover", "tablet", "earbuds", "something", "anything", "nothing", "around", "about", "price", "cheap",
    "best", "good", "great", "bags", "bagpack", "pouch", "sports", "casual", "formal", "power", "powerbank",
    "smart", "smartwatch", "mechanical", "battery", "camera", "screen", "display", "storage", "memory",
    "sound", "boots", "bottle", "jacket", "sandals", "slippers", "trolley", "suitcase", "luggage", "brand",
    "branded", "wired", "adidas", "puma", "please", "need", "want", "looking", "show", "find", "gift",
    "sister", "brother", "mother", "father", "daughter", "friend", "between", "budjet", "bugdet",
    "dollar", "rupee", "thousand", "grand", "lakh", "inches", "litre", "pocket", "pockets", "compartment",
    "compartments", "padded", "straps", "strap", "printed", "plain", "stylish", "trendy", "premium",
    "comfortable", "cushion", "durable", "strong", "sturdy", "light", "heavy", "music", "phones", "earphones",
}


# Product lines that name their maker: "iphone 15" is an Apple phone.
PRODUCT_LINES = {"iphone": "Apple", "ipad": "Apple", "macbook": "Apple", "airpods": "Apple", "airpod": "Apple",
                 "galaxy": "Samsung", "pixel": "Google Pixel", "thinkpad": "Lenovo", "ideapad": "Lenovo",
                 "zenbook": "Asus", "vivobook": "Asus", "inspiron": "Dell", "pavilion": "HP", "victus": "HP",
                 "rockerz": "boAt", "airdopes": "boAt", "stone": None}


def product_line(text: str) -> str | None:
    """The product-line word the sentence uses ("iPhone"), if its maker was read from it."""
    for word in _words(text):
        if PRODUCT_LINES.get(word):
            return {"iphone": "iPhone", "ipad": "iPad", "macbook": "MacBook", "airpods": "AirPods",
                    "airpod": "AirPods"}.get(word, word.capitalize())
    return None


def read_brand(text: str) -> tuple[str | None, set[int]]:
    """The brand the sentence names (canonical spelling) and the word positions it used."""
    name, positions = _read_brand_name(text)
    if name:
        return name, positions
    for index, word in enumerate(_words(text)):
        if PRODUCT_LINES.get(word):
            return PRODUCT_LINES[word], set()
    return None, set()


def brand_in_sentence(brand: str, request: str) -> bool:
    """True if the sentence itself names this brand (exactly, split, or misspelled)."""
    key = re.sub(r"[^a-z0-9]", "", brand.casefold())
    if len(key) < 2:
        return False
    if read_brand(request)[0] and re.sub(r"[^a-z0-9]", "", read_brand(request)[0].casefold()) == key:
        return True
    words = _words(request)
    for size in (1, 2, 3):
        for start in range(len(words) - size + 1):
            span = "".join(words[start:start + size])
            if span == key or (len(key) >= 5 and _similar(span, key, 0.85)):
                return True
    return False


def _read_brand_name(text: str) -> tuple[str | None, set[int]]:
    words = _words(text)
    # Exact matches on 3-, 2- and 1-word spans, longest first.
    for size in (3, 2, 1):
        for start in range(len(words) - size + 1):
            span = words[start:start + size]
            key = "".join(span)
            name = _BRAND_KEYS.get(key)
            if not name:
                continue
            after = words[start + size] if start + size < len(words) else ""
            check = _CONTEXT_BRANDS.get(name)
            if check is not None and not check(after):
                continue
            if size == 1 and key in _SHORT_EXTRA and name in _CONTEXT_BRANDS and not _CONTEXT_BRANDS[name](after):
                continue
            return name, set(range(start, start + size))
    # Near misses ("wildcrft", "skybag", "samsang", "lenova"): 1- and 2-word spans of 5+ letters.
    best: tuple[float, str, set[int]] | None = None
    for size in (2, 1):
        for start in range(len(words) - size + 1):
            span = words[start:start + size]
            if any(w in _NOT_BRANDS or w.isdigit() for w in span):
                continue
            key = "".join(span)
            if len(key) < 5:
                continue
            for brand_key, name in _BRAND_KEYS.items():
                if len(brand_key) < 5 or name in _CONTEXT_BRANDS or brand_key[0] != key[0]:
                    continue
                ratio = difflib.SequenceMatcher(None, key, brand_key).ratio()
                if ratio >= 0.82 and (best is None or ratio > best[0]):
                    best = (ratio, name, set(range(start, start + size)))
    if best:
        return best[1], best[2]
    return None, set()


# ------------------------------------------------------------------ category

_BAG_WORDS = {"bag", "bags", "bagpack", "bagpak", "backpak", "bakpack", "schoolbag", "collegebag"}
_NOT_BACKPACK_BAGS = {"handbag", "handbags", "purse", "tote", "duffel", "duffle", "sling", "clutch", "trolley",
                      "suitcase", "luggage", "sleeping", "gym", "trolly", "travel bag", "duffle", "wallet", "pouch", "messenger", "shopping", "tiffin"}
_CATEGORY_TYPOS = {"hedphones": "headphones", "headphone": "headphones", "earbud": "earbuds", "erbuds": "earbuds",
                   "earpods": "earbuds", "airpod": "airpods", "neckband": "earphones", "tws": "earbuds",
                   "mobile": "phone", "mobiles": "phone", "smartwatch": "smartwatch", "smart watch": "smartwatch",
                   "labtop": "laptop", "lapy": "laptop", "laptp": "laptop", "keybord": "keyboard",
                   "mouce": "mouse", "spekar": "speaker", "speeker": "speaker", "spekaer": "speaker",
                   "powerbank": "power bank", "sneekers": "sneakers", "shose": "shoes", "shoos": "shoes",
                   "sandal": "shoes", "sandals": "shoes", "slipper": "shoes", "slippers": "shoes",
                   "floaters": "shoes", "loafers": "shoes", "boots": "shoes", "flip": "shoes", "chappal": "shoes",
                   "chappals": "shoes", "earphone": "earphones", "moniter": "monitor", "tab": "tablet",
                   "bagpack": "backpack", "bagpak": "backpack", "backpak": "backpack", "bakpack": "backpack"}


def names_several_categories(text: str) -> bool:
    """True for "keyboard and mouse combo": the sentence names more than one product type."""
    fixed = " ".join(_CATEGORY_TYPOS.get(w, w) for w in _words(text))
    return len(categories_in_text(fixed) - {"apparel"}) > 1


def read_category(text: str) -> str:
    """One product type the sentence names, or "other" if it names none or several."""
    words = _words(text)
    fixed = " ".join(_CATEGORY_TYPOS.get(w, w) for w in words)
    found = categories_in_text(fixed) - {"apparel"}
    if len(found) == 1:
        return found.pop()
    if not found and set(words) & _BAG_WORDS and not set(words) & _NOT_BACKPACK_BAGS:
        return "backpack"
    if not found:
        # Product lines say what the product is: "galaxy s24" is a phone, "jbl tune 510bt" headphones.
        for index, word in enumerate(words):
            line = _LINE_CATEGORY.get(word)
            if line and (line[1] is None or line[1] in words):
                return line[0]
    return OTHER


# Product-line word -> (category, brand word that must also appear, or None).
_LINE_CATEGORY = {
    "galaxy": ("phone", None), "pixel": ("phone", None), "redmi": ("phone", None), "iqoo": ("phone", None),
    "airdopes": ("headphones", None), "rockerz": ("headphones", None), "airpods": ("headphones", None),
    "tune": ("headphones", "jbl"), "flip": ("speaker", "jbl"), "charge": ("speaker", "jbl"), "go": ("speaker", "jbl"),
    "stone": ("speaker", "boat"), "soundcore": ("speaker", None), "macbook": ("laptop", None),
    "vivobook": ("laptop", None), "inspiron": ("laptop", None), "pavilion": ("laptop", None), "victus": ("laptop", None),
}


def category_words(category: str) -> set[str]:
    words = {t for term in CATEGORY_TERMS.get(category, ()) for t in category_tokens(term)}
    words |= {w for w, target in _CATEGORY_TYPOS.items() if target in CATEGORY_TERMS.get(category, ()) or target == category}
    if category == "backpack":
        words |= _BAG_WORDS
    if category == "headphones":
        words |= {"earphones", "earbuds", "earbud", "airpods", "neckband", "tws", "headphones", "earpods"}
    if category == "shoes":
        words |= {"sandals", "slippers", "sandal", "slipper", "boots", "floaters", "loafers", "chappal", "chappals"}
    if category == "watch":
        words |= {"smartwatch", "smartwatches", "smart"}
    if category == "phone":
        words |= {"mobile", "mobiles", "smartphone", "smartphones"}
    return words | {category}


# ------------------------------------------------------------------ features

KEYWORD_ATTRIBUTES = (
    # colours
    "black", "white", "silver", "grey", "gray", "blue", "red", "green", "pink", "gold", "navy", "brown",
    "beige", "maroon", "olive", "purple", "yellow", "orange", "cream", "khaki", "teal", "tan", "rose gold",
    "multicolor", "transparent", "matte black",
    # connectivity and power
    "wireless", "wired", "bluetooth", "usb-c", "type-c", "rechargeable", "fast charging", "magsafe",
    # audio
    "noise cancelling", "noise cancellation", "anc", "bass", "mic", "over-ear", "on-ear", "in-ear", "neckband",
    # build and use
    "waterproof", "water resistant", "gaming", "mechanical", "backlit", "rgb", "ergonomic", "silent", "foldable",
    "portable", "lightweight", "laptop compartment", "running", "leather", "canvas", "anti-theft", "4k",
    "5g", "amoled", "oled", "touchscreen", "touch screen", "gps", "calling", "bluetooth calling",
    "white sole", "high top", "low top", "slip-on",
)
_SYNONYMS = {
    "anc": {"noise", "cancelling", "cancellation", "canceling"},
    "noise cancelling": {"anc"}, "noise cancellation": {"anc"},
    "waterproof": {"water", "resistant", "proof"}, "water resistant": {"waterproof"},
    "bt": {"bluetooth"}, "bluetooth": {"bt"},
    "grey": {"gray"}, "gray": {"grey"}, "colour": {"color"}, "color": {"colour"},
    "cancelling": {"canceling", "cancellation", "cancel", "cancelation"},
    "cancellation": {"cancelling", "canceling", "cancel", "cancelation"},
    "type": {"usb"}, "usb": {"type"},
}
# Words that never make a feature on their own: they describe use, not the product.
_FILLER = {
    "a", "an", "the", "for", "with", "and", "or", "of", "my", "me", "in", "to", "on", "i", "want", "need",
    "looking", "buy", "get", "show", "find", "please", "some", "good", "best", "nice", "cheap", "new",
    "colour", "color", "design", "type", "style", "feature", "features", "model", "version", "edition",
    "quality", "product", "item", "one", "brand", "branded", "original", "genuine", "online", "india",
    "room", "home", "office", "college", "school", "gym", "travel", "trip", "daily", "everyday", "use",
    "usage", "personal", "gift", "mom", "dad", "mother", "father", "wife", "husband", "son", "daughter",
    "boyfriend", "girlfriend", "friend", "brother", "sister", "work", "study", "studies", "classes", "class",
    "budget", "price", "cost", "rs", "inr", "rupees", "under", "below", "within", "around", "about", "max",
    "range", "only", "also", "should", "must", "have", "having", "has", "is", "it", "that", "which", "like",
    "can", "be", "very", "really", "kind", "sort", "pair", "set", "piece", "something", "thing",
}


def _grounded(word: str, request_words: set[str]) -> bool:
    if word in request_words:
        return True
    if _SYNONYMS.get(word, set()) & request_words:
        return True
    return any(_similar(word, other) for other in request_words if len(other) >= 4)


def ground_features(features: list[str], request: str, brand: str | None, category: str) -> list[str]:
    """Keep only features the sentence actually states, without the brand or product word.

    "wild craft bag" -> dropped (brand + product word), "black colour" -> "black",
    "laptop compartment" from "black bag" -> dropped (not said), "wirless" in the sentence
    still grounds "wireless".
    """
    request_words = set(_words(request))
    for phrase in _SYNONYMS:
        if phrase in " ".join(_words(request)):
            request_words |= _SYNONYMS[phrase]
    brand_words = set(_words(brand or ""))
    brand_key = re.sub(r"[^a-z0-9]", "", (brand or "").casefold())
    product_words = category_words(category) | _BAG_WORDS
    output: list[str] = []
    seen: set[str] = set()
    for feature in features:
        words = _words(str(feature))
        if not words:
            continue
        if brand_key and "".join(words) == brand_key:
            continue
        kept = [w for w in words if w not in _FILLER and w not in brand_words]
        if brand_key:
            # Drop a brand split across words ("wild" + "craft").
            joined = "".join(kept)
            if brand_key in joined:
                kept = [w for w in kept if w not in brand_key]
        while kept and _in_words(kept[-1], product_words):
            kept = kept[:-1]
        if not kept or all(w.isdigit() for w in kept):
            continue
        if not all(_grounded(w, request_words) for w in kept):
            continue
        # Features name the product's own attributes, never another product type ("laptop" in "bag for laptop").
        if len(kept) == 1 and kept[0] in {t for c in CATEGORY_TERMS for t in category_words(c)} - product_words:
            continue
        text = " ".join(kept)
        if text in seen:
            continue
        seen.add(text)
        output.append(text)
    return output[:6]


def keyword_features(request: str) -> list[str]:
    """Plain attributes stated in the sentence, longest phrase first ("noise cancelling" before "noise")."""
    text = f" {' '.join(_words(request.replace('-', ' ')))} "
    found: list[str] = []
    for feature in sorted(KEYWORD_ATTRIBUTES, key=len, reverse=True):
        phrase = " ".join(_words(feature.replace("-", " ")))
        if f" {phrase} " in text and not any(phrase in f for f in found):
            found.append(feature)
            text = text.replace(f" {phrase} ", " ")
    # Specifications such as "16gb ram", "10000mah", "35l", "15.6 inch", "144hz".
    for match in re.finditer(r"\b(\d+(?:\.\d+)?)\s*(gb|tb|mah|hz|inch|l|litre|liter|w)\b(\s+(?:ram|ssd|storage|rom))?",
                             request.casefold()):
        found.append(f"{match.group(1)}{match.group(2)}{match.group(3) or ''}".strip())
    order = {f: request.casefold().find(f.split()[0]) for f in found}
    return sorted(found, key=lambda f: order[f] if order[f] >= 0 else 999)[:6]


# ------------------------------------------------------------------ whole sentence

def read_sentence(request: str) -> dict:
    """Keyword reading of the whole sentence: category, brand, features, budget, search text."""
    brand, _ = read_brand(request)
    category = read_category(request)
    features = brand_first(keyword_features(request), brand, request)
    return {
        "category": category, "brand": brand, "required_features": features[:6],
        "max_price_rupees": read_budget(request), "search_text": search_text(request, brand),
    }


def brand_first(features: list[str], brand: str | None, request: str) -> list[str]:
    """Put the brand first as a required feature, so search, ranking and the policy gate all use it.

    When the maker was read from a product line ("iphone 15"), the line word is used instead,
    because listings and accessories name the line ("for iPhone 15") more reliably than the maker.
    """
    if not brand:
        return features[:6]
    first = brand if _read_brand_name(request)[0] else (product_line(request) or brand)
    brand_words = set(_words(brand)) | set(_words(first))
    # "red" in "Red Tape" is part of the brand, not a colour the person asked for.
    rest = [f for f in features if f.casefold() not in {brand.casefold(), first.casefold()}
            and not set(_words(f)) <= brand_words]
    return [first, *rest][:6]


def search_text(request: str, brand: str | None) -> str:
    """The sentence as search words: price phrase removed and the brand spelled properly."""
    text = strip_budget(request)
    if brand:
        _, positions = _read_brand_name(text)
        words = text.split()
        plain = _words(text)
        if positions and len(plain) == len(words):
            first = min(positions)
            words = [w for i, w in enumerate(words) if i not in positions or i == first]
            words[first] = brand
            text = " ".join(words)
        elif not positions and not product_line(text) and brand.casefold() not in text.casefold():
            text = f"{brand} {text}"
    return _trim_chatter(text)[:500] or request[:500]


_LEAD_CHATTER = re.compile(
    r"^(?:(?:hi|hey|hello|please|pls|plz|can you|could you|i|we|am|want|wanna|need|would like|like|looking|"
    r"look|for|to|buy|get|find|show|me|search|suggest|a|an|some|good)\b[\s,]*)+", re.IGNORECASE)
_TRAIL_CHATTER = {"my", "is", "of", "with", "for", "and", "around", "about", "in", "the", "a", "an", "please",
                  "pls", "only", "max", "budget", "approx", "rs", "price", "range", "under", "below", "within", "my budget"}


def _trim_chatter(text: str) -> str:
    """"i want a black Wildcraft bag my" -> "black Wildcraft bag"."""
    words = _LEAD_CHATTER.sub("", " ".join(text.split())).split()
    while words and words[-1].casefold().strip(",.") in _TRAIL_CHATTER:
        words.pop()
    return " ".join(words)
