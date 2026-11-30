"""Pairing other devices (a phone, a laptop) with JobKit running on this computer (serve --share).

This computer shows a 6-digit code, valid for 10 minutes and for one use. The other device opens
http://<this computer>:8765/pair and types it. It then gets a device key (a long random cookie) that
lasts 30 days. Only a hash of each key is stored, in data/devices.json, so the file alone cannot be used
to sign in. Devices can be listed and removed (signed out) from this computer.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import time

from . import datastore

CODE_MINUTES = 10
DAYS = 30
_codes = {}  # code -> expiry (kept in memory: a restart cancels unused codes)


def _path():
    return datastore.folders() / "devices.json"


def _load():
    return datastore.read_json(_path()) or {}


def _save(data):
    datastore._atomic(_path(), data, private=True)


def _hash(key):
    return hashlib.sha256(key.encode()).hexdigest()


def new_code(now=None):
    now = now or time.time()
    for c, exp in list(_codes.items()):
        if exp < now:
            del _codes[c]
    code = f"{secrets.randbelow(1_000_000):06d}"
    _codes[code] = now + CODE_MINUTES * 60
    return {"code": code, "expires": _codes[code], "minutes": CODE_MINUTES}


def pair(code, name="", now=None):
    """Use a code. Returns (device_id, key) or raises ValueError."""
    now = now or time.time()
    code = "".join(ch for ch in str(code) if ch.isdigit())
    match = next((c for c in _codes if hmac.compare_digest(c, code)), None)
    if not match or _codes[match] < now:
        raise ValueError("That code is wrong or has expired. Make a new one on the computer running JobKit.")
    del _codes[match]  # one use only
    key, device_id = secrets.token_urlsafe(32), secrets.token_hex(6)
    data = _load()
    data[device_id] = {"name": str(name or "A device")[:60], "hash": _hash(key), "created": now, "last": now, "expires": now + DAYS * 86400}
    _save(data)
    return device_id, key


def check(key, now=None):
    """The device id for a valid key, or None. Updates 'last seen' at most once a minute."""
    if not key:
        return None
    now = now or time.time()
    h, data = _hash(key), _load()
    for device_id, d in data.items():
        if hmac.compare_digest(d.get("hash", ""), h) and d.get("expires", 0) > now:
            if now - d.get("last", 0) > 60:
                d["last"] = now
                _save(data)
            return device_id
    return None


def listing():
    return [{"id": k, "name": v.get("name"), "created": v.get("created"), "last": v.get("last"), "expires": v.get("expires")} for k, v in _load().items()]


def remove(device_id):
    data = _load()
    found = data.pop(str(device_id), None)
    _save(data)
    return bool(found)


def dumps_for_tests():
    return json.dumps(_load())
