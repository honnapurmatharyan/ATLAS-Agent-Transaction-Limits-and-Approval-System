"""What ATLAS tells a user about their spending limit and payments, and the bill for each payment.

They go to the owner's Telegram once it is connected (telegram.py) and are always listed in ATLAS.

Every text says it is from ATLAS and that the money is not real. None names a bank, because the demo
accounts carry real bank names and a text must never look like one from that bank. A bill names the seller,
so it says at both ends that it is a demo.
"""
import base64
import re
from datetime import UTC, datetime, timedelta, timezone
from uuid import uuid4

from . import telegram
from .database import database
from .profile_store import owner_chat, seal, unseal


INDIA = timezone(timedelta(hours=5, minutes=30))
BILL_TITLE = "ATLAS DEMO BILL"
STORE_ENDING = re.compile(r"\s*[:|]\s*(flipkart|amazon|buy)\b.*$", re.I | re.S)  # "Mouse : Flipkart.com" in a listing's title


def rupees(paise: int) -> str:
    return f"₹{paise // 100:,}" + (f".{paise % 100:02d}" if paise % 100 else "")


def record(conn, user_id: str, text: str) -> None:
    """Keep a message, in the same transaction as the event it reports."""
    _keep(conn, user_id, f"ATLAS demo: {text} Not real money.")


def record_payment(conn, user_id: str, *, mandate: int, spent_before: int, paid: int, account: str) -> None:
    lines = ["ATLAS demo: payment done", f"Mandate: {rupees(mandate)}"]
    if spent_before:
        lines.append(f"Spent before: {rupees(spent_before)}")
    lines += [f"Paid now: {rupees(paid)}", f"Left: {rupees(mandate - spent_before - paid)}", f"From {account}", "Not real money."]
    _keep(conn, user_id, "\n".join(lines))


def bill_no(purchase_id: str, paid_at: datetime) -> str:
    """The same for a payment every time, so the bill in Telegram and the orders page agree."""
    return f"ATL-{paid_at.astimezone(INDIA):%Y%m%d}-{purchase_id.replace('-', '')[:6].upper()}"


def record_bill(conn, user_id: str, *, number: str, paid_at: datetime, items: list[tuple[str, str, str | None, int, int]], account: str,
                address: dict) -> None:
    """items: (name, seller, options, quantity, price of one piece). At most 20, so a bill fits in one Telegram message."""
    when = paid_at.astimezone(INDIA)
    lines = [BILL_TITLE, f"Bill no. {number}", f"Date: {when.day} {when:%b %Y}, {when.hour % 12 or 12}:{when:%M} {'am' if when.hour < 12 else 'pm'}", ""]
    for place, (name, seller, options, quantity, price) in enumerate(items, 1):
        lines += [f"{place}. {_short(STORE_ENDING.sub('', name) or name, 48)}", f"Seller: {_short(seller, 40)}"]
        if options:
            lines.append(f"Option: {_short(options, 28)}")
        lines += [f"{quantity} × {rupees(price)} = {rupees(quantity * price)}", ""]
    lines += [f"Total: {rupees(sum(quantity * price for *_, quantity, price in items))}", f"Paid from {account}", "", *_deliver_to(address), "",
              "Demo only. This is not an invoice from the seller, no order was placed and no real money was paid."]
    _keep(conn, user_id, "\n".join(lines), private=True)


def _deliver_to(address: dict) -> list[str]:
    street = ", ".join(address[part] for part in ("line1", "line2", "landmark") if address[part])
    return ["Deliver to:", address["full_name"], street, f"{address['city']}, {address['state']} {address['pincode']}"]


def record_step(conn, user_id: str, title: str, detail: str, number: str) -> None:
    _keep(conn, user_id, f"ATLAS demo: {title.lower()}\n{detail}\nBill no. {number}\nSimulated delivery, nothing is being shipped.")


def _short(text: str, most: int) -> str:
    text = " ".join(text.split())
    return text if len(text) <= most else text[:most - 1].rstrip() + "…"


SEALED = "sealed:"  # before a body with a name or address in it, which this database must not hold readably


def _keep(conn, user_id: str, body: str, private: bool = False) -> None:
    if private:
        body = SEALED + base64.b64encode(seal({"body": body})).decode()
    channel = "queued" if owner_chat() else "screen"
    conn.execute("INSERT INTO messages(message_id,user_id,body,channel,created_at) VALUES (?,?,?,?,?)",
                 (str(uuid4()), user_id, body, channel, datetime.now(UTC).isoformat()))


def _open(body: str) -> str:
    return unseal(base64.b64decode(body[len(SEALED):]))["body"] if body.startswith(SEALED) else body


def deliver(user_id: str) -> None:
    """Send this user's waiting messages. Runs after the event is saved, so a slow provider delays nothing."""
    with database() as conn:  # taken off the queue first, so two runs never send one twice
        waiting = conn.execute("UPDATE messages SET channel='screen' WHERE user_id=? AND channel='queued' RETURNING message_id,body,created_at,rowid AS place",
                               (user_id,)).fetchall()
    for row in sorted(waiting, key=lambda r: r["place"]):
        if telegram.send(_open(row["body"])):
            with database() as conn:
                conn.execute("UPDATE messages SET channel='telegram' WHERE message_id=?", (row["message_id"],))


def recent(user_id: str) -> list[dict]:
    with database() as conn:
        rows = conn.execute("SELECT message_id,body,channel,created_at FROM messages WHERE user_id=? ORDER BY created_at DESC,rowid DESC LIMIT 30",
                            (user_id,)).fetchall()
    return [{**dict(row), "body": _open(row["body"])} for row in rows]
