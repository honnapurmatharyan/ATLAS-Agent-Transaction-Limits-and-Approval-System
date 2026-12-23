"""Separate local store for optional personal profile data and retailer consent.

Profile data is encrypted with Windows DPAPI for the current Windows user. This
does not protect against malware or processes running as that same user.
"""
from __future__ import annotations

import ctypes
import json
import os
import sqlite3
from contextlib import contextmanager
from ctypes import wintypes
from datetime import UTC, datetime
from pathlib import Path

from .database import DATA_DIR

PROFILE_DB_PATH = DATA_DIR / "atlas_profile.sqlite3"


class _Blob(ctypes.Structure):
    _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_ubyte))]


def _protect(data: bytes) -> bytes:
    if os.name != "nt":
        raise RuntimeError("Encrypted profile storage is supported only on Windows")
    source_buffer = ctypes.create_string_buffer(data)
    source = _Blob(len(data), ctypes.cast(source_buffer, ctypes.POINTER(ctypes.c_ubyte)))
    target = _Blob()
    crypt = ctypes.windll.crypt32.CryptProtectData
    crypt.argtypes = [ctypes.POINTER(_Blob), wintypes.LPCWSTR, ctypes.c_void_p,
                      ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(_Blob)]
    crypt.restype = wintypes.BOOL
    if not crypt(ctypes.byref(source), "ATLAS local profile", None, None, None, 0, ctypes.byref(target)):
        raise RuntimeError("Could not encrypt profile data for this Windows user")
    try:
        return ctypes.string_at(target.pbData, target.cbData)
    finally:
        ctypes.windll.kernel32.LocalFree(target.pbData)


def _unprotect(data: bytes) -> bytes:
    if os.name != "nt":
        raise RuntimeError("Encrypted profile storage is supported only on Windows")
    source_buffer = ctypes.create_string_buffer(data)
    source = _Blob(len(data), ctypes.cast(source_buffer, ctypes.POINTER(ctypes.c_ubyte)))
    target = _Blob()
    crypt = ctypes.windll.crypt32.CryptUnprotectData
    crypt.argtypes = [ctypes.POINTER(_Blob), ctypes.POINTER(wintypes.LPWSTR), ctypes.c_void_p,
                      ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(_Blob)]
    crypt.restype = wintypes.BOOL
    if not crypt(ctypes.byref(source), None, None, None, None, 0, ctypes.byref(target)):
        raise RuntimeError("Could not decrypt profile data for this Windows user")
    try:
        return ctypes.string_at(target.pbData, target.cbData)
    finally:
        ctypes.windll.kernel32.LocalFree(target.pbData)


@contextmanager
def _connect():
    conn = sqlite3.connect(PROFILE_DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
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
        CREATE TABLE IF NOT EXISTS profile (
          profile_id INTEGER PRIMARY KEY CHECK(profile_id=1), encrypted_payload BLOB NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS retailer_consents (
          host TEXT PRIMARY KEY, fields_json TEXT NOT NULL, granted_at TEXT NOT NULL, revoked_at TEXT
        );
        """)


def save_profile(full_name: str, email: str, phone: str) -> str:
    payload = json.dumps({"full_name": full_name.strip(), "email": email.strip(), "phone": phone.strip()},
                         ensure_ascii=False).encode("utf-8")
    encrypted = _protect(payload)
    updated = datetime.now(UTC).isoformat()
    with _connect() as conn:
        conn.execute("INSERT INTO profile(profile_id,encrypted_payload,updated_at) VALUES(1,?,?) "
                     "ON CONFLICT(profile_id) DO UPDATE SET encrypted_payload=excluded.encrypted_payload,updated_at=excluded.updated_at",
                     (encrypted, updated))
    return updated


def read_profile() -> dict | None:
    with _connect() as conn:
        row = conn.execute("SELECT encrypted_payload,updated_at FROM profile WHERE profile_id=1").fetchone()
    if not row:
        return None
    return {**json.loads(_unprotect(row["encrypted_payload"])), "updated_at": row["updated_at"]}


def delete_profile() -> None:
    with _connect() as conn:
        conn.execute("DELETE FROM profile WHERE profile_id=1")
        conn.execute("DELETE FROM retailer_consents")


def grant_retailer_consent(host: str, fields: list[str]) -> str:
    now = datetime.now(UTC).isoformat()
    with _connect() as conn:
        conn.execute("INSERT INTO retailer_consents(host,fields_json,granted_at,revoked_at) VALUES(?,?,?,NULL) "
                     "ON CONFLICT(host) DO UPDATE SET fields_json=excluded.fields_json,granted_at=excluded.granted_at,revoked_at=NULL",
                     (host, json.dumps(sorted(set(fields))), now))
    return now


def list_retailer_consents() -> list[dict]:
    with _connect() as conn:
        rows = conn.execute("SELECT host,fields_json,granted_at,revoked_at FROM retailer_consents ORDER BY host").fetchall()
    return [{"host": r["host"], "fields": json.loads(r["fields_json"]), "granted_at": r["granted_at"],
             "revoked_at": r["revoked_at"]} for r in rows]


def revoke_retailer_consent(host: str) -> bool:
    with _connect() as conn:
        cur = conn.execute("UPDATE retailer_consents SET revoked_at=? WHERE host=? AND revoked_at IS NULL",
                           (datetime.now(UTC).isoformat(), host))
    return cur.rowcount > 0
