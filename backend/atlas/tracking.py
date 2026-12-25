"""A pretend delivery for every payment. Nothing is shipped.

The steps follow from the time of payment alone, so the orders page and the Telegram updates always agree.
The address is a sealed copy (profile_store.seal), so later edits do not change an old order and this
database stays free of readable names and phone numbers.
"""
from __future__ import annotations

import logging
import threading
from datetime import UTC, datetime, timedelta

from . import messages
from .database import database
from .profile_store import seal, unseal

# (key, title, detail, time after payment). Sped up, so that a demo reaches the end while someone watches.
STEPS = [
    ("ordered", "Order placed", "Your payment went through.", timedelta(0)),
    ("packed", "Packed", "Your items are in the box.", timedelta(seconds=30)),
    ("shipped", "Shipped", "Your parcel left the warehouse.", timedelta(seconds=90)),
    ("out_for_delivery", "Out for delivery", "Your parcel is close to your address.", timedelta(minutes=3)),
    ("delivered", "Delivered", "Your parcel arrived.", timedelta(minutes=5)),
]
TOLD_FROM = 2  # payment and bill already tell the first step, and "packed" is not worth a message
CHECK_SECONDS = 5


def _latest(placed_at: datetime, now: datetime) -> int:
    return max(n for n, (*_, after) in enumerate(STEPS) if n == 0 or placed_at + after <= now)


def timeline(placed_at: datetime) -> dict:
    latest = _latest(placed_at, datetime.now(UTC))
    return {"status": STEPS[latest][0], "simulated": True, "expected_at": placed_at + STEPS[-1][3],
            "steps": [{"key": key, "title": title, "detail": detail, "at": placed_at + after, "done": n <= latest}
                      for n, (key, title, detail, after) in enumerate(STEPS)]}


def start(conn, user_id: str, purchase_id: str, bill_no: str, placed_at: datetime, address: dict) -> None:
    """Called in the payment's own transaction."""
    conn.execute("INSERT INTO deliveries(purchase_id,user_id,bill_no,placed_at,sealed_address,told_step) VALUES (?,?,?,?,?,0)",
                 (purchase_id, user_id, bill_no, placed_at.isoformat(), seal(address)))


def addresses(user_id: str) -> dict[str, dict]:
    with database() as conn:
        rows = conn.execute("SELECT purchase_id,sealed_address FROM deliveries WHERE user_id=?", (user_id,)).fetchall()
    return {row["purchase_id"]: unseal(row["sealed_address"]) for row in rows}


def tell_progress() -> None:
    """Send the steps reached since the last check. After a pause only the latest one is sent."""
    now, users = datetime.now(UTC), []
    with database() as conn:
        conn.execute("BEGIN IMMEDIATE")
        for row in conn.execute("SELECT * FROM deliveries WHERE told_step<?", (len(STEPS) - 1,)).fetchall():
            latest = _latest(datetime.fromisoformat(row["placed_at"]), now)
            if latest <= row["told_step"]:
                continue
            conn.execute("UPDATE deliveries SET told_step=? WHERE purchase_id=?", (latest, row["purchase_id"]))
            if latest >= TOLD_FROM:
                messages.record_step(conn, row["user_id"], STEPS[latest][1], STEPS[latest][2], row["bill_no"])
                users.append(row["user_id"])
        conn.commit()
    for user_id in dict.fromkeys(users):
        messages.deliver(user_id)


def keep_telling(stop: threading.Event) -> None:
    while not stop.wait(CHECK_SECONDS):
        try:
            tell_progress()
        except Exception:  # one failed check must not end the updates
            logging.getLogger("uvicorn.error").exception("Order updates could not be sent")
