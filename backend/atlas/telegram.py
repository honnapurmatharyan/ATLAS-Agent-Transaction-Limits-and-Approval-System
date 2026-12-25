"""Sends ATLAS messages through the user's own Telegram bot.

The bot's token is in backend/.env only (scripts/connect_telegram.py puts it there). It is read again for
every request, so saving a token needs no restart. It never goes to the frontend, the log or an error text.

A profile is linked by sending the bot a one-time code shown to the logged-in user. ATLAS asks Telegram
for new messages only while such a code is open, and ignores everything that is not one.
"""
from __future__ import annotations

import json
import re
import threading
from pathlib import Path
from urllib.request import Request, urlopen

from dotenv import dotenv_values

from .profile_store import telegram_chat, use_telegram_code

ENV_PATH = Path(__file__).resolve().parents[1] / ".env"
TOKEN_NAME = "TELEGRAM_BOT_TOKEN"
TOKEN_SHAPE = re.compile(r"[0-9]{6,}:[A-Za-z0-9_-]{30,}")


class TelegramError(RuntimeError):
    """Telegram could not be used. The text is safe to show and never contains the token."""


def bot_token() -> str | None:
    token = (dotenv_values(ENV_PATH).get(TOKEN_NAME) or "").strip()
    return token if TOKEN_SHAPE.fullmatch(token) else None


def call(token: str, method: str, **data) -> object:
    request = Request(f"https://api.telegram.org/bot{token}/{method}", data=json.dumps(data).encode(),
                      headers={"Content-Type": "application/json"})
    try:
        with urlopen(request, timeout=12) as response:
            answer = json.loads(response.read(1_000_000))
    except (OSError, ValueError):  # the original error can contain the address, and the address the token
        raise TelegramError("Telegram did not accept the request or could not be reached.") from None
    if not isinstance(answer, dict) or not answer.get("ok"):
        raise TelegramError("Telegram did not accept the request.")
    return answer.get("result")


_names: dict[str, str] = {}


def bot_name() -> str | None:
    """The bot's username, or None when no working token is saved."""
    token = bot_token()
    if token is None:
        return None
    if token not in _names:
        try:
            _names[token] = call(token, "getMe")["username"]
        except (TelegramError, KeyError, TypeError):
            return None
    return _names[token]


def send(user_id: str, text: str) -> bool:
    """Send a text to the user's linked chat. False when it did not go out."""
    token, chat = bot_token(), telegram_chat(user_id)
    if token is None or chat is None:
        return False
    try:
        call(token, "sendMessage", chat_id=chat, text=text)
    except TelegramError:
        return False
    return True


_reading = threading.Lock()
_next_update = 0


def read_link_codes() -> None:
    """Look for link codes sent to the bot, and link the chats they came from."""
    global _next_update
    token = bot_token()
    if token is None or not _reading.acquire(blocking=False):
        return
    try:
        updates = call(token, "getUpdates", offset=_next_update, timeout=0, allowed_updates=["message"])
        for update in updates if isinstance(updates, list) else []:
            _next_update = max(_next_update, int(update.get("update_id", 0)) + 1)
            message = update.get("message") or {}
            chat = message.get("chat") or {}
            if chat.get("type") != "private" or not isinstance(chat.get("id"), int):
                continue  # in a group, others would see the login codes
            text = re.sub(r"^/start\b", "", str(message.get("text") or "")[:100]).strip()
            if use_telegram_code(text, chat["id"]):
                call(token, "sendMessage", chat_id=chat["id"],
                     text="ATLAS demo: this chat now gets your login codes and payment messages.")
    except TelegramError:
        pass  # the page asks again in a few seconds
    finally:
        _reading.release()
