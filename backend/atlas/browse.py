"""Category browsing for shoppers who are just looking.

Each category has a fixed set of searches, each limited to one trusted store. The results are kept
in SQLite and shared by every visit, so opening a category is instant and costs no search:

- First visit ever: the searches run once (a few seconds) and the products are saved.
- Later visits: saved products are returned at once. When they are older than REFRESH_AFTER,
  they are still returned at once and a refresh runs in the background.

Saved products are display data, not search candidates: they have no candidate id and cannot
be proposed or paid. choose_item() turns one into a short-lived candidate, marked
capture_source='browse', that carries the saved price. That price may be days old, so it is used
only for the fake-money simulation and is shown to the user as not checked today.
"""
from __future__ import annotations

import hashlib
import re
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from urllib.parse import urlsplit
from uuid import uuid4

from .categories import CATEGORY_TERMS, OTHER, canonical_category, infer_category, tokens
from .database import append_audit_event, database, json_dump, json_load
from .india_price import own_price_paise
from .intent_reader import FILLER, read_brand, read_sentence, strip_budget
from .ranking import category_matches, feature_match, rank_candidates
from .seller_trust import assess_url
from .web_search import search_products

REFRESH_AFTER = timedelta(days=14)
RETRY_AFTER_SECONDS = 600  # after a refresh that failed or found nothing, wait before searching again
CHOSEN_TTL = timedelta(minutes=30)  # time to open the store page and confirm, as for extension captures
MAX_ITEMS = 200

# Naming real brands and models returns single-product pages; the bare word "laptop" returns lists and articles.
# Every search costs one Tavily request per refresh: three on Flipkart, plus each phrase on each other store.
_FLIPKART = "flipkart.com"
_ELECTRONICS = ("reliancedigital.in", "tatacliq.com", "jiomart.com", "amazon.in")
_FASHION = ("tatacliq.com", "myntra.com", "ajio.com", "amazon.in")
_PLAN: dict[str, tuple[tuple[str, ...], tuple[str, ...], tuple[str, ...]]] = {
    # category: (Flipkart searches, phrases for the other stores, other stores)
    "phone": (("Samsung Galaxy M35 M16 5G (128 GB Storage, 6 GB RAM)", "REDMI Note 14 realme Narzo 5G (128 GB Storage, 6 GB RAM)",
               "Moto G85 Moto G64 5G (128 GB Storage, 8 GB RAM)"),
              ("Samsung Galaxy 5G mobile phone 128 GB", "vivo OPPO Redmi 5G smartphone 8 GB RAM"), _ELECTRONICS),
    "laptop": (("HP 15 Lenovo IdeaPad Slim 3 Dell Inspiron laptop", "Acer Aspire Lite ASUS Vivobook Chromebook laptop",
                "MSI HP Victus Lenovo LOQ gaming laptop"),
               ("HP Lenovo Dell laptop 16 GB RAM 512 GB SSD", "ASUS Acer laptop Windows 11"), _ELECTRONICS),
    "headphones": (("boAt Rockerz Sony WH wireless headphones", "OnePlus Buds Noise Buds realme Buds wireless earbuds",
                    "JBL Tune Boult wireless headphones earbuds"),
                   ("Sony JBL wireless over ear headphones", "boAt Noise true wireless earbuds"), _ELECTRONICS),
    "watch": (("Noise ColorFit boAt Fire-Boltt smartwatch", "Titan Casio Fastrack analog watch", "Sonata Timex analog watch for women"),
              ("Titan Fastrack Casio analog watch", "Noise Fire-Boltt smartwatch"),
              ("tatacliq.com", "myntra.com", "reliancedigital.in", "gonoise.com")),
    "shoes": (("Nike Adidas Puma running shoes", "Campus Asian Bata casual sneakers shoes", "Skechers Reebok walking shoes for women"),
              ("Puma Adidas running shoes", "Skechers Campus sneakers shoes"), _FASHION),
    "backpack": (("Wildcraft Skybags American Tourister backpack", "Safari HP Dell laptop backpack 30 L", "Lavie Puma casual backpack for women"),
                 ("Wildcraft Skybags American Tourister backpack", "Puma Safari laptop backpack"), _FASHION),
    "tablet": (("Samsung Galaxy Tab A Redmi Pad tablet", "Lenovo Tab OnePlus Pad Apple iPad tablet", "realme Pad Xiaomi Pad HONOR Pad tablet"),
               ("Samsung Galaxy Tab Lenovo Tab tablet", "Apple iPad OnePlus Pad tablet"), _ELECTRONICS),
    "speaker": (("JBL Go boAt Stone Bluetooth speaker", "Sony Mivi Zebronics portable Bluetooth speaker", "Marshall Portronics Bluetooth party speaker"),
                ("JBL Sony portable Bluetooth speaker", "boAt Zebronics Bluetooth speaker"), _ELECTRONICS),
    "power bank": (("Mi Ambrane power bank 20000mAh", "boAt URBN Samsung power bank 10000mAh", "Portronics Anker magnetic power bank"),
                   ("Ambrane URBN power bank 20000 mAh", "Xiaomi Samsung power bank 10000 mAh"), _ELECTRONICS),
    "mouse": (("Logitech M331 M185 M221 wireless optical mouse", "HP Dell Lenovo wireless optical mouse", "Razer Redragon Logitech G gaming mouse"),
              ("Logitech wireless mouse", "HP Dell Lenovo wired gaming mouse"), _ELECTRONICS),
    "keyboard": (("Logitech K380 K230 wireless keyboard", "Redragon Zebronics Cosmic Byte mechanical gaming keyboard", "HP Dell Portronics wireless keyboard"),
                 ("Logitech wireless keyboard", "HP Zebronics gaming keyboard"), _ELECTRONICS),
    "monitor": (("LG Samsung 24 inch Full HD IPS monitor", "Acer BenQ MSI 27 inch gaming monitor", "Dell Lenovo ASUS 24 inch monitor"),
                ("LG Samsung 24 inch monitor", "Acer Dell BenQ 27 inch gaming monitor"), _ELECTRONICS),
}
BROWSE_SEARCHES: dict[str, tuple[tuple[str, str], ...]] = {
    name: tuple((_FLIPKART, query) for query in flipkart) + tuple((store, phrase) for store in stores for phrase in phrases)
    for name, (flipkart, phrases, stores) in _PLAN.items()
}

# Pages that sell one product, by the URL shapes the trusted stores use.
_PRODUCT_PATH = re.compile(
    r"/p/|/dp/|/gp/product/|/products?/|/p-mp\d|/t/[^/]+/|/\d{6,}/buy|/\d{6,}\.html|/[A-Z]{2}\d{4}\.html", re.IGNORECASE)
_NOT_PRODUCT_PATH = re.compile(
    r"/(?:blogs?|unboxed|news|search|reviews?|product-reviews|collections?/[^/]+/?$)(?:/|\?|$)", re.IGNORECASE)
# Shop wording around the product name: "... - Buy X Online at Best Price", "X Price in India", "X | Croma".
_TITLE_TAIL = re.compile(
    r"\s*(?:[-|:]\s*buy\b|\s-\s+[\w &]+ for (?:men|women|unisex|boys|girls)\w*\s+\d{5,}|\s@\s|\bat (?:reliance digital|amazon\.in|tatacliq)|\s\u2013\s|\bprice in india\b|\bonline (?:at|from)\b|\bat best price|\bat lowest price|\s\|\s|\s:\s|"
    r"\s-\s(?:flipkart|amazon|croma|myntra|reliance digital)).*$", re.IGNORECASE | re.DOTALL)
# Things sold for a product of this category rather than the product itself.
_ACCESSORY = re.compile(r"\b(?:internal ssd|(?:case|cover|sleeve|skin|stand|strap|charger|adapter|battery) for|usb-c cable|screen (?:guard|protector)|(?:tempered|nano) glass|cooling pad)\b", re.IGNORECASE)
_TITLE_HEAD = re.compile(r"^\s*(?:amazon\.in\s*:\s*)?(?:buy\s+)?", re.IGNORECASE)

# Product photos are loaded by the user's browser, only from these store image servers. Each store's
# logos, banners and icons live at other addresses, so the first match is the product's main photo.
_IMAGE_URL = re.compile(
    r"https://(?:rukmini[m\d]*\.flixcart\.com/image/|m\.media-amazon\.com/images/I/|img\.tatacliq\.com/images/i\d+/+437Wx649H/"
    r"|cdn\.jiostore\.online/v2/jmd-asp/jdprod/wrkr/products/pictures/item/|cdn1\.jiomartjcp\.com/v2/catalog-cloud/ccprod/original/"
    r"|assets(?:-jiocdn)?\.ajio\.com/medias/|images\.meesho\.com/images/products/|www\.gonoise\.com/cdn/shop/files/(?!logo))"
    r"[\w./,%?=&+:\-]+", re.IGNORECASE)

_locks = {name: threading.Lock() for name in BROWSE_SEARCHES}
_retry_at: dict[str, float] = {}


class UnknownCategoryError(KeyError):
    pass


def _key(category: str) -> str:
    key = canonical_category(category)
    if key not in BROWSE_SEARCHES:
        raise UnknownCategoryError(category)
    return key


def display_title(title: str) -> str:
    """The product's name without shop wording. For showing only: every check uses the full title."""
    title = re.sub(r"(?<=[a-z)])at (?=(?:Reliance Digital|Tata CLiQ|Croma)\b)", " at ", title)  # "Blackat Reliance Digital"
    title = re.sub(r"\s*[\u200e\u00bf\ufffd]+\s*", " ", title)
    name = _TITLE_TAIL.sub("", _TITLE_HEAD.sub("", " ".join(title.split())))
    before = None
    while name != before:  # "... Laptop Rs.81900", "... (Black) for Electronics Online", "... (Black) Price"
        before = name
        name = re.sub(r"(?:\s+Rs\.?\s?[\d,]*|\s+for Electronics|\s+Online|\s+Price)$", "", name.strip(" -|:,."))
    name = re.sub(r"^(\w{3,}) \1\b", r"\1", name, flags=re.IGNORECASE)  # "Fastrack Fastrack Tick Tok"
    return name[:160]


def _is_product_page(url: str) -> bool:
    parts = urlsplit(url)
    return bool(_PRODUCT_PATH.search(parts.path)) and not _NOT_PRODUCT_PATH.search(parts.path)


def _product_image(images: object, page_text: str = "") -> str | None:
    listed = [i for i in images if isinstance(i, str)] if isinstance(images, list) else []
    for image in listed + [m.group() for m in _IMAGE_URL.finditer(page_text)]:
        if "media-amazon" in image and "._SS40_." not in image:
            continue  # only the product's own gallery uses this size; warranty adverts and badges use others
        if len(image) <= 600 and _IMAGE_URL.fullmatch(image) and not image.casefold().endswith((".svg", ".gif")):
            # Ask Amazon and AJIO for a card-sized photo instead of the thumbnail.
            image = re.sub(r"\._[A-Z0-9_,]+_\.(?=\w+$)", "._SL400_.", image) if "media-amazon" in image else image
            return image.replace("-78Wx98H-", "-473Wx593H-") if "ajio.com" in image else image
    return None


def _named(item: dict) -> dict:
    """Some pages come back with their address as the title: use the page's own heading instead."""
    if not item["title"].casefold().startswith(("http:", "https:", "www.")):
        return item
    heading = re.search(r"^#\s+([^\n]{8,300})$", item.get("page_text") or "", re.MULTILINE)
    return {**item, "title": heading.group(1).strip() if heading else ""}


def _to_items(results: list[dict], category: str) -> list[dict]:
    """Keep single-product pages of this category from trusted stores, each once."""
    items, seen = [], set()
    results = [item for item in map(_named, results) if item["title"]]
    # Amazon pages can start with a placeholder picture: one shown for several products is nobody's photo.
    pictures = Counter(picture for _, picture in {
        (item["url"], _product_image(item.get("images"), item.get("page_text") or "")) for item in results
        if _is_product_page(item["url"])})
    for item in rank_candidates(results, category, []):
        # The same product page in English instead of Hindi, Gujarati and so on.
        item = {**item, "url": re.sub(r"^(https://www\.flipkart\.com/)[a-z]{2}/", r"\1", item["url"])}
        name = display_title(item["title"])
        assessment = assess_url(item["url"])
        if (assessment.tier != "trusted" or not _is_product_page(item["url"])
                or not name or _ACCESSORY.search(name) or not category_matches(item["title"], category)
                # The payment policy infers the category again, so never show what it would refuse.
                or infer_category(item["title"], item["snippet"]) != category):
            continue
        page_text = item.get("page_text") or item["snippet"]
        price = own_price_paise(item["url"], page_text) or own_price_paise(item["url"], item["snippet"])
        if price is None and re.search(r"\bNotify Me\b", page_text):
            continue  # sold out
        image = _product_image(item.get("images"), page_text)
        if image and "media-amazon" in image and pictures[image] > 1:
            image = None
        if price is None and image is None:
            continue  # nothing to show on a card
        # Colour variants often share one photo and price: one card is enough.
        same = {name.casefold(), (image, price) if image else name.casefold()}
        if same & seen:
            continue
        seen |= same
        items.append({
            "item_id": hashlib.sha256(item["url"].encode()).hexdigest()[:24],
            "name": name, "title": item["title"], "url": item["url"], "snippet": item["snippet"],
            "seller": assessment.label, "image_url": image,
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

        def run(search: tuple[str, str]) -> list[dict] | RuntimeError:
            try:
                return search_products(search[1], 0, store=search[0])
            except RuntimeError as exc:
                return exc
        with ThreadPoolExecutor(max_workers=6) as pool:
            outcomes = list(pool.map(run, BROWSE_SEARCHES[key]))
        items = _to_items([item for found in outcomes if isinstance(found, list) for item in found], key)
        if not items:
            _retry_at[key] = time.monotonic() + RETRY_AFTER_SECONDS
            errors = [found for found in outcomes if isinstance(found, RuntimeError)]
            if errors:
                if not saved:
                    _retry_at.pop(key)  # nothing to show, so let the user's "Try again" really try
                raise errors[0]
            return
        if saved and len(items) < len(saved[0]) / 2:
            _retry_at[key] = time.monotonic() + RETRY_AFTER_SECONDS
            return  # most searches failed: the older, fuller list is better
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


def browse(category: str, saved_only: bool = False) -> tuple[dict, bool]:
    """Return ({category, items, fetched_at}, needs_refresh). Searches only if nothing is saved yet,
    and never with saved_only (used while scrolling on into other categories)."""
    key = _key(category)
    saved = _saved(key)
    if saved is None and not saved_only:
        refresh(key)
        saved = _saved(key)
    if saved is None:
        return {"category": key, "items": [], "fetched_at": None}, False
    items, fetched_at = saved
    return {"category": key, "items": [{**i, "name": display_title(i["name"])} for i in items], "fetched_at": fetched_at}, _is_old(fetched_at) and not saved_only


# Words that adjust the last request ("cheaper", "in red", "under 1000") instead of naming a new product.
_REFINING = set(tokens("a an and any about below black but can cheap cheaper cheapest color colour do find for get give have i in "
                       "instead less like lower max me more need of one ones only or please price rs rupees inr same show some "
                       "something than from by at that the them these those to under up upto want what with within you"))
_COLORS = set(tokens("black white blue red green grey gray pink purple yellow orange brown beige gold silver navy maroon"))
FOUND_LIMIT = 24


def _unread(request: str, words: dict) -> set[str]:
    """What the request asks for beyond its brand, features and ordinary words."""
    text = strip_budget(request)
    _, brand_at = read_brand(text)
    plain = [w for i, w in enumerate(re.findall(r"[a-z0-9]+", text.casefold())) if i not in brand_at]
    known = set(tokens(" ".join([words["brand"] or "", *words["required_features"], *FILLER]))) | _REFINING | _COLORS
    return {t for t in tokens(" ".join(plain)) if t not in known and not t.isdigit()}


def _refines(request: str, words: dict) -> bool:
    known = set(tokens(" ".join([words["brand"] or "", *words["required_features"]]))) | _REFINING | _COLORS
    return all(token in known or token.isdigit() for token in tokens(strip_budget(request)))


def find_saved(request: str, previous: dict | None = None) -> dict:
    """Answer a typed request from saved products. Uses no search and no AI, and authorizes nothing.

    A request that only adjusts the previous one ("cheaper", "in red") keeps its product type,
    brand, features and budget. Products must show every stated feature (a colour in the name), and a stated budget
    leaves out products whose price is unknown.
    """
    words = read_sentence(request)
    category, features = words["category"], list(words["required_features"])
    budget, text = words["max_price_rupees"], words["search_text"]
    if previous and category == OTHER and _refines(request, words):
        category = canonical_category(previous["category"])
        new = set(tokens(" ".join(features)))
        dropped = set(tokens(previous.get("brand") or "")) if words["brand"] else set()
        if new & _COLORS:
            dropped |= _COLORS - new
        kept = [f for f in previous["required_features"] if not set(tokens(f)) & dropped]
        features = list(dict.fromkeys(kept + features))[:6]
        budget = budget or previous.get("max_price_rupees")
        words["brand"] = words["brand"] or previous.get("brand")
        subject = category if category != OTHER else previous.get("search_text") or ""
        text = " ".join(dict.fromkeys([*features, subject])).strip() or text
    found = []
    # "samsung charger" names something ATLAS has no category for: only products that say so in their name fit it.
    unread = _unread(request, words) if category == OTHER else set()
    if category != OTHER or words["brand"]:
        for name in ([category] if category != OTHER else list(BROWSE_SEARCHES)):
            saved = _saved(name)
            for item in saved[0] if saved else []:
                price = item["indicative_price_paise"]
                if budget and (price is None or price > budget * 100):
                    continue
                name_text = display_title(item["name"])
                if unread and not unread <= set(tokens(name_text)):
                    continue
                # A colour must be in the name: page text also lists the colours of other options.
                if all(feature_match(f, name_text, "" if set(tokens(f)) & _COLORS else item["snippet"]) for f in features):
                    found.append({**item, "category": name})
    if set(tokens(request)) & {"cheap", "cheaper", "cheapest", "lowest"}:
        found.sort(key=lambda i: (i["indicative_price_paise"] is None, i["indicative_price_paise"] or 0))
    else:
        wanted, turn = set(tokens(text)), Counter()
        for item in found:  # closest names first, then stores take turns
            item["_order"] = (-len(wanted & set(tokens(item["name"]))), item["indicative_price_paise"] is None, turn[item["seller"]])
            turn[item["seller"]] += 1
        found.sort(key=lambda i: i.pop("_order"))
    return {"category": category, "brand": words["brand"], "required_features": features, "max_price_rupees": budget,
            "search_text": text[:500], "total": len(found), "items": [{**i, "name": display_title(i["name"])} for i in found[:FOUND_LIMIT]]}


def saved_item(category: str, item_id: str) -> tuple[str, dict | None]:
    """(category key, the saved product or None if the list no longer has it)."""
    key = _key(category)
    saved = _saved(key)
    return key, next((i for i in saved[0] if i["item_id"] == item_id), None) if saved else None


def saved_by_url(categories: set[str]) -> dict[str, dict]:
    """The saved products of these categories by their address, with the category added."""
    found = {}
    for category in categories & set(BROWSE_SEARCHES):
        saved = _saved(category)
        found.update({item["url"]: {**item, "category": category} for item in (saved[0] if saved else [])})
    return found


def choose_item(category: str, item_id: str) -> dict:
    """Turn a browsed product into a short-lived candidate for manual review. Nothing is proposed or paid."""
    key, item = saved_item(category, item_id)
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
            """INSERT INTO search_candidates(candidate_id,title,url,source_domain,snippet,created_at,expires_at,capture_source,page_price_paise)
            VALUES (?,?,?,?,?,?,?,'browse',?)""",
            (candidate_id, item["title"], item["url"], assessment.host, item["snippet"], created.isoformat(),
             (created + CHOSEN_TTL).isoformat(), item["indicative_price_paise"]),
        )
        append_audit_event(conn, "browse_item_chosen", None, None, "chosen",
                           {"candidate_id": candidate_id, "category": key, "source_domain": assessment.host})
        conn.commit()
    ranked = rank_candidates([{"candidate_id": candidate_id, "title": item["title"], "url": item["url"],
                               "snippet": item["snippet"], "score": None}], key, [])[0]
    return {**ranked, "capture_source": "browse", "indicative_price_paise": item["indicative_price_paise"],
            "allowlisted_site": assessment.label, "seller_trust": assessment.tier,
            "seller_trust_reason": assessment.reason}


assert set(BROWSE_SEARCHES) == set(CATEGORY_TERMS), "Every ATLAS category needs browse searches"
