"""Conservative INR-only price hint extraction for simulation previews."""
import re
from decimal import Decimal, InvalidOperation
from urllib.parse import urlsplit

_PRICE = re.compile(
    r"(?:₹|\bINR\b|\bRs\.?\s*)\s*"
    r"([0-9]+(?:(?:[,\s][0-9]{2,3})+)?(?:\.[0-9]{1,2})?)",
    re.IGNORECASE,
)


def extract_indicative_inr_paise(text: str) -> int | None:
    """Return the first explicitly INR-marked amount; never infer from a bare number."""
    match = _PRICE.search(text)
    if not match:
        return None
    try:
        rupees = Decimal(match.group(1).replace(",", "").replace(" ", ""))
    except InvalidOperation:
        return None
    if not 0 < rupees <= 1_000_000:
        return None
    return int(rupees * 100)


# A store page's text is full of prices of adverts and similar products, often before its own. Only the
# product's own price block is trusted for display: "4.3 | 6,052 42% 25,999 ₹15,082 ... Buy at ₹14,327".
_OWN_PRICE = (
    re.compile(r"\d\.\d\s*\|\s*[\d,]+\s+(?:\S{0,2}\d{1,2}%\s+)?(?:₹?[\d,]+\s+)?(₹[\d,]+)"),
    re.compile(r"(₹[\d,]+)(?:\s+\+₹\d+[^₹]{0,40})?\s+Buy at ₹"),
)


# The other stores' own price blocks, as their product pages read today.
_STORE_PRICE = {
    "reliancedigital.in": (re.compile(r"Deal Price\s*(₹[\d,.]+)"), re.compile(r"(₹[\d,.]+)\s+(?:Product Info\b|MRP\s*₹)")),
    "tatacliq.com": (re.compile(r"#{2,5}\s*(₹[\d,.]+)\s+(?:MRP|Inclusive of all taxes)"),),
    "myntra.com": (re.compile(r"Selling Price\W*(Rs\.\s*[\d,]+)"),),
    "jiomart.com": (re.compile(r"(₹[\d,.]+)\s+\d{1,2}% Off\s+M\.R\.P"),),
    "ajio.com": (re.compile(r"Online in India at (Rs\.\s*[\d,]+)"),),
    "gonoise.com": (re.compile(r"#{1,6}\s*(₹[\d,.]+)\s+~{0,2}₹[\d,.]+~{0,2}\s+(?:\d{1,2}% off\s+)?\(MRP"),),
    "meesho.com": (re.compile(r"#{2,5}\s*(₹[\d,.]+)\s+#*\s*Select Size"),),
}


def _on_store(host: str, store: str) -> bool:
    return host == store or host.endswith("." + store)


def own_price_paise(url: str, page_text: str) -> int | None:
    """The product's own listed price, or None when it cannot be told apart from other prices on the page."""
    host = (urlsplit(url).hostname or "").casefold()
    if _on_store(host, "flipkart.com"):
        patterns = _OWN_PRICE
    else:
        patterns = next((found for store, found in _STORE_PRICE.items() if _on_store(host, store)), ())
    for pattern in patterns:
        match = pattern.search(page_text)
        if match:
            return extract_indicative_inr_paise(match.group(1).rstrip(".,"))
    return None


def listing_price_paise(url: str, snippet: str, title: str = "") -> int | None:
    """Price hint for a search result; the one reading used for display, ranking and one-click simulation.

    Flipkart page text usually starts with adverts, so there the first amount is often another
    product's: use the product's own price block or nothing. Elsewhere use the first INR amount.
    """
    host = (urlsplit(url).hostname or "").casefold()
    if _on_store(host, "flipkart.com"):
        return own_price_paise(url, snippet)
    return extract_indicative_inr_paise(snippet) or extract_indicative_inr_paise(title)
