"""Decide which jobs to show.

For each posting this file reads three facts out of the text (years of experience asked,
pay, and place), checks them against job_preferences.yaml, and gives the job a score.
The rules are plain pattern matching, so they can be wrong. Every hidden job is written to
jobs/hidden_last_run.csv with the reason, so you can check what was thrown away.
"""
from __future__ import annotations

import re

from .common import days_ago, has_phrase, norm

# ---------------------------------------------------------------- years of experience

_WORD_NUMBER = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10}
_YEARS = re.compile(
    r"(?<![\d.$₹,])(\d{1,2})(?:\.\d)?\s*(\+)?\s*(?:(?:-|–|—|to)\s*(\d{1,2})\s*\+?\s*)?(?:years?|yrs?)\b", re.I
)
_WORD_YEARS = re.compile(
    r"\b(one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:\(\d+\)\s*)?(?:\+|or more)?\s*(?:years?|yrs?)\b", re.I
)
_MONTHS = re.compile(r"(?<![\d.])(\d{1,2})\s*\+?\s*months?\b", re.I)
_ABOUT_EXPERIENCE = re.compile(r"experience|experienced|\bexp\b|hands[- ]on|professional|industry|background|track record|work ex", re.I)
_NOT_A_REQUIREMENT = re.compile(
    r"combined|collective|our team|founders?|founded|we have|we've|company has|over the (?:last|past)|in the (?:last|past)"
    r"|years? old|vesting|cliff|warranty",
    re.I,
)
_ENTRY_LEVEL = re.compile(
    r"freshers?\b|new grad|recent grad|entry[- ]level|early[- ]career|no prior experience|graduate (?:engineer|trainee|program)",
    re.I,
)


def required_years(text):
    """Return (lowest years asked, highest years asked or None, the words found).

    Lowest is None when the posting does not say. When a posting names several numbers
    ("3+ years of Python, 1+ year with LLMs") the largest one is taken as the real bar.
    """
    found = []
    for match in _YEARS.finditer(text):
        low = int(match.group(1))
        high = int(match.group(3)) if match.group(3) else None
        if low > 15 or (high is not None and high < low):
            continue
        window = text[max(0, match.start() - 70) : match.end() + 90]
        if _ABOUT_EXPERIENCE.search(window) and not _NOT_A_REQUIREMENT.search(window):
            found.append((low, high, match.group(0).strip()))
    for match in _WORD_YEARS.finditer(text):
        window = text[max(0, match.start() - 70) : match.end() + 90]
        if _ABOUT_EXPERIENCE.search(window) and not _NOT_A_REQUIREMENT.search(window):
            found.append((_WORD_NUMBER[match.group(1).lower()], None, match.group(0).strip()))
    if found:
        return max(found, key=lambda item: item[0])
    for match in _MONTHS.finditer(text):
        window = text[max(0, match.start() - 70) : match.end() + 90]
        if _ABOUT_EXPERIENCE.search(window):
            return (0, None, match.group(0).strip())
    entry = _ENTRY_LEVEL.search(text)
    if entry:
        return (0, None, entry.group(0).strip())
    return (None, None, "")


def years_label(low, high):
    if low is None:
        return "not stated"
    if high:
        return f"{low}–{high} yrs"
    return "entry level" if low == 0 else f"{low}+ yrs"


# ---------------------------------------------------------------- pay

_N = r"(\d{1,3}(?:\.\d{1,2})?)"
_RUPEE = r"(?:₹|rs\.?|inr)"
_LPA_RANGE = re.compile(
    rf"({_RUPEE})?\s*{_N}\s*(?:lpa|l|lakhs?|lacs?)?\s*(?:-|–|—|to)\s*({_RUPEE})?\s*{_N}\s*(lpa\b|l\.p\.a\.?|lakhs?\b|lacs?\b|l\b)", re.I
)
_LPA_ONE = re.compile(rf"({_RUPEE})?\s*{_N}\s*(?:lpa\b|l\.p\.a\.?|lakhs?\s+per\s+annum)", re.I)
_INR_FULL = re.compile(rf"{_RUPEE}\s*(\d[\d,]{{4,11}})(?:\s*(?:-|–|—|to)\s*(?:{_RUPEE})?\s*(\d[\d,]{{4,11}}))?", re.I)
_USD_AMOUNT = r"(\d{1,3}(?:,\d{3})+|\d{2,3}\s*k\b|\d{4,6})"
_USD = re.compile(rf"\$\s*{_USD_AMOUNT}(?:\s*(?:-|–|—|to)\s*\$?\s*{_USD_AMOUNT})?", re.I)
_PAY_WORD = re.compile(r"salary|ctc|compensation|\bpay\b|package|stipend|base|per year|per annum|annual|a year|/\s*year|\bote\b", re.I)
_HOURLY = re.compile(r"^\s*(?:/|per|an|a)\s*(?:hr|hour)", re.I)
_MONTHLY = re.compile(r"^\s*(?:/|per|a)\s*(?:month|mo\b)|^\s*p\.?m\.?\b", re.I)

# Value of one unit of each currency in US dollars: the fallback. Live rates replace these (jobkit/fx.py).
_IN_USD = {"USD": 1, "EUR": 1.1, "GBP": 1.3, "CAD": 0.72, "AUD": 0.65, "SGD": 0.75, "AED": 0.27, "CHF": 1.15}


def to_lpa(amount, currency, period, usd_to_inr):
    """Convert a pay figure to lakh rupees a year. None when it cannot be compared (hourly pay, unknown money)."""
    if not amount:
        return None
    from . import fx

    currency = (currency or "").upper()
    table = fx.in_usd(_IN_USD)
    rate = 1 if currency == "INR" else (table[currency] * usd_to_inr if currency in table else None)
    period = (period or "year").lower()
    if rate is None or any(word in period for word in ("hour", "day", "week")):
        return None
    yearly = amount * 12 if "month" in period else amount
    return round(yearly * rate / 100000, 1)


def _usd_number(text):
    text = text.lower().replace(",", "").replace(" ", "")
    return float(text[:-1]) * 1000 if text.endswith("k") else float(text)


def _pay_from_text(text, usd_to_inr):
    """Look for a pay range written in the text. Returns (min_lpa, max_lpa, the words found) or None."""
    for match in _LPA_RANGE.finditer(text):
        low, high, unit = float(match.group(2)), float(match.group(4)), match.group(5).lower()
        has_rupee = bool(match.group(1) or match.group(3))
        clear_unit = unit.startswith("lpa") or unit.startswith("l.p")
        near = text[max(0, match.start() - 60) : match.end() + 30]
        if 1 <= low <= high <= 300 and (clear_unit or has_rupee or _PAY_WORD.search(near)):
            return low, high, match.group(0).strip()
    for match in _LPA_ONE.finditer(text):
        value = float(match.group(2))
        if 1 <= value <= 300:
            return value, value, match.group(0).strip()
    for match in _INR_FULL.finditer(text):
        low = float(match.group(1).replace(",", ""))
        high = float(match.group(2).replace(",", "")) if match.group(2) else low
        if _MONTHLY.search(text[match.end() : match.end() + 20]):
            low, high = low * 12, high * 12
        low, high = low / 100000, high / 100000
        near = text[max(0, match.start() - 80) : match.end() + 40]
        if 1 <= low <= high <= 300 and _PAY_WORD.search(near):
            return round(low, 1), round(high, 1), match.group(0).strip()
    for match in _USD.finditer(text):
        if _HOURLY.search(text[match.end() : match.end() + 14]):
            continue
        low = _usd_number(match.group(1))
        high = _usd_number(match.group(2)) if match.group(2) else low
        near = text[max(0, match.start() - 80) : match.end() + 40]
        if 10000 <= low <= high <= 1000000 and _PAY_WORD.search(near):
            rate = usd_to_inr / 100000
            return round(low * rate, 1), round(high * rate, 1), match.group(0).strip()
    return None


def read_pay(job, prefs):
    """Return (min_lpa, max_lpa, label). All None/'' when the posting does not print pay."""
    from . import fx

    usd_to_inr = fx.usd_to_inr(prefs)
    pay = job.get("pay")
    if pay:
        low = to_lpa(pay.get("min"), pay.get("currency"), pay.get("period"), usd_to_inr)
        high = to_lpa(pay.get("max"), pay.get("currency"), pay.get("period"), usd_to_inr)
        if low or high:
            low, high = low or high, high or low
            first, last = int(pay.get("min") or pay.get("max")), int(pay.get("max") or pay.get("min"))
            amount = f"{first:,}" if first == last else f"{first:,}–{last:,}"
            return low, high, f"{(pay.get('currency') or '').upper()} {amount}"
    for text in (job.get("pay_text") or "", job.get("description") or ""):
        found = _pay_from_text(text, usd_to_inr) if text else None
        if found:
            return found
    return None, None, (job.get("pay_text") or "").strip()[:60]


# ---------------------------------------------------------------- place

INDIA_WORDS = [
    "india", "bengaluru", "bangalore", "hyderabad", "pune", "chennai", "mumbai", "navi mumbai", "delhi",
    "new delhi", "gurgaon", "gurugram", "noida", "ncr", "kolkata", "ahmedabad", "kochi", "cochin", "coimbatore",
    "jaipur", "indore", "chandigarh", "mohali", "thiruvananthapuram", "trivandrum", "mysuru", "mysore",
    "visakhapatnam", "vizag", "nagpur", "bhubaneswar", "lucknow", "surat", "vadodara", "goa", "mangaluru",
    "mangalore", "hubli", "bhopal", "madurai", "manipal", "udupi", "guwahati", "patna", "dehradun", "faridabad",
    "ghaziabad", "thane", "hosur", "karnataka", "telangana", "maharashtra", "tamil nadu", "kerala", "haryana",
    "gujarat",
]  # fmt: skip
REMOTE_WORDS = ["remote", "anywhere", "worldwide", "work from home", "wfh", "distributed", "global"]
OPEN_REGIONS = ["anywhere", "worldwide", "global", "world", "international", "apac", "asia", "asia pacific", "south asia", "india"]
ELSEWHERE = [
    "us", "usa", "u s", "united states", "america", "americas", "north america", "canada", "uk", "u k",
    "united kingdom", "england", "europe", "eu", "emea", "latam", "latin america", "germany", "france", "spain",
    "netherlands", "ireland", "poland", "portugal", "italy", "sweden", "switzerland", "australia", "new zealand",
    "japan", "singapore", "brazil", "mexico", "argentina", "colombia", "israel", "uae", "dubai", "philippines",
    "indonesia", "vietnam", "nigeria", "south africa", "kenya", "egypt", "turkey", "china", "korea", "taiwan",
    "est", "pst", "cet",
]  # fmt: skip
_SPONSOR_YES = re.compile(
    r"visa sponsorship|sponsor(?:s|ing)? (?:your |a |work )?visas?|relocation (?:support|assistance|package|bonus|help)"
    r"|we (?:can |will |do )?sponsor|work permit support|blue card",
    re.I,
)
_SPONSOR_NO = re.compile(
    r"(?:not|unable to|cannot|can't|won't|do not|don't|no) (?:be able to )?(?:offer |provide )?(?:visa |work )?sponsor"
    r"|without (?:visa )?sponsorship|no visa sponsorship|sponsorship is not available",
    re.I,
)


def _any_phrase(text_norm, phrases):
    return next((p for p in phrases if has_phrase(text_norm, p)), None)


def read_place(job):
    """Return (kind, note). kind is one of: india, remote, remote_limited, abroad, unknown."""
    place = norm(job.get("location", ""))
    country = norm(job.get("country", ""))
    if _any_phrase(place, INDIA_WORDS) or country in ("in", "ind", "india"):
        return "india", ""
    regions = job.get("regions")
    if regions is not None:  # a remote-job feed: `regions` says where applicants may live
        if not regions:
            return "remote", "remote; region not stated, check before applying"
        if any(_any_phrase(norm(r), OPEN_REGIONS) for r in regions):
            return "remote", ""
        return "remote_limited", ", ".join(regions)[:60]
    if job.get("remote") is True or _any_phrase(place, REMOTE_WORDS):
        limited_to = _any_phrase(place, ELSEWHERE) or (country if country and country not in ("", "remote") else None)
        if _any_phrase(place, OPEN_REGIONS) and not limited_to:
            return "remote", ""
        if limited_to:
            return "remote_limited", job.get("location", "") or country
        return "remote", "remote; region not stated, check before applying"
    if not place and not country:
        return "unknown", "place not stated"
    return "abroad", job.get("location", "") or job.get("country", "")


# ---------------------------------------------------------------- lane (which kind of work)

_LANE_TITLE = [
    ("Robotics", ["robotics", "robot", "robots", "ros", "ros2", "autonomy", "autonomous", "perception", "slam", "drone", "uav", "mechatronics", "motion planning", "controls"]),
    ("Embedded", ["embedded", "firmware", "fpga", "hardware", "rtos", "iot"]),
    ("Voice AI", ["voice", "speech", "audio", "asr", "tts", "conversational"]),
    ("Testing", ["sdet", "test", "testing", "qa", "quality"]),
]  # fmt: skip
_LANE_TEXT = [
    ("Robotics", ["robotics", "robot", "robots", "ros", "ros2", "slam", "autonomous", "manipulation", "sensor fusion"]),
    ("Voice AI", ["voice", "speech", "audio", "asr", "tts", "speech to text", "text to speech", "telephony"]),
]  # fmt: skip
_AI_WORDS = ["ai", "ml", "llm", "llms", "machine learning", "deep learning", "genai", "generative ai", "agents", "agentic", "nlp"]


def read_lane(title_norm, text_norm):
    for lane, words in _LANE_TITLE:
        if _any_phrase(title_norm, words):
            return lane
    for lane, words in _LANE_TEXT:
        if sum(1 for w in words if has_phrase(text_norm, w)) >= 3:
            return lane
    if _any_phrase(title_norm, _AI_WORDS) or sum(1 for w in _AI_WORDS if has_phrase(text_norm, w)) >= 2:
        return "AI engineering"
    return "Software"


# ---------------------------------------------------------------- the verdict

_BOARD_SOURCES = {"greenhouse", "lever", "ashby", "workable", "smartrecruiters", "manual"}
_SENIOR_LEVELS = ("senior", "director", "executive", "manager", "principal", "lead")
_ENTRY_LEVELS = ("entry", "junior", "associate", "graduate")
_GERMAN = re.compile(r"\b(?:und|mit|für|wir|sind|oder|sowie|deine|unser)\b|\(m/w/d\)", re.I)


def _title_for_rules(title):
    # "Staff+" must read as "staff": drop a trailing + or # from every word except c++ and c#.
    words = [w if w in ("c++", "c#") else w.strip("+#") for w in norm(title).split()]
    # "Member of Technical Staff" is an engineering title; its word "staff" must not count as senior.
    return " ".join(w for w in words if w).replace("member of technical staff", "mts")


SCOPES = ("engineering", "chosen", "everything")


def _title_fits(title_rules, titles):
    """Does the title fit the search scope? Returns (fits, matched phrase).

    engineering  (the default) the title has a role word: engineer, developer ...
    chosen       a role word, or a word of the kinds of job you chose (any field: sales, nursing ...)
    everything   every title, except the words you avoid
    """
    scope = titles.get("scope") or "engineering"
    if scope == "everything":
        return True, ""
    role = _any_phrase(title_rules, titles.get("role_words") or [])
    if role:
        return True, role
    if scope == "chosen":
        focus = _any_phrase(title_rules, titles.get("focus_words") or [])
        return bool(focus), focus
    return False, None


def title_is_wanted(title, prefs):
    """True when a title fits the search scope and has no word from the avoid list."""
    titles = prefs.get("titles") or {}
    title_norm = _title_for_rules(title)
    if _any_phrase(title_norm, titles.get("avoid") or []):
        return False
    return _title_fits(title_norm, titles)[0]


def judge(job, prefs, force=False):
    """Check one job against the preferences.

    Returns a dict with: keep, reason (why it is hidden), score, why (list of short reasons),
    and the facts read from the posting. With force=True the job is always kept (used for
    jobs you add by hand); the facts and the score are still worked out.
    """
    titles = prefs.get("titles") or {}
    title_norm = norm(job.get("title", ""))
    title_rules = _title_for_rules(job.get("title", ""))
    avoid = _any_phrase(title_rules, titles.get("avoid") or [])
    role = _any_phrase(title_rules, titles.get("role_words") or [])
    fits, _ = _title_fits(title_rules, titles)
    if not force and (avoid or not fits):
        # Most postings stop here, so the slower reading of the description is skipped for them.
        chosen = (titles.get("scope") or "engineering") == "chosen"
        reason = f"title has '{avoid}'" if avoid else ("title is not one of your kinds of job" if chosen else "title is not an engineering title")
        return {"keep": False, "reason": reason, "score": 0, "why": []}

    description = job.get("description") or ""
    text_norm = norm(f"{job.get('title', '')} {description}")
    full_text = f"{job.get('title', '')}\n{description}"

    low, high, years_words = required_years(full_text)
    pay_min, pay_max, pay_label = read_pay(job, prefs)
    place_kind, place_note = read_place(job)
    facts = {
        "years_min": low,
        "years_max": high,
        "years_label": years_label(low, high),
        "pay_min_lpa": pay_min,
        "pay_max_lpa": pay_max,
        "pay_label": pay_label,
        "place_kind": place_kind,
        "place_note": place_note,
        "lane": read_lane(title_norm, text_norm),
        "stretch": False,
    }

    def verdict(keep, reason="", score=0, why=()):
        return {"keep": keep or force, "reason": "" if (keep or force) else reason, "score": score, "why": list(why), **facts}

    hide = None  # the first rule that fails
    focus = _any_phrase(title_rules, titles.get("focus_words") or [])
    must = [w for w in titles.get("general_must_mention") or [] if has_phrase(text_norm, w)]
    if not focus and (titles.get("scope") or "engineering") != "everything" and len(must) < int(titles.get("general_needs", 2)):
        hide = "general title and the posting is not about your topics"

    company_norm = norm(job.get("company", ""))
    if not hide and any(norm(c) == company_norm for c in prefs.get("skip_companies") or []):
        hide = "company is on your skip list"

    level = norm(job.get("level", ""))
    if not hide and level and "mid" not in level and any(level.startswith(w) or f" {w}" in f" {level}" for w in _SENIOR_LEVELS):
        hide = f"level is '{job.get('level')}'"

    never = next((p for p in prefs.get("never") or [] if has_phrase(text_norm, p)), None)
    if not hide and never:
        hide = f"posting says '{never}'"

    experience = prefs.get("experience") or {}
    max_years = int(experience.get("max_years", 2))
    stretch_years = int(experience.get("stretch_years", max_years))
    if not hide and low is not None and low > max_years:
        if low <= stretch_years:
            facts["stretch"] = True
        else:
            hide = f"asks for {years_words or low}"

    floor = float((prefs.get("pay") or {}).get("floor_lpa", 0))
    ceiling = float((prefs.get("pay") or {}).get("senior_above_lpa", 0))
    if not hide and pay_max is not None and pay_max < floor:
        hide = f"pay tops out at {pay_max} LPA ({pay_label})"
    elif not hide and ceiling and pay_min is not None and pay_min > ceiling:
        hide = f"pay starts at {pay_min:g} LPA, so it is a senior job ({pay_label})"

    places = prefs.get("places") or {}
    skip_list = places.get("skip_countries") or []
    if job.get("regions"):  # a remote job: skip it only when EVERY region it is open to is on your skip list
        blocked = [r for r in job["regions"] if _any_phrase(norm(r), skip_list)]
        skip_country = blocked[0] if len(blocked) == len(job["regions"]) else None
    else:
        skip_country = _any_phrase(norm(f"{job.get('location', '')} {job.get('country', '')}"), skip_list)
    if not hide:
        if skip_country:
            hide = f"place is on your skip list ({skip_country})"
        elif place_kind == "india" and not places.get("india", True):
            hide = "in India (switched off)"
        elif place_kind == "remote" and not places.get("remote", True):
            hide = "remote (switched off)"
        elif place_kind == "remote_limited":
            hide = f"remote, but only for people in: {place_note}"
        elif place_kind == "abroad":
            mode = str(places.get("abroad", "sponsorship")).lower()
            sponsors = job.get("visa") or (_SPONSOR_YES.search(description) and not _SPONSOR_NO.search(description))
            if mode in ("no", "false"):
                hide = f"abroad ({place_note})"
            elif mode == "sponsorship" and not sponsors:
                hide = f"abroad with no word about visa help ({place_note})"

    if not hide and job.get("source") == "arbeitnow" and len(_GERMAN.findall(description[:3000])) >= 6:
        hide = "posting is written in German"

    # A posting still listed on a company's own board is still open, however old it is.
    # The age limit is for the job feeds, where old postings are often already filled.
    age = days_ago(job.get("posted"))
    max_age = int((prefs.get("freshness") or {}).get("max_age_days", 60))
    from_feed = job.get("source") not in _BOARD_SOURCES
    if not hide and from_feed and age is not None and age > max_age:
        hide = f"posted {age} days ago"

    if hide and not force:
        return verdict(False, hide)

    # ---- score: higher means a closer match
    if focus:
        why = [f"title has '{focus}'" + (f" and '{role}'" if role else "")]
    else:
        why = ["general title; the posting mentions " + ", ".join(must[:5])] if must else ["added by you" if force else "any kind of job (your search covers everything)"]
    score = 40 if focus else 26
    topics = prefs.get("topics") or {}
    hits = sorted(((w, int(v)) for w, v in topics.items() if has_phrase(text_norm, w)), key=lambda item: -item[1])
    score += min(24, sum(weight for _, weight in hits))
    if hits:
        why.append("mentions: " + ", ".join(word for word, _ in hits[:7]))

    if low is None:
        if any(word in level for word in _ENTRY_LEVELS):
            score += 10
            why.append(f"level: {job.get('level')}")
        else:
            why.append("experience: not stated")
    else:
        score += {0: 15, 1: 12, 2: 6}.get(low, -8)
        why.append(f"experience: {facts['years_label']}" + (" (stretch)" if facts["stretch"] else ""))

    if pay_min is not None:
        score += 10 if pay_min >= floor else 4
        why.append(f"pay: {pay_label} (about {pay_min:g}–{pay_max:g} LPA)")
    else:
        why.append("pay: not printed")

    if place_kind == "india":
        first = _any_phrase(norm(job.get("location", "")), places.get("india_cities_first") or [])
        score += 5 if first else 3
    elif place_kind == "remote":
        score += 3
    elif place_kind == "abroad":
        score -= 8  # needs a visa, so the odds are lower than for a job in India or a remote one
        why.append(f"abroad ({place_note}); the posting talks about visa or relocation help")
    if place_note and place_kind != "abroad":
        why.append(place_note)
    if job.get("visa"):
        why.append("feed says visa sponsorship is offered")

    if age is not None:
        score += 8 if age <= 7 else 5 if age <= 14 else 2 if age <= 30 else -5 if age > 180 else 0
        why.append("posted today" if age <= 0 else f"posted {age} days ago")
    return verdict(True, "", max(0, min(100, score)), why)
