"""Live exchange rates for reading pay in other currencies (the same rule as web/js/fx.js).

`refresh()` is called at the start of each job search: rates at most 12 hours old, from the European Central
Bank (via api.frankfurter.dev), with open.er-api.com as the backup. They are saved in .jobkit/cache/fx.json,
so the last good rates work offline. When there are none, the fixed table in filters.py is used.
Nothing about you is sent: only a plain request for today's rates.
"""
from __future__ import annotations

import json
import time

from .common import P, fetch_json

MAX_AGE_HOURS = 12
SOURCES = (
    ("European Central Bank (via Frankfurter)", "https://api.frankfurter.dev/v1/latest?from=USD"),
    ("open.er-api.com", "https://open.er-api.com/v6/latest/USD"),
)


def _path():
    return P.cache / "fx.json"


_memo = {"key": None, "data": None}


def cached():
    """The saved rates: {"rates": {"INR": 89.4, ...}, "source", "date", "at"} or None. Read once per file change."""
    path = _path()
    try:
        key = (str(path), path.stat().st_mtime_ns)
    except OSError:
        return None
    if _memo["key"] == key:
        return _memo["data"]
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = None
    rates = data.get("rates") if isinstance(data, dict) else None
    data = data if isinstance(rates, dict) and float(rates.get("INR") or 0) > 0 else None
    _memo.update(key=key, data=data)
    return data


def _read(name, data):
    if not isinstance(data, dict) or not isinstance(data.get("rates"), dict):
        return None
    if name.startswith("open.er-api") and data.get("result") != "success":
        return None
    rates = {k: float(v) for k, v in data["rates"].items() if isinstance(k, str) and len(k) == 3 and k.isupper() and isinstance(v, (int, float)) and v > 0}
    rates["USD"] = 1.0
    date = data.get("date") or time.strftime("%Y-%m-%d", time.gmtime(data.get("time_last_update_unix") or time.time()))
    return {"rates": rates, "date": date} if rates.get("INR") else None


def refresh(force=False, log=None, fetcher=fetch_json):
    """Fetch new rates when the saved ones are older than 12 hours. Never raises: returns the rates in use."""
    saved = cached()
    if saved and not force and time.time() - float(saved.get("at") or 0) < MAX_AGE_HOURS * 3600:
        return saved
    for name, url in SOURCES:
        try:
            got = _read(name, fetcher(url, timeout=10, retries=1))
        except Exception:  # offline, blocked or a changed reply: try the next one
            got = None
        if got:
            data = {**got, "source": name, "at": time.time()}
            try:
                _path().parent.mkdir(parents=True, exist_ok=True)
                _path().write_text(json.dumps(data), encoding="utf-8")
            except OSError:
                pass
            if log:
                log(f"Exchange rate: 1 USD = Rs {got['rates']['INR']:.1f} ({name}, {got['date']})")
            return data
    return saved


def in_usd(fixed):
    """Value of one unit of each currency in US dollars: live where known, else the fixed table."""
    out = dict(fixed)
    saved = cached()
    for code, per_usd in ((saved or {}).get("rates") or {}).items():
        if per_usd > 0:
            out[code] = 1 / per_usd
    out["USD"] = 1
    return out


def usd_to_inr(prefs):
    """Rupees per US dollar: your own number if you chose it, else the live rate, else your saved number (90)."""
    pay = (prefs or {}).get("pay") or {}
    saved = cached()
    if pay.get("fx_manual") or not saved:
        return float(pay.get("usd_to_inr", 90))
    return float(saved["rates"]["INR"])
