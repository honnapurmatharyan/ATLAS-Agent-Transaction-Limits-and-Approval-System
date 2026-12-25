"""User profiles and login sessions, in their own database (atlas_profile.sqlite3).

Names and phone numbers are encrypted with Windows DPAPI for the current Windows user. This does not
protect against malware or processes running as that same user. The other databases refer to a user
only by a random id.

Logging in takes a one-time code. ATLAS is a prototype with one owner, so every code goes to the owner's
Telegram chat, whichever number was typed. A login shows access to that chat, not ownership of the number.
"""
from __future__ import annotations

import ctypes
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
from contextlib import contextmanager
from ctypes import wintypes
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from .database import DATA_DIR

PROFILE_DB_PATH = DATA_DIR / "atlas_profile.sqlite3"
SESSION_LIFETIME = timedelta(days=7)
CODE_LIFETIME = timedelta(minutes=5)
CODE_TRIES = 5
RESEND_AFTER = timedelta(seconds=30)
MAX_ADDRESSES = 10
CODE_WINDOW, CODES_PER_WINDOW = timedelta(minutes=15), 5
CODES_FOR_ALL_NUMBERS = 10  # in the same window: every code goes to the one owner, whichever number was typed


class ProfileStoreError(RuntimeError):
    """Profiles cannot be read or written on this computer."""


class NameMismatchError(ValueError):
    """The phone number already has a profile under another name."""

    def __init__(self, user_id: str) -> None:
        super().__init__("That name does not match the profile for this phone number.")
        self.user_id = user_id


class CodeError(ValueError):
    """The login code is wrong, used or too old."""


class CodeWaitError(ValueError):
    """Too many codes were asked for."""


class _Blob(ctypes.Structure):
    _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_ubyte))]


def _protect(data: bytes) -> bytes:
    if os.name != "nt":
        raise ProfileStoreError("Encrypted profile storage is supported only on Windows")
    source_buffer = ctypes.create_string_buffer(data)
    source = _Blob(len(data), ctypes.cast(source_buffer, ctypes.POINTER(ctypes.c_ubyte)))
    target = _Blob()
    crypt = ctypes.windll.crypt32.CryptProtectData
    crypt.argtypes = [ctypes.POINTER(_Blob), wintypes.LPCWSTR, ctypes.c_void_p,
                      ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(_Blob)]
    crypt.restype = wintypes.BOOL
    if not crypt(ctypes.byref(source), "ATLAS local profile", None, None, None, 0, ctypes.byref(target)):
        raise ProfileStoreError("Could not encrypt profile data for this Windows user")
    try:
        return ctypes.string_at(target.pbData, target.cbData)
    finally:
        ctypes.windll.kernel32.LocalFree(target.pbData)


def _unprotect(data: bytes) -> bytes:
    if os.name != "nt":
        raise ProfileStoreError("Encrypted profile storage is supported only on Windows")
    source_buffer = ctypes.create_string_buffer(data)
    source = _Blob(len(data), ctypes.cast(source_buffer, ctypes.POINTER(ctypes.c_ubyte)))
    target = _Blob()
    crypt = ctypes.windll.crypt32.CryptUnprotectData
    crypt.argtypes = [ctypes.POINTER(_Blob), ctypes.POINTER(wintypes.LPWSTR), ctypes.c_void_p,
                      ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(_Blob)]
    crypt.restype = wintypes.BOOL
    if not crypt(ctypes.byref(source), None, None, None, None, 0, ctypes.byref(target)):
        raise ProfileStoreError("Could not decrypt profile data for this Windows user")
    try:
        return ctypes.string_at(target.pbData, target.cbData)
    finally:
        ctypes.windll.kernel32.LocalFree(target.pbData)


@contextmanager
def _connect():
    conn = sqlite3.connect(PROFILE_DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def initialize_profile_store() -> None:
    with _connect() as conn:
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS profiles (
          user_id TEXT PRIMARY KEY, phone_key TEXT NOT NULL UNIQUE, encrypted_payload BLOB NOT NULL,
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
          created_at TEXT NOT NULL, expires_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS login_codes (
          challenge_hash TEXT PRIMARY KEY, phone_key TEXT NOT NULL, encrypted_payload BLOB NOT NULL,
          code_hash TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, ended INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL, expires_at TEXT NOT NULL
        );
        DROP TABLE IF EXISTS telegram_links;  -- all replaced by telegram_owner
        DROP TABLE IF EXISTS telegram_codes;
        DROP TABLE IF EXISTS telegram_phones;
        DROP TABLE IF EXISTS telegram_waiting;
        CREATE TABLE IF NOT EXISTS telegram_owner (
          owner_id INTEGER PRIMARY KEY CHECK(owner_id=1), encrypted_chat BLOB NOT NULL, linked_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS telegram_linker (
          owner_id INTEGER PRIMARY KEY CHECK(owner_id=1), user_id TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS addresses (
          address_id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
          encrypted_payload BLOB NOT NULL, used_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS phone_lookup_key (
          key_id INTEGER PRIMARY KEY CHECK(key_id=1), encrypted_key BLOB NOT NULL
        );
        """)


def _phone_key(conn: sqlite3.Connection, phone: str) -> str:
    """Find a profile by phone without storing the number readably. Keyed, because every possible
    phone number could be tried against a plain hash."""
    row = conn.execute("SELECT encrypted_key FROM phone_lookup_key WHERE key_id=1").fetchone()
    if row:
        key = _unprotect(row["encrypted_key"])
    else:
        key = secrets.token_bytes(32)
        conn.execute("INSERT INTO phone_lookup_key(key_id,encrypted_key) VALUES(1,?)", (_protect(key),))
    return hmac.new(key, phone.encode(), hashlib.sha256).hexdigest()


def seal(data: dict) -> bytes:
    return _protect(json.dumps(data, ensure_ascii=False).encode("utf-8"))


def unseal(data: bytes) -> dict:
    return json.loads(_unprotect(data))


def _seal(full_name: str, phone: str) -> bytes:
    return seal({"full_name": full_name, "phone": phone})


def sign_in(full_name: str, phone: str) -> tuple[str, bool]:
    """Return (user_id, created). An unused phone number starts a new profile."""
    now = datetime.now(UTC).isoformat()
    with _connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        key = _phone_key(conn, phone)
        row = conn.execute("SELECT user_id,encrypted_payload FROM profiles WHERE phone_key=?", (key,)).fetchone()
        if row:
            saved = json.loads(_unprotect(row["encrypted_payload"]))
            if saved["full_name"].casefold() != full_name.casefold():
                raise NameMismatchError(row["user_id"])
            return row["user_id"], False
        user_id = str(uuid4())
        conn.execute("INSERT INTO profiles(user_id,phone_key,encrypted_payload,created_at,updated_at) VALUES(?,?,?,?,?)",
                     (user_id, key, _seal(full_name, phone), now, now))
        return user_id, True


def start_login(full_name: str, phone: str) -> str:
    """Return a challenge that stays with the browser that asked; only its hash is stored. A new login ends the
    earlier ones. No code exists yet, and no profile is made until one is used."""
    now = datetime.now(UTC)
    challenge = secrets.token_urlsafe(24)
    with _connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        key = _phone_key(conn, phone)
        row = conn.execute("SELECT user_id,encrypted_payload FROM profiles WHERE phone_key=?", (key,)).fetchone()
        if row and json.loads(_unprotect(row["encrypted_payload"]))["full_name"].casefold() != full_name.casefold():
            raise NameMismatchError(row["user_id"])
        conn.execute("DELETE FROM login_codes WHERE created_at<=?", ((now - CODE_WINDOW).isoformat(),))
        asked = [datetime.fromisoformat(r["created_at"]) for r in
                 conn.execute("SELECT created_at FROM login_codes WHERE phone_key=? ORDER BY created_at", (key,))]
        if asked and now < asked[-1] + RESEND_AFTER:
            raise CodeWaitError(f"Wait {int((asked[-1] + RESEND_AFTER - now).total_seconds()) + 1} seconds before asking for another code.")
        if len(asked) >= CODES_PER_WINDOW:
            minutes = int((asked[0] + CODE_WINDOW - now).total_seconds() // 60) + 1
            raise CodeWaitError(f"Too many codes were asked for. Try again in {minutes} minute{'s' if minutes > 1 else ''}.")
        if conn.execute("SELECT COUNT(*) FROM login_codes").fetchone()[0] >= CODES_FOR_ALL_NUMBERS:
            raise CodeWaitError("Too many codes were asked for on this computer. Try again in 15 minutes.")
        conn.execute("UPDATE login_codes SET ended=1 WHERE phone_key=?", (key,))
        conn.execute("INSERT INTO login_codes(challenge_hash,phone_key,encrypted_payload,code_hash,created_at,expires_at) VALUES(?,?,?,?,?,?)",
                     (_token_hash(challenge), key, _seal(full_name, phone), NO_CODE,
                      now.isoformat(), (now + CODE_LIFETIME).isoformat()))
    return challenge


NO_CODE = ""  # in login_codes.code_hash: the login still waits for its code


def _open_login(conn: sqlite3.Connection, column: str, value: str) -> sqlite3.Row | None:
    return conn.execute(f"SELECT * FROM login_codes WHERE {column}=? AND ended=0 AND tries<? AND expires_at>? ORDER BY created_at DESC",
                        (value, CODE_TRIES, datetime.now(UTC).isoformat())).fetchone()


def _issue(conn: sqlite3.Connection, login: sqlite3.Row) -> str:
    code = f"{secrets.randbelow(1_000_000):06d}"
    conn.execute("UPDATE login_codes SET code_hash=?,expires_at=? WHERE challenge_hash=?",
                 (_token_hash(f"{login['challenge_hash']}:{code}"), (datetime.now(UTC) + CODE_LIFETIME).isoformat(), login["challenge_hash"]))
    return code


def issue_code(challenge: str) -> str:
    """Make the code for a login. The caller sends it to the owner's Telegram, and never to the browser."""
    with _connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        login = _open_login(conn, "challenge_hash", _token_hash(challenge))
        if login is None:
            raise CodeError("This login has ended. Ask for a new code.")
        return _issue(conn, login)


def code_for_owner(phone: str) -> str | None:
    """A code for the open login of this number, for scripts/login_help.py only. No endpoint may use it."""
    with _connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        login = _open_login(conn, "phone_key", _phone_key(conn, phone))
        return _issue(conn, login) if login else None


def use_code(challenge: str, code: str) -> tuple[str, bool]:
    """Sign in with a code and return (user_id, created). It works once, and only for the browser that asked."""
    problem = "This code has ended. Ask for a new one."
    with _connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = _open_login(conn, "challenge_hash", _token_hash(challenge))
        if row and row["code_hash"] == NO_CODE:
            problem = "Your code has not been sent yet."
        elif row and hmac.compare_digest(row["code_hash"], _token_hash(f"{row['challenge_hash']}:{code}")):
            conn.execute("DELETE FROM login_codes WHERE phone_key=?", (row["phone_key"],))
            problem = None
        elif row:
            conn.execute("UPDATE login_codes SET tries=tries+1 WHERE challenge_hash=?", (row["challenge_hash"],))
            left = CODE_TRIES - row["tries"] - 1
            if left:
                problem = f"That code is not right. {left} {'try' if left == 1 else 'tries'} left."
    if problem:  # raised after the failed try is saved
        raise CodeError(problem)
    who = json.loads(_unprotect(row["encrypted_payload"]))
    return sign_in(who["full_name"], who["phone"])


def owner_chat() -> int | None:
    """The one Telegram chat that gets every code and message."""
    with _connect() as conn:
        row = conn.execute("SELECT encrypted_chat FROM telegram_owner").fetchone()
    return int(_unprotect(row["encrypted_chat"])) if row else None


def set_owner_chat(chat_id: int, user_id: str | None = None) -> bool:
    """False when there is one already. It has to be disconnected first, so nobody can take over silently.
    user_id is the profile that connected it; the connecting script has none."""
    with _connect() as conn:
        new = conn.execute("INSERT OR IGNORE INTO telegram_owner VALUES (1,?,?)",
                           (_protect(str(chat_id).encode()), datetime.now(UTC).isoformat())).rowcount == 1
        if new:
            conn.execute("DELETE FROM telegram_linker")
            if user_id:
                conn.execute("INSERT INTO telegram_linker VALUES (1,?)", (user_id,))
        return new


def remember_linker(user_id: str) -> None:
    """For a chat connected before ATLAS recorded who connected it."""
    with _connect() as conn:
        conn.execute("INSERT OR IGNORE INTO telegram_linker SELECT 1,? FROM telegram_owner", (user_id,))


def may_unlink_owner_chat(user_id: str) -> bool:
    """Only the profile that connected the chat, or the first profile on this computer when none is recorded."""
    with _connect() as conn:
        row = (conn.execute("SELECT user_id FROM telegram_linker JOIN profiles USING(user_id)").fetchone()
               or conn.execute("SELECT user_id FROM profiles ORDER BY created_at LIMIT 1").fetchone())
    return bool(row) and row["user_id"] == user_id


def forget_owner_chat() -> None:
    with _connect() as conn:
        conn.execute("DELETE FROM telegram_owner")
        conn.execute("DELETE FROM telegram_linker")


def list_addresses(user_id: str) -> list[dict]:
    """Newest used first, so the first one is the current one."""
    with _connect() as conn:
        rows = conn.execute("SELECT * FROM addresses WHERE user_id=? ORDER BY used_at DESC,rowid DESC", (user_id,)).fetchall()
    return [{"address_id": row["address_id"], **unseal(row["encrypted_payload"])} for row in rows]


def get_address(user_id: str, address_id: str | None) -> dict | None:
    with _connect() as conn:
        row = conn.execute("SELECT encrypted_payload FROM addresses WHERE address_id=? AND user_id=?", (address_id, user_id)).fetchone()
    return unseal(row["encrypted_payload"]) if row else None


def save_address(user_id: str, address: dict, address_id: str | None = None) -> bool:
    """Add an address, or change the given one. False when the user has no such address."""
    now = datetime.now(UTC).isoformat()
    with _connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        if address_id:
            return conn.execute("UPDATE addresses SET encrypted_payload=?,used_at=? WHERE address_id=? AND user_id=?",
                                (seal(address), now, address_id, user_id)).rowcount == 1
        if conn.execute("SELECT COUNT(*) FROM addresses WHERE user_id=?", (user_id,)).fetchone()[0] >= MAX_ADDRESSES:
            raise ValueError(f"You can save at most {MAX_ADDRESSES} addresses. Remove one first.")
        conn.execute("INSERT INTO addresses(address_id,user_id,encrypted_payload,used_at) VALUES(?,?,?,?)", (str(uuid4()), user_id, seal(address), now))
        return True


def use_address(user_id: str, address_id: str) -> bool:
    with _connect() as conn:
        return conn.execute("UPDATE addresses SET used_at=? WHERE address_id=? AND user_id=?",
                            (datetime.now(UTC).isoformat(), address_id, user_id)).rowcount == 1


def remove_address(user_id: str, address_id: str) -> bool:
    with _connect() as conn:
        return conn.execute("DELETE FROM addresses WHERE address_id=? AND user_id=?", (address_id, user_id)).rowcount == 1


def read_profile(user_id: str) -> dict:
    with _connect() as conn:
        row = conn.execute("SELECT encrypted_payload,created_at FROM profiles WHERE user_id=?", (user_id,)).fetchone()
    if row is None:
        raise KeyError("Profile not found")
    return {**json.loads(_unprotect(row["encrypted_payload"])), "created_at": row["created_at"]}


def rename_profile(user_id: str, full_name: str) -> None:
    phone = read_profile(user_id)["phone"]
    with _connect() as conn:
        conn.execute("UPDATE profiles SET encrypted_payload=?,updated_at=? WHERE user_id=?",
                     (_seal(full_name, phone), datetime.now(UTC).isoformat(), user_id))


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def start_session(user_id: str) -> str:
    """Create a session and return its secret token. Only the token's hash is stored."""
    token, now = secrets.token_urlsafe(32), datetime.now(UTC)
    with _connect() as conn:
        conn.execute("DELETE FROM sessions WHERE expires_at<=?", (now.isoformat(),))
        conn.execute("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)",
                     (_token_hash(token), user_id, now.isoformat(), (now + SESSION_LIFETIME).isoformat()))
    return token


def session_user(token: str | None) -> str | None:
    if not token:
        return None
    with _connect() as conn:
        row = conn.execute("SELECT user_id FROM sessions WHERE token_hash=? AND expires_at>?",
                           (_token_hash(token), datetime.now(UTC).isoformat())).fetchone()
    return row["user_id"] if row else None


def end_session(token: str | None) -> None:
    if token:
        with _connect() as conn:
            conn.execute("DELETE FROM sessions WHERE token_hash=?", (_token_hash(token),))
