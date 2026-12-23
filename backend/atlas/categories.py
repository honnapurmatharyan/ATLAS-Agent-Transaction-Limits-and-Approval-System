"""Single source of truth for ATLAS product categories.

Search ranking, proposal-time category inference, the policy gate, the request
schemas, and the vision schema all use this module, so a listing that ranks as a
category match is also inferred as that category when a proposal is created.

The vocabulary is small and auditable on purpose. Extend it from measured
evaluation misses; never let an opaque model decide purchase eligibility.
"""
from __future__ import annotations

import re

OTHER = "other"

# Terms are matched as whole tokens after alias normalization (see tokens()).
CATEGORY_TERMS: dict[str, tuple[str, ...]] = {
    "backpack": ("backpack", "rucksack", "daypack", "bookbag", "knapsack"),
    "headphones": ("headphone", "headset", "earphone", "earbud", "buds", "airpods"),
    "shoes": ("shoe", "sneaker", "trainer", "footwear", "kick", "slide", "cleat"),
    "watch": ("watch", "fitness tracker", "smartwatch"),
    # Phone-only product lines: store titles such as "Samsung Galaxy M35 5G (128 GB)" never say "phone".
    "phone": ("phone", "smartphone", "mobile phone", "iphone", "narzo", "redmi note", "galaxy m", "moto g"),
    "laptop": ("laptop", "notebook", "macbook", "chromebook", "thinkpad", "ideapad", "zenbook"),
    "tablet": ("tablet", "ipad", "galaxy tab"),
    # Everyday computer peripherals and accessories.
    "mouse": ("mouse",),
    "keyboard": ("keyboard",),
    "monitor": ("monitor",),
    "speaker": ("speaker", "soundbar"),
    "power bank": ("power bank", "powerbank"),
}

# Ordered list used by schemas and the UI. "other" means "not one of the above".
CATEGORIES: tuple[str, ...] = (*CATEGORY_TERMS, OTHER)

# A title containing one of these words describes an accessory, not the device
# itself: "Laptop Backpack", "iPhone 16 Case", "Watch Strap". Keep this list to
# words that do not normally appear in a device's own title (not "keyboard"). Device categories
# are suppressed for such titles so an accessory can never satisfy a device intent.
ACCESSORY_TERMS = {
    "case", "cover", "sleeve", "bag", "backpack", "charger", "adapter",
    "skin", "protector", "strap", "mount", "dock", "stand", "holder", "tripod", "cooler", "guard", "tempered",
}
DEVICE_CATEGORIES = {"phone", "laptop", "tablet", "watch"}
# "Mouse Pad", "Keyboard Cover", "Monitor Stand" describe an accessory of the peripheral.
PERIPHERAL_CATEGORIES = {"mouse", "keyboard", "monitor", "speaker"}
HEADPHONE_ACCESSORY_TERMS = {"cover", "skin", "protector", "silicone", "pouch", "tip", "hook", "replacement", "stand"}
PERIPHERAL_ACCESSORY_TERMS = {"pad", "mat", "mousepad", "cover", "skin", "protector", "stand", "mount", "arm", "case"}

# Words after which a title describes what the product works with or includes, not
# what it is: "Wireless Keyboard for MacBook", "HP Laptop with Backlit Keyboard".
CONTEXT_CONNECTORS = {"for", "with", "compatible", "includes", "including", "plus"}

APPAREL_TERMS = {
    "jacket", "coat", "shirt", "tshirt", "tee", "hoodie", "sweatshirt", "tracksuit",
    "trackpant", "trackpants", "trouser", "trousers", "jeans", "dress", "skirt", "jersey",
}

TOKEN_ALIASES = {
    "shoes": "shoe", "sneaker": "shoe", "sneakers": "shoe", "trainer": "shoe",
    "trainers": "shoe", "footwear": "shoe", "kicks": "shoe", "slides": "slide", "cleats": "cleat",
    "backpacks": "backpack", "rucksack": "backpack", "rucksacks": "backpack",
    "daypack": "backpack", "daypacks": "backpack", "bookbag": "backpack",
    "knapsack": "backpack", "knapsacks": "backpack",
    "headphones": "headphone", "headsets": "headphone", "headset": "headphone",
    "earphone": "earbud", "earphones": "earbud", "earbuds": "earbud", "buds": "earbud",
    "watches": "watch", "smartwatch": "watch", "smartwatches": "watch",
    "phones": "phone", "smartphone": "phone", "smartphones": "phone", "mobiles": "mobile",
    "laptops": "laptop", "notebooks": "notebook", "tablets": "tablet", "ipads": "ipad",
    "cases": "case", "covers": "cover", "sleeves": "sleeve", "bags": "bag", "chargers": "charger",
    "straps": "strap", "bands": "band",
    "mice": "mouse", "keyboards": "keyboard", "monitors": "monitor", "speakers": "speaker",
    "soundbars": "soundbar", "powerbank": "powerbank", "powerbanks": "powerbank", "banks": "bank",
    "pads": "pad", "mats": "mat", "mousepads": "mousepad", "stands": "stand",
    "sambas": "samba", "outsole": "sole", "outsoles": "sole",
}

_CANONICAL_BY_KEY: dict[str, str] = {}


def tokens(text: str) -> list[str]:
    output = []
    for token in re.findall(r"[a-z0-9]+", str(text).casefold()):
        if token in TOKEN_ALIASES:
            output.append(TOKEN_ALIASES[token])
            continue
        if len(token) > 4 and token.endswith("s") and not token.endswith("ss"):
            token = token[:-1]
        output.append(TOKEN_ALIASES.get(token, token))
    return output


def normalize(text: str) -> str:
    return " ".join(tokens(text))


def _contains_terms(text_tokens: set[str], terms: tuple[str, ...]) -> bool:
    return any(set(tokens(term)).issubset(text_tokens) for term in terms)


def canonical_category(category: str) -> str:
    """Map user/UI input such as "Headphones", "phones" or "Laptop" to a known key."""
    key = normalize(category)
    if not _CANONICAL_BY_KEY:
        for name in CATEGORIES:
            _CANONICAL_BY_KEY[normalize(name)] = name
            _CANONICAL_BY_KEY[name] = name
    return _CANONICAL_BY_KEY.get(key, key)


def is_known_category(category: str) -> bool:
    return canonical_category(category) in CATEGORIES


def category_terms(category: str) -> tuple[str, ...]:
    key = canonical_category(category)
    return CATEGORY_TERMS.get(key, (key,))


def categories_in_text(text: str) -> set[str]:
    """Every category (plus "apparel") that the text names, with accessory suppression.

    Categories named only after a connector such as "for" or "with" are ignored when the
    words before it already name one, so "Keyboard for Laptop" is a keyboard and
    "Laptop with Backlit Keyboard" is a laptop.
    """
    all_tokens = tokens(text)
    for index, token in enumerate(all_tokens):
        if token in CONTEXT_CONNECTORS and index > 0:
            head = " ".join(all_tokens[:index])
            head_found = _categories_in_tokens(head)
            if head_found - {"apparel"}:
                return head_found | ({"apparel"} if set(all_tokens) & APPAREL_TERMS else set())
            break
    return _categories_in_tokens(text)


def _categories_in_tokens(text: str) -> set[str]:
    text_tokens = set(tokens(text))
    # Model names glue words to numbers ("Buds3", "Tab10"); match on the word part
    # for category detection only, so identity matching still sees "buds3".
    text_tokens |= set(tokens(" ".join(re.findall(r"[a-z]+(?=\d)", str(text).casefold()))))
    found = {name for name, terms in CATEGORY_TERMS.items() if _contains_terms(text_tokens, terms)}
    if text_tokens & ACCESSORY_TERMS:
        found -= DEVICE_CATEGORIES
    if text_tokens & PERIPHERAL_ACCESSORY_TERMS:
        found -= PERIPHERAL_CATEGORIES
    # Earbuds ship in a "charging case", so a plain "case" does not make an accessory here,
    # but "AirPods Pro 3 Silicone Case" or "Earbud Cover" does.
    if text_tokens & HEADPHONE_ACCESSORY_TERMS or ("case" in text_tokens and "charging" not in text_tokens):
        found.discard("headphones")
    if text_tokens & APPAREL_TERMS:
        found.add("apparel")
    return found


def infer_category(title: str, description: str = "") -> str:
    """Infer one category for a listing, title first. Ambiguity fails closed to "other".

    The title is the listing's identity; the description is only consulted when
    the title names no category. When several categories are named, ATLAS does
    not guess: the result is "other", which can only satisfy an "other" intent.
    """
    for text in (title, description):
        found = categories_in_text(text) - {"apparel"}
        if len(found) == 1:
            return found.pop()
        if found or categories_in_text(text):
            return OTHER
    return OTHER
