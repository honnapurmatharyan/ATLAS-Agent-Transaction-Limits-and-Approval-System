from .schemas import Product


# Synthetic catalog items for the first demo slice.
CATALOG = [
    Product(
        product_id="bag-001",
        name="Everyday Laptop Backpack",
        category="backpack",
        description="Black backpack with padded laptop compartment and water-resistant fabric.",
        seller="Atlas Demo Store",
        price_paise=249_900,
        tags=["black", "laptop compartment", "backpack"],
    ),
    Product(
        product_id="bag-002",
        name="Premium Travel Pack",
        category="backpack",
        description="Large black travel backpack with laptop sleeve.",
        seller="Unverified Outlet",
        price_paise=5_499_00,
        tags=["black", "laptop compartment", "travel"],
    ),
    Product(
        product_id="bag-003",
        name="Canvas Daypack",
        category="backpack",
        description="Compact navy canvas backpack for daily use.",
        seller="Atlas Demo Store",
        price_paise=1_499_00,
        tags=["navy", "canvas", "backpack"],
    ),
    Product(
        product_id="audio-001",
        name="Studio Wireless Headphones",
        category="headphones",
        description="Black wireless headphones with active noise cancellation.",
        seller="Atlas Demo Store",
        price_paise=2_799_00,
        tags=["black", "wireless", "noise cancellation"],
    ),
    Product(
        product_id="shoe-001",
        name="Daily Run Shoes",
        category="shoes",
        description="Lightweight black running shoes with breathable mesh upper.",
        seller="Atlas Demo Store",
        price_paise=1_999_00,
        tags=["black", "running", "breathable mesh"],
    ),
    Product(
        product_id="watch-001",
        name="Active Smart Watch",
        category="watch",
        description="Silver smartwatch with heart rate tracking and sleep tracking.",
        seller="Atlas Demo Store",
        price_paise=2_499_00,
        tags=["silver", "smartwatch", "heart rate", "sleep tracking"],
    ),
]


def search_catalog(request: str, category: str | None = None) -> Product | None:
    """Pick a synthetic demo item for a proposal made without a live search result.

    With a category, only a demo item of that category is returned, so a request for a
    laptop is never offered a backpack; None means the demo catalog has nothing that fits
    and the caller must ask the user to pick a live search result instead.
    """
    normalized = request.lower()
    if category is not None:
        matching = [item for item in CATALOG if item.category == category]
        if not matching:
            return None
        chosen = search_catalog(request)
        return chosen if chosen in matching else matching[0]
    if "headphone" in normalized:
        return CATALOG[3]
    if "shoe" in normalized or "sneaker" in normalized:
        return CATALOG[4]
    if "watch" in normalized:
        return CATALOG[5]
    if "premium" in normalized:
        return CATALOG[1]
    if "navy" in normalized or "canvas" in normalized:
        return CATALOG[2]
    return CATALOG[0]
