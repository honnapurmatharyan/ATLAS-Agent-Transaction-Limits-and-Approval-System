"""Short texts to a user: login codes, and what happened to a spending limit.

They go to the user's Telegram once it is linked (telegram.py). Until then, or when sending fails, they are
shown on the ATLAS screen, so nobody is locked out. Another provider would replace the one call in send_text.

Every text says it is from ATLAS and that the money is not real. None names a bank, because the demo
accounts carry real bank names and a text must never look like one from that bank.
"""
from datetime import UTC, datetime
from uuid import uuid4

from . import telegram
from .database import database
from .profile_store import telegram_chat


def send_text(user_id: str | None, text: str) -> str:
    """Send a text and return where it went: "telegram", or "screen" when the caller must show it."""
    return "telegram" if user_id and telegram.send(user_id, text) else "screen"


def rupees(paise: int) -> str:
    return f"₹{paise // 100:,}" + (f".{paise % 100:02d}" if paise % 100 else "")


def record(conn, user_id: str, text: str) -> None:
    """Keep a message, in the same transaction as the event it reports."""
    channel = "queued" if telegram_chat(user_id) else "screen"
    conn.execute("INSERT INTO messages(message_id,user_id,body,channel,created_at) VALUES (?,?,?,?,?)",
                 (str(uuid4()), user_id, f"ATLAS demo: {text} Not real money.", channel, datetime.now(UTC).isoformat()))


def deliver(user_id: str) -> None:
    """Send this user's waiting messages. Runs after the event is saved, so a slow provider delays nothing."""
    with database() as conn:  # taken off the queue first, so two runs never send one twice
        waiting = conn.execute("UPDATE messages SET channel='screen' WHERE user_id=? AND channel='queued' RETURNING message_id,body,created_at",
                               (user_id,)).fetchall()
    for row in sorted(waiting, key=lambda r: r["created_at"]):
        if send_text(user_id, row["body"]) == "telegram":
            with database() as conn:
                conn.execute("UPDATE messages SET channel='telegram' WHERE message_id=?", (row["message_id"],))


def recent(user_id: str) -> list[dict]:
    with database() as conn:
        rows = conn.execute("SELECT message_id,body,channel,created_at FROM messages WHERE user_id=? ORDER BY created_at DESC,rowid DESC LIMIT 30",
                            (user_id,)).fetchall()
    return [dict(row) for row in rows]
