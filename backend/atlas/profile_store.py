"""User profiles and login sessions, in their own database (atlas_profile.sqlite3).

Names and phone numbers are encrypted with Windows DPAPI for the current Windows user. This does not
protect against malware or processes running as that same user. The other databases refer to a user
only by a random id.

Signing in with a name and phone number keeps profiles apart; it does not prove who someone is.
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


class ProfileStoreError(RuntimeError):
    """Profiles cannot be read or written on this computer."""


class NameMismatchError(ValueError):
    """The phone number already has a profile under another name."""

    def __init__(self, user_id: str) -> None:
        super().__init__("That name does not match the profile for this phone number.")
        self.user_id = user_id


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


def _seal(full_name: str, phone: str) -> bytes:
    return _protect(json.dumps({"full_name": full_name, "phone": phone}, ensure_ascii=False).encode("utf-8"))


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
