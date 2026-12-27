"""Add-to-cart capture from the ATLAS browser extension.

When the user clicks "Add to cart" on a store where capture is on, the
extension stops the store's real cart action and sends what the page showed
(title, URL, price, selected options) here. ATLAS stores it as a short-lived
candidate so the normal proposal -> policy gate -> user review path applies.

Trust model:
- Only requests from the ATLAS extension origin are accepted. Browsers do not
  let ordinary web pages forge the Origin header, so a website cannot inject
  items into the cart. Other software running as the same Windows user could;
  that matches the app's existing local single-user boundary.
- The URL must pass the same seller-trust check as search: look-alike and
  unsafe hosts are refused; trusted and unknown sellers are labeled, and only
  the mandate's seller list decides whether the item can be paid.
- The page price is evidence the user saw, not a verified checkout price. The
  user must still confirm price and options in ATLAS before a proposal exists.
"""
from __future__ import annotations

import os
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from .categories import infer_category
from .database import append_audit_event, database
from .india_price import extract_indicative_inr_paise
from .ranking import rank_candidates
from .seller_trust import assess_url, seller_tier, TRUSTED_HOSTS

# Derived from the public "key" in extension/manifest.json, so the ID is the same
# on every machine that loads the unpacked extension. Override only if you change that key.
DEFAULT_EXTENSION_ID = "kmbbfpjlcdkcaeanicfcbnmigechhfjd"
CAPTURE_TTL = timedelta(minutes=30)


def extension_origin() -> str:
    extension_id = os.getenv("ATLAS_EXTENSION_ID", "").strip() or DEFAULT_EXTENSION_ID
    return f"chrome-extension://{extension_id}"


def is_extension_request(origin: str | None, marker: str | None) -> bool:
    return origin == extension_origin() and marker == "1"


def record_capture(url: str, title: str, page_price_paise: int | None, price_text: str,
                   selected_options: str, price_origin: str, user_id: str | None = None) -> dict:
    assessment = assess_url(url)
    if assessment.tier == "blocked":
        raise ValueError(f"ATLAS refused this page: {assessment.reason}.")
    host = assessment.host
    if page_price_paise is None and price_text:
        page_price_paise = extract_indicative_inr_paise(price_text)
        price_origin = "page-text" if price_origin == "none" else price_origin
    created = datetime.now(UTC)
    candidate_id = str(uuid4())
    snippet = "Captured from the store's product page by the ATLAS extension."
    with database() as conn:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute(
            """INSERT INTO search_candidates(candidate_id,title,url,source_domain,snippet,created_at,expires_at,
            capture_source,page_price_paise,page_price_origin,page_options,user_id)
            VALUES (?,?,?,?,?,?,?,'extension',?,?,?,?)""",
            (candidate_id, title, url, host, snippet, created.isoformat(), (created + CAPTURE_TTL).isoformat(),
             page_price_paise, price_origin, selected_options or None, user_id),
        )
        append_audit_event(conn, "cart_item_captured", None, None, "captured",
                           {"candidate_id": candidate_id, "source_domain": host, "price_origin": price_origin,
                            "page_price_paise": page_price_paise}, created.isoformat())
        conn.commit()
    return {"capture_id": candidate_id, "source_domain": host, "allowlisted_site": assessment.label,
            "seller_trust": assessment.tier, "seller_trust_reason": assessment.reason,
            "page_price_paise": page_price_paise, "expires_at": (created + CAPTURE_TTL).isoformat()}


def latest_capture(category: str, user_id: str) -> dict | None:
    """The user's newest captured item. One that came without a login belongs to the first profile that sees it."""
    now = datetime.now(UTC).isoformat()
    with database() as conn:
        if conn.execute("SELECT 1 FROM search_candidates WHERE capture_source='extension' AND user_id IS NULL").fetchone():
            conn.execute("UPDATE search_candidates SET user_id=? WHERE capture_source='extension' AND user_id IS NULL", (user_id,))
        row = conn.execute(
            """SELECT * FROM search_candidates WHERE capture_source='extension' AND dismissed_at IS NULL
            AND expires_at>? AND user_id=? ORDER BY created_at DESC LIMIT 1""",
            (now, user_id),
        ).fetchone()
    if row is None:
        return None
    ranked = rank_candidates([{"candidate_id": row["candidate_id"], "title": row["title"], "url": row["url"],
                               "snippet": "", "score": None}], category, [])[0]
    return {
        **ranked,
        # Only fills in the form. The user sees it and may change it, and the gate checks it like any other.
        "category": infer_category(row["title"], row["snippet"]),
        "snippet": row["snippet"],
        "indicative_price_paise": None if row["page_price_origin"] == "user" else row["page_price_paise"],
        "allowlisted_site": TRUSTED_HOSTS.get(row["source_domain"]) or row["source_domain"],
        "seller_trust": seller_tier(row["source_domain"]),
        "capture_source": "extension",
        "page_price_paise": row["page_price_paise"],
        "page_price_origin": row["page_price_origin"],
        "page_options": row["page_options"],
        "captured_at": row["created_at"],
        "expires_at": row["expires_at"],
    }


def dismiss_capture(capture_id: str, user_id: str) -> bool:
    with database() as conn:
        updated = conn.execute(
            "UPDATE search_candidates SET dismissed_at=? WHERE candidate_id=? AND capture_source='extension' AND dismissed_at IS NULL AND user_id=?",
            (datetime.now(UTC).isoformat(), capture_id, user_id),
        )
    return updated.rowcount == 1
