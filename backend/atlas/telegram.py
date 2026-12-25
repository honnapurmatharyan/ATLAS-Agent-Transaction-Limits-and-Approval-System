"""Talks to ATLAS's owner through their own Telegram bot.

The bot's token is in backend/.env only (scripts/connect_telegram.py puts it there). It is read again for
every request, so saving a token needs no restart. It never goes to the frontend, the log or an error text.

A bot cannot write first. The owner presses Start in the bot once, and then confirms in ATLAS, while signed in,
that this Telegram account is theirs. Anyone can write to a bot, so ATLAS never picks a chat by itself, and
once one is connected it stops reading messages.
"""
from __future__ import annotations

import hashlib
import json
import re
from html import escape
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from dotenv import dotenv_values

from .profile_store import CODE_LIFETIME, owner_chat, set_owner_chat

ENV_PATH = Path(__file__).resolve().parents[1] / ".env"
TOKEN_NAME = "TELEGRAM_BOT_TOKEN"
TOKEN_SHAPE = re.compile(r"[0-9]{6,}:[A-Za-z0-9_-]{30,}")


class TelegramError(RuntimeError):
    """Telegram could not be used. The text is safe to show and never contains the token."""

    def __init__(self, text: str, unsent: bool = False) -> None:
        super().__init__(text)
        self.unsent = unsent  # it never reached Telegram, so trying again cannot send it twice


def bot_token() -> str | None:
    token = (dotenv_values(ENV_PATH).get(TOKEN_NAME) or "").strip()
    return token if TOKEN_SHAPE.fullmatch(token) else None


def call(token: str, method: str, **data) -> object:
    request = Request(f"https://api.telegram.org/bot{token}/{method}", data=json.dumps(data).encode(),
                      headers={"Content-Type": "application/json"})
    # "from None" everywhere: the original error can contain the address, and the address the token
    try:
        with urlopen(request, timeout=12) as response:
            answer = json.loads(response.read(1_000_000))
    except HTTPError:
        raise TelegramError("Telegram did not accept the request.") from None
    except URLError:
        raise TelegramError("Telegram could not be reached.", unsent=True) from None
    except (OSError, ValueError):
        raise TelegramError("Telegram did not answer.") from None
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


def write(chat: int, text: str, tries: int = 2) -> None:
    """Send a text with its first line in bold. Raises TelegramError when it did not go out."""
    token = bot_token()
    if token is None:
        raise TelegramError("No Telegram bot is connected to ATLAS.")
    first, *rest = escape(text, quote=False).split("\n", 1)
    body = "\n".join([f"<b>{first}</b>", *rest]) if rest else first
    for left in reversed(range(tries)):
        try:
            call(token, "sendMessage", chat_id=chat, text=body, parse_mode="HTML")
            return
        except TelegramError as exc:
            if not (exc.unsent and left):
                raise


def write_code(chat: int, code: str, phone: str) -> None:
    write(chat, f"ATLAS: {code} is the login code for the number ending {phone[-4:]}. It works once, for "
                f"{int(CODE_LIFETIME.total_seconds() // 60)} minutes. If you are not logging in, do not give it to anyone.")


def send(text: str) -> bool:
    """Send a text to the owner. False when no chat is connected or it did not go out."""
    chat = owner_chat()
    if chat is None:
        return False
    try:
        write(chat, text, tries=3)
    except TelegramError:
        return False
    return True


def _person_id(token: str, chat: int) -> str:
    """Stands for a chat in the browser, which never sees the chat's real number."""
    return hashlib.sha256(f"{token}:{chat}".encode()).hexdigest()[:24]


def _writers() -> dict[str, dict]:
    """Who wrote to the bot privately in the last day, newest first."""
    token = bot_token()
    if token is None:
        return {}
    try:
        updates = call(token, "getUpdates", offset=-100, timeout=0, allowed_updates=["message"])
    except TelegramError:
        return {}
    found: dict[str, dict] = {}
    for update in reversed(updates if isinstance(updates, list) else []):
        message = update.get("message") or {}
        chat, sender = message.get("chat") or {}, message.get("from") or {}
        if chat.get("type") != "private" or not isinstance(chat.get("id"), int) or sender.get("id") != chat["id"]:
            continue  # in a group, others would see the login codes
        name = " ".join(f"{sender.get('first_name') or ''} {sender.get('last_name') or ''}".split())[:60]
        found.setdefault(_person_id(token, chat["id"]), {"chat": chat["id"], "name": name or "No name", "username": sender.get("username")})
    return found


def people() -> list[dict]:
    return [{"person_id": key, "name": who["name"], "username": who["username"]} for key, who in list(_writers().items())[:5]]


def connect(person_id: str) -> bool:
    """Make this person's chat the one that gets everything. The signed-in user has said it is theirs."""
    who = _writers().get(person_id)
    if who is None or not set_owner_chat(who["chat"]):
        return False
    send("ATLAS demo\nThis chat now gets every login code, payment message, bill and order update from ATLAS.")
    return True
