"""A user's cart of saved products. It holds no authority: paying for it goes through
AtlasService.create_order and review_order, which check every item and the user's approval."""
from datetime import UTC, datetime
from uuid import uuid4

from .browse import choose_item, display_title, saved_item
from .database import database
from .schemas import PurchaseIntent, PurchaseRequest
from .service import NO_PRICE

MAX_ITEMS = 20
MAX_QUANTITY = 5


def add_item(user_id: str, category: str, item_id: str, options: str | None) -> None:
    """Add one saved product, or one more of it. The price always comes from the saved list."""
    key, item = saved_item(category, item_id)
    if item is None:
        raise ValueError("This product list was refreshed. Open the category again and pick the product.")
    if not item["indicative_price_paise"]:
        raise ValueError(NO_PRICE)
    options = " ".join((options or "").split())
    with database() as conn:
        conn.execute("BEGIN IMMEDIATE")
        same = conn.execute("SELECT cart_item_id,quantity FROM cart_items WHERE user_id=? AND category=? AND item_id=? AND options=?",
                            (user_id, key, item_id, options)).fetchone()
        if same:
            if same["quantity"] >= MAX_QUANTITY:
                raise ValueError(f"You can buy at most {MAX_QUANTITY} of one product.")
            conn.execute("UPDATE cart_items SET quantity=quantity+1 WHERE cart_item_id=?", (same["cart_item_id"],))
        else:
            if conn.execute("SELECT COUNT(*) FROM cart_items WHERE user_id=?", (user_id,)).fetchone()[0] >= MAX_ITEMS:
                raise ValueError(f"The cart holds at most {MAX_ITEMS} products.")
            conn.execute(
                """INSERT INTO cart_items(cart_item_id,user_id,category,item_id,name,seller,image_url,options,quantity,added_at)
                VALUES (?,?,?,?,?,?,?,?,1,?)""",
                (str(uuid4()), user_id, key, item_id, item["name"], item["seller"], item["image_url"], options,
                 datetime.now(UTC).isoformat()))
        conn.commit()


def view(user_id: str) -> dict:
    """The cart with today's saved prices. A product that left the saved list, or whose price ATLAS does not hold, is not counted."""
    with database() as conn:
        rows = [dict(r) for r in conn.execute("SELECT * FROM cart_items WHERE user_id=? ORDER BY added_at,rowid", (user_id,))]
    items = []
    for row in rows:
        _, item = saved_item(row["category"], row["item_id"])
        items.append({**{k: row[k] for k in ("cart_item_id", "category", "item_id", "seller", "image_url", "options", "quantity")},
                      "name": display_title(row["name"]),
                      "url": item["url"] if item else None, "price_paise": item["indicative_price_paise"] if item else None,
                      "available": item is not None})
    return {"items": items, "count": sum(i["quantity"] for i in items),
            "total_paise": sum((i["price_paise"] or 0) * i["quantity"] for i in items)}


def set_quantity(user_id: str, cart_item_id: str, quantity: int) -> bool:
    """Zero removes the item. False if this user has no such item."""
    with database() as conn:
        if quantity == 0:
            return conn.execute("DELETE FROM cart_items WHERE cart_item_id=? AND user_id=?", (cart_item_id, user_id)).rowcount == 1
        return conn.execute("UPDATE cart_items SET quantity=? WHERE cart_item_id=? AND user_id=?", (quantity, cart_item_id, user_id)).rowcount == 1


def order_lines(user_id: str, mandate_id: str) -> list[tuple[str, PurchaseRequest, int]]:
    """(cart item, request, quantity) for each item, with a fresh candidate. Nothing is proposed or paid here."""
    items = view(user_id)["items"]
    if not items:
        raise ValueError("Your cart is empty.")
    for item in items:
        if item["price_paise"] is None:
            raise ValueError(f"{item['name'][:80]} {'has no price ATLAS can use' if item['available'] else 'is no longer available'}. Remove it to continue.")
    lines = []
    for item in items:
        candidate = choose_item(item["category"], item["item_id"])
        lines.append((item["cart_item_id"], PurchaseRequest(
            mandate_id=mandate_id, request=item["name"][:1000], candidate_id=candidate["candidate_id"],
            # The price shown in the cart is the most this item may cost.
            intent=PurchaseIntent(category=item["category"], max_price_paise=item["price_paise"]),
            simulation_checkout=True, selected_options=item["options"] or None), item["quantity"]))
    return lines
