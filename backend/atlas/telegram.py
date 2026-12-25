"""Talks to people through the user's own Telegram bot.

The bot's token is in backend/.env only (scripts/connect_telegram.py puts it there). It is read again for
every request, so saving a token needs no restart. It never goes to the frontend, the log or an error text.

A bot cannot write to a phone number. The person opens the bot once and presses its "Share my phone number"
button. Telegram then sends the number of that account, and ATLAS remembers which chat belongs to it.
ATLAS asks Telegram for new messages only while a login or a profile waits for a number.
"""
from __future__ import annotations

import json
import re
import threading
from html import escape
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import segno
from dotenv import dotenv_values

from .profile_store import CODE_LIFETIME, share_phone, telegram_chat

ENV_PATH = Path(__file__).resolve().parents[1] / ".env"
TOKEN_NAME = "TELEGRAM_BOT_TOKEN"
TOKEN_SHAPE = re.compile(r"[0-9]{6,}:[A-Za-z0-9_-]{30,}")
SHARE_BUTTON = {"keyboard": [[{"text": "Share my phone number", "request_contact": True}]],
                "resize_keyboard": True, "one_time_keyboard": True}


class TelegramError(RuntimeError):
    """Telegram could not be used. The text is safe to show and never contains the token."""

    def __init__(self, text: str, unsent: bool = False, refused: bool = False) -> None:
        super().__init__(text)
        self.unsent = unsent  # it never reached Telegram, so trying again cannot send it twice
        self.refused = refused  # the person blocked the bot or deleted the chat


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
    except HTTPError as exc:
        raise TelegramError("Telegram did not accept the request.", refused=exc.code == 403) from None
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


def bot_link() -> dict:
    """What a page needs to bring someone to the bot. The link shows the Start button even in an old chat."""
    bot = bot_name()
    url = f"https://t.me/{bot}?start=login" if bot else None
    return {"bot": bot, "url": url, "qr": segno.make(url, error="m").svg_data_uri(scale=5, border=2) if url else None}


def write(chat: int, text: str, tries: int = 2, **extra) -> None:
    """Send a text with its first line in bold. Raises TelegramError when it did not go out."""
    token = bot_token()
    if token is None:
        raise TelegramError("No Telegram bot is connected to ATLAS.")
    first, *rest = escape(text, quote=False).split("\n", 1)
    body = "\n".join([f"<b>{first}</b>", *rest]) if rest else first
    for left in reversed(range(tries)):
        try:
            call(token, "sendMessage", chat_id=chat, text=body, parse_mode="HTML", **extra)
            return
        except TelegramError as exc:
            if not (exc.unsent and left):
                raise


def write_code(chat: int, code: str) -> None:
    write(chat, f"ATLAS: {code} is your login code. It works once, for {int(CODE_LIFETIME.total_seconds() // 60)} minutes. "
                "If you are not logging in, do not give it to anyone.", reply_markup={"remove_keyboard": True})


def send(user_id: str, text: str) -> bool:
    """Send a text to the user's chat. False when there is none or it did not go out."""
    chat = telegram_chat(user_id)
    if chat is None:
        return False
    try:
        write(chat, text, tries=3)
    except TelegramError:
        return False
    return True


def indian_mobile(number: object) -> str | None:
    """Telegram gives the number with its country code, with or without a plus."""
    match = re.fullmatch(r"91([6-9][0-9]{9})", re.sub(r"[^0-9]", "", str(number or "")))
    return match[1] if match else None


_reading = threading.Lock()
_next_update = 0


def read_shared_phones() -> None:
    """Look for phone numbers shared with the bot, and send the login codes that were waiting for them."""
    global _next_update
    token = bot_token()
    if token is None or not _reading.acquire(blocking=False):
        return
    try:
        updates = call(token, "getUpdates", offset=_next_update, timeout=0, allowed_updates=["message"])
        for update in updates if isinstance(updates, list) else []:
            _next_update = max(_next_update, int(update.get("update_id", 0)) + 1)
            try:
                _answer(update.get("message") or {})
            except TelegramError:
                continue  # this answer was lost; the others still count
    except TelegramError:
        pass  # the page asks again in a few seconds
    finally:
        _reading.release()


def _answer(message: dict) -> None:
    chat, sender = (message.get("chat") or {}), (message.get("from") or {}).get("id")
    if chat.get("type") != "private" or not isinstance(sender, int) or chat.get("id") != sender:
        return  # in a group, others would see the login codes
    contact = message.get("contact")
    if not contact:
        write(sender, "ATLAS demo\nPress the button below to share your phone number. Your login code then comes here.", reply_markup=SHARE_BUTTON)
        return
    if contact.get("user_id") != sender:  # someone else's number, sent from the address book or forwarded
        write(sender, "ATLAS demo\nThat is not the number of this Telegram account. Use the button below.", reply_markup=SHARE_BUTTON)
        return
    phone = indian_mobile(contact.get("phone_number"))
    waiting, code = share_phone(phone, sender) if phone else (False, None)
    if code:
        write_code(sender, code)
    elif waiting:
        write(sender, "ATLAS demo\nThis chat now gets your login codes, payment messages and bills.", reply_markup={"remove_keyboard": True})
    else:
        ending = f" ending {phone[-4:]}" if phone else ""
        write(sender, f"ATLAS demo\nATLAS is not waiting for the number{ending} of this Telegram account. On the ATLAS login page, "
                      "type this same number, then share it here again.", reply_markup=SHARE_BUTTON)
