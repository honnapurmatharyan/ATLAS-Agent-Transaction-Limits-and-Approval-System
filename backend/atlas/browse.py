"""Category browsing for shoppers who are just looking.

Each category has a fixed set of searches, limited to trusted stores. The results are kept
in SQLite and shared by every visit, so opening a category is instant and costs no search:

- First visit ever: the searches run once (about 2 s) and the products are saved.
- Later visits: saved products are returned at once. When they are older than REFRESH_AFTER,
  they are still returned at once and a refresh runs in the background.

Saved products are display data, not search candidates: they have no candidate id and cannot
be proposed or paid. choose_item() turns one into a short-lived candidate, marked
capture_source='browse'. Because its preview price may be days old, the service refuses
one-click simulation for it: the user must open the store page and confirm price and options.
"""
from __future__ import annotations

import hashlib
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from urllib.parse import urlsplit
from uuid import uuid4

from .categories import CATEGORY_TERMS, canonical_category, infer_category
from .database import append_audit_event, database, json_dump, json_load
from .india_price import extract_indicative_inr_paise
from .ranking import category_matches, rank_candidates
from .seller_trust import assess_url
from .web_search import search_products

REFRESH_AFTER = timedelta(days=3)
RETRY_AFTER_SECONDS = 600  # after a refresh that failed or found nothing, wait before searching again
CHOSEN_TTL = timedelta(minutes=30)  # time to open the store page and confirm, as for extension captures
MAX_ITEMS = 24

# Naming real models returns single-product pages; the bare word "laptop" returns lists and articles.
# Every search here costs one Tavily request per refresh, so keep it to two per category.
BROWSE_QUERIES: dict[str, tuple[str, ...]] = {
    "phone": ("Samsung Galaxy M35 M16 5G (128 GB Storage, 6 GB RAM)", "REDMI Note 14 realme Narzo 5G (128 GB Storage, 6 GB RAM)"),
    "laptop": ("HP 15 Lenovo IdeaPad Slim 3 Dell Inspiron laptop", "Acer Aspire Lite ASUS Vivobook Chromebook laptop"),
    "headphones": ("boAt Rockerz Sony WH wireless headphones", "OnePlus Buds Noise Buds realme Buds wireless earbuds"),
    "watch": ("Noise ColorFit boAt Fire-Boltt smartwatch", "Titan Casio Fastrack analog watch"),
    "shoes": ("Nike Adidas Puma running shoes", "Campus Asian Bata casual sneakers shoes"),
    "backpack": ("Wildcraft Skybags American Tourister backpack", "Safari HP Dell laptop backpack 30 L"),
    "tablet": ("Samsung Galaxy Tab A Redmi Pad tablet", "Lenovo Tab OnePlus Pad Apple iPad tablet"),
    "speaker": ("JBL Go boAt Stone Bluetooth speaker", "Sony Mivi Zebronics portable Bluetooth speaker"),
    "power bank": ("Mi Ambrane power bank 20000mAh", "boAt URBN Samsung power bank 10000mAh"),
    "mouse": ("Logitech M331 M185 M221 wireless optical mouse", "HP Dell Lenovo wireless optical mouse"),
    "keyboard": ("Logitech K380 K230 wireless keyboard", "Redragon Zebronics Cosmic Byte mechanical gaming keyboard"),
    "monitor": ("LG Samsung 24 inch Full HD IPS monitor", "Acer BenQ MSI 27 inch gaming monitor"),
}

# Pages that sell one product, by the URL shapes the trusted stores use.
_PRODUCT_PATH = re.compile(
    r"/p/|/dp/|/gp/product/|/products?/|/p-mp\d|/t/[^/]+/|/\d{6,}/buy|/\d{6,}\.html|/[A-Z]{2}\d{4}\.html", re.IGNORECASE)
_NOT_PRODUCT_PATH = re.compile(
    r"/(?:blogs?|unboxed|news|search|reviews?|product-reviews|collections?/[^/]+/?$)(?:/|\?|$)", re.IGNORECASE)
# Shop wording around the product name: "... - Buy X Online at Best Price", "X Price in India", "X | Croma".
_TITLE_TAIL = re.compile(
    r"\s*(?:[-|:]\s*buy\b|\bprice in india\b|\bonline (?:at|from)\b|\bat best price|\bat lowest price|\s\|\s|\s:\s|"
    r"\s-\s(?:flipkart|amazon|croma|myntra|reliance digital)).*$", re.IGNORECASE | re.DOTALL)
_TITLE_HEAD = re.compile(r"^\s*(?:buy|amazon\.in\s*:)\s+", re.IGNORECASE)

# A store page's text is full of prices of adverts and similar products, often before its own. Only the
# product's own price block is trusted for display: "4.3 | 6,052 42% 25,999 ₹15,082 ... Buy at ₹14,327".
_OWN_PRICE = (
    re.compile(r"\d\.\d\s*\|\s*[\d,]+\s+(?:\S{0,2}\d{1,2}%\s+)?(?:₹?[\d,]+\s+)?(₹[\d,]+)"),
    re.compile(r"(₹[\d,]+)(?:\s+\+₹\d+[^₹]{0,40})?\s+Buy at ₹"),
    re.compile(r"(₹[\d,.]+)\s+Product Info\b"),  # Reliance Digital
)

# Product photos are loaded by the user's browser, only from these store image servers.
_IMAGE_URL = re.compile(
    r"^https://(?:rukmini[m\d]*\.flixcart\.com/image/|m\.media-amazon\.com/images/I/)[\w./,%?=&+\-]+$")

_locks = {name: threading.Lock() for name in BROWSE_QUERIES}
_retry_at: dict[str, float] = {}


class UnknownCategoryError(KeyError):
    pass


def _key(category: str) -> str:
    key = canonical_category(category)
    if key not in BROWSE_QUERIES:
        raise UnknownCategoryError(category)
    return key


def display_title(title: str) -> str:
    name = _TITLE_TAIL.sub("", _TITLE_HEAD.sub("", " ".join(title.replace("\u200e", "").split()))).strip(" -|:,.")
    return name[:160]


def _is_product_page(url: str) -> bool:
    parts = urlsplit(url)
    return bool(_PRODUCT_PATH.search(parts.path)) and not _NOT_PRODUCT_PATH.search(parts.path)


def _product_image(images: object) -> str | None:
    for image in images if isinstance(images, list) else []:
        if isinstance(image, str) and len(image) <= 600 and _IMAGE_URL.match(image):
            return image
    return None


def own_price_paise(page_text: str) -> int | None:
    """The product's own listed price, or None when it cannot be told apart from other prices on the page."""
    for pattern in _OWN_PRICE:
        match = pattern.search(page_text)
        if match:
            return extract_indicative_inr_paise(match.group(1))
    return None


def _to_items(results: list[dict], category: str) -> list[dict]:
    """Keep single-product pages of this category from trusted stores, each once."""
    items, seen = [], set()
    for item in rank_candidates(results, category, []):
        # The same product page in English instead of Hindi, Gujarati and so on.
        item = {**item, "url": re.sub(r"^(https://www\.flipkart\.com/)[a-z]{2}/", r"\1", item["url"])}
        name = display_title(item["title"])
        assessment = assess_url(item["url"])
        if (assessment.tier != "trusted" or not _is_product_page(item["url"])
                or not name or not category_matches(item["title"], category)
                # The payment policy infers the category again, so never show what it would refuse.
                or infer_category(item["title"], item["snippet"]) != category):
            continue
        page_text = item.get("page_text") or item["snippet"]
        price = own_price_paise(page_text) or own_price_paise(item["snippet"])
        if price is None and re.search(r"\bNotify Me\b", page_text):
            continue  # sold out
        if name.casefold() in seen:
            continue
        seen.add(name.casefold())
        items.append({
            "item_id": hashlib.sha256(item["url"].encode()).hexdigest()[:24],
            "name": name, "title": item["title"], "url": item["url"], "snippet": item["snippet"],
            "seller": assessment.label, "image_url": _product_image(item.get("images")),
            "indicative_price_paise": price,
        })
    # Cards with a price and a photo first; the order is otherwise the ranking's.
    items.sort(key=lambda i: (i["indicative_price_paise"] is None, i["image_url"] is None))
    return items[:MAX_ITEMS]


def _saved(category: str) -> tuple[list[dict], datetime] | None:
    with database() as conn:
        row = conn.execute("SELECT items_json,fetched_at FROM browse_cache WHERE category=?", (category,)).fetchone()
    return (json_load(row["items_json"]), datetime.fromisoformat(row["fetched_at"])) if row else None


def _is_old(fetched_at: datetime) -> bool:
    return datetime.now(UTC) - fetched_at > REFRESH_AFTER


def refresh(category: str) -> None:
    """Run the category's searches and save the products, unless another visit just did.

    Raises RuntimeError when nothing could be searched. Saved products are never replaced by nothing.
    """
    key = _key(category)
    with _locks[key]:
        saved = _saved(key)
        if (saved and not _is_old(saved[1])) or _retry_at.get(key, 0) > time.monotonic():
            return

        def run(query: str) -> list[dict] | RuntimeError:
            try:
                return search_products(query, 0, trusted_only=True)
            except RuntimeError as exc:
                return exc
        with ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = list(pool.map(run, BROWSE_QUERIES[key]))
        items = _to_items([item for found in outcomes if isinstance(found, list) for item in found], key)
        if not items:
            _retry_at[key] = time.monotonic() + RETRY_AFTER_SECONDS
            errors = [found for found in outcomes if isinstance(found, RuntimeError)]
            if errors:
                if not saved:
                    _retry_at.pop(key)  # nothing to show, so let the user's "Try again" really try
                raise errors[0]
            return
        with database() as conn:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute("INSERT OR REPLACE INTO browse_cache(category,items_json,fetched_at) VALUES (?,?,?)",
                         (key, json_dump(items), datetime.now(UTC).isoformat()))
            append_audit_event(conn, "browse_category_refreshed", None, None, "saved",
                               {"category": key, "item_count": len(items)})
            conn.commit()


def refresh_quietly(category: str) -> None:
    """Background refresh: on failure the saved products simply stay."""
    try:
        refresh(category)
    except RuntimeError:
        pass


def covers() -> list[dict]:
    """What the home page shows for each saved category. Never searches."""
    with database() as conn:
        rows = conn.execute("SELECT category,items_json FROM browse_cache").fetchall()
    output = []
    for row in rows:
        items = json_load(row["items_json"])
        output.append({"category": row["category"], "item_count": len(items),
                       "image_url": next((i["image_url"] for i in items if i["image_url"]), None)})
    return output


def browse(category: str) -> tuple[dict, bool]:
    """Return ({category, items, fetched_at}, needs_refresh). Searches only if nothing is saved yet."""
    key = _key(category)
    saved = _saved(key)
    if saved is None:
        refresh(key)
        saved = _saved(key)
    if saved is None:
        return {"category": key, "items": [], "fetched_at": None}, False
    items, fetched_at = saved
    return {"category": key, "items": items, "fetched_at": fetched_at}, _is_old(fetched_at)


def choose_item(category: str, item_id: str) -> dict:
    """Turn a browsed product into a short-lived candidate for manual review. Nothing is proposed or paid."""
    key = _key(category)
    saved = _saved(key)
    item = next((i for i in saved[0] if i["item_id"] == item_id), None) if saved else None
    if item is None:
        raise LookupError("This product list was refreshed. Open the category again and pick the product.")
    assessment = assess_url(item["url"])  # the trust rules may have changed since it was saved
    if assessment.tier != "trusted":
        raise LookupError("This seller is no longer on the trusted list. Pick another product.")
    created = datetime.now(UTC)
    candidate_id = str(uuid4())
    with database() as conn:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute(
            """INSERT INTO search_candidates(candidate_id,title,url,source_domain,snippet,created_at,expires_at,capture_source)
            VALUES (?,?,?,?,?,?,?,'browse')""",
            (candidate_id, item["title"], item["url"], assessment.host, item["snippet"], created.isoformat(),
             (created + CHOSEN_TTL).isoformat()),
        )
        append_audit_event(conn, "browse_item_chosen", None, None, "chosen",
                           {"candidate_id": candidate_id, "category": key, "source_domain": assessment.host})
        conn.commit()
    ranked = rank_candidates([{"candidate_id": candidate_id, "title": item["title"], "url": item["url"],
                               "snippet": item["snippet"], "score": None}], key, [])[0]
    return {**ranked, "capture_source": "browse", "indicative_price_paise": item["indicative_price_paise"],
            "allowlisted_site": assessment.label, "seller_trust": assessment.tier,
            "seller_trust_reason": assessment.reason}


assert set(BROWSE_QUERIES) == set(CATEGORY_TERMS), "Every ATLAS category needs browse searches"
