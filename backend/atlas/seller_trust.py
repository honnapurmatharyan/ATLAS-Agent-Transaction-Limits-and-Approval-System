"""Seller trust labels for open-web shopping results.

ATLAS searches the open web, so it no longer drops every site outside a short
store list. Instead each seller host gets one label:

- trusted: an exact host on the curated list of official India brand stores and
  major Indian retailers (global brand domains must also use their India path).
- unknown: any other ordinary HTTPS site. Shown with a warning. It can only be
  paid if the user names it in a mandate and explicitly acknowledges the warning.
- blocked: a host that looks like an impersonation or is unsafe to treat as a
  shop: a look-alike of a trusted brand ("amaz0n-deals.in", "flipkart.com.offer.shop"),
  internationalized/punycode hosts, IP addresses, non-HTTPS, credentials or
  odd ports in the URL, or a trusted brand's non-India regional page. Blocked
  sellers are never shown, stored as candidates, or payable.

A label is a heuristic about the host name only. "trusted" does not prove a page
is genuine, the price is right, or that the item will be delivered. The mandate's
seller list, rechecked at approval, remains the only thing that decides payment.
"""
from __future__ import annotations

import ipaddress
import re
from dataclasses import dataclass
from typing import Literal
from urllib.parse import urlsplit

from .trusted_sites import INDIA_PATHS, TRUSTED_BRAND_STORES

Tier = Literal["trusted", "unknown", "blocked"]

# Major Indian retailers and marketplaces (exact registrable domains; "www." is also accepted).
TRUSTED_RETAILERS = {
    "amazon.in": "Amazon India",
    "flipkart.com": "Flipkart",
    "croma.com": "Croma",
    "reliancedigital.in": "Reliance Digital",
    "vijaysales.com": "Vijay Sales",
    "tatacliq.com": "Tata CLiQ",
    "myntra.com": "Myntra",
    "ajio.com": "AJIO",
    "nykaa.com": "Nykaa",
    "jiomart.com": "JioMart",
    "meesho.com": "Meesho",
    "boat-lifestyle.com": "boAt",
    "gonoise.com": "Noise",
}
TRUSTED_SELLERS = {**TRUSTED_BRAND_STORES, **TRUSTED_RETAILERS}
TRUSTED_HOSTS = {
    host: label
    for domain, label in TRUSTED_SELLERS.items()
    for host in ((domain,) if domain.startswith("in.") else (domain, f"www.{domain}"))
}

# Two-level public suffixes that matter for Indian and common shopping hosts.
_TWO_LEVEL_SUFFIXES = {"co.in", "net.in", "org.in", "firm.in", "gen.in", "ind.in", "co.uk", "com.au", "com.sg"}
_HOMOGLYPHS = str.maketrans({"0": "o", "1": "l", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a", "$": "s"})
# Words scam sites glue onto a brand name: "amazondeals", "flipkart-offer", "nike-india-sale".
_LURE_WORDS = ("deals", "deal", "offers", "offer", "sales", "sale", "shop", "store", "official", "india",
               "online", "outlet", "mart", "discount", "cheap", "factory", "clearance", "bazaar", "express",
               "hub", "kart", "pay", "gift", "lucky", "free", "support", "care", "help", "in")
_HOST_RE = re.compile(r"^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")


@dataclass(frozen=True)
class SellerAssessment:
    host: str
    tier: Tier
    label: str
    reason: str


def _registrable(host: str) -> tuple[str, str]:
    """Return (registrable domain, its leftmost label), e.g. ('flipkart.com', 'flipkart')."""
    parts = host.split(".")
    if len(parts) >= 3 and ".".join(parts[-2:]) in _TWO_LEVEL_SUFFIXES:
        return ".".join(parts[-3:]), parts[-3]
    return ".".join(parts[-2:]), parts[-2] if len(parts) >= 2 else parts[0]


def _brand_names() -> dict[str, str]:
    """Brand word -> trusted registrable domain, for brands long enough to compare safely."""
    names = {}
    for domain in TRUSTED_SELLERS:
        _, label = _registrable(domain)
        word = label.replace("-", "")
        if domain == "in.puma.com":
            word = "puma"
        if len(word) >= 4:
            names[word] = domain
    return names


_BRANDS = _brand_names()
_TRUSTED_REGISTRABLE = {_registrable(domain)[0] for domain in TRUSTED_SELLERS}


def _edit_distance(a: str, b: str, limit: int) -> int:
    if abs(len(a) - len(b)) > limit:
        return limit + 1
    previous = list(range(len(b) + 1))
    for i, char_a in enumerate(a, 1):
        current = [i]
        for j, char_b in enumerate(b, 1):
            current.append(min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (char_a != char_b)))
        previous = current
    return previous[-1]


def _impersonated_brand(word: str) -> str | None:
    """Return the trusted brand that `word` imitates, if any."""
    normalized = word.translate(_HOMOGLYPHS).replace("rn", "m").replace("vv", "w")
    pieces = [p for p in re.split(r"[-_]+", normalized) if p]
    joined = "".join(pieces)
    for brand in _BRANDS:
        if brand in pieces or joined == brand:
            return brand
        for piece in [*pieces, joined]:
            if piece.startswith(brand) and piece[len(brand):] in _LURE_WORDS:
                return brand
            if piece.endswith(brand) and piece[: -len(brand)] in _LURE_WORDS:
                return brand
            limit = 2 if len(brand) >= 9 else 1 if len(brand) >= 6 else 0
            if limit and _edit_distance(piece, brand, limit) <= limit:
                return brand
    return None


def assess_host(host: str, path: str = "/") -> SellerAssessment:
    host = (host or "").lower().rstrip(".")
    if not host:
        return SellerAssessment(host, "blocked", host, "No seller host")
    try:
        ipaddress.ip_address(host.strip("[]"))
        return SellerAssessment(host, "blocked", host, "Seller is an IP address, not a store domain")
    except ValueError:
        pass
    if "xn--" in host:
        return SellerAssessment(host, "blocked", host, "Internationalized domain that can imitate another store's name")
    if not _HOST_RE.match(host):
        return SellerAssessment(host, "blocked", host, "Seller host name is not valid")

    if host in TRUSTED_HOSTS:
        domain = host[4:] if host.startswith("www.") else host
        prefixes = INDIA_PATHS.get(domain)
        if prefixes and not any(path.lower().startswith(prefix) for prefix in prefixes):
            return SellerAssessment(host, "blocked", TRUSTED_HOSTS[host],
                                    "Not the brand's India store page (wrong region)")
        return SellerAssessment(host, "trusted", TRUSTED_HOSTS[host], "Official brand store or major Indian retailer")

    registrable, label = _registrable(host)
    if registrable in _TRUSTED_REGISTRABLE:
        # Same owner as a trusted store, but not one of the storefront hosts on the list.
        return SellerAssessment(host, "unknown", host, f"Subdomain of {registrable} that is not a listed storefront")
    for part in host.split(".")[:-1]:
        brand = _impersonated_brand(part)
        if brand:
            return SellerAssessment(host, "blocked", host,
                                    f"Looks like an imitation of {_BRANDS[brand]}, which is not this site")
    return SellerAssessment(host, "unknown", host, "Seller is not on the ATLAS trusted list; check it carefully")


def assess_url(url: str) -> SellerAssessment:
    try:
        parsed = urlsplit(url)
        host = (parsed.hostname or "").lower().rstrip(".")
        port = parsed.port
    except ValueError:
        return SellerAssessment("", "blocked", "", "Malformed URL")
    if parsed.scheme != "https":
        return SellerAssessment(host, "blocked", host, "Not an HTTPS page")
    if parsed.username or parsed.password:
        return SellerAssessment(host, "blocked", host, "URL contains embedded credentials")
    if port not in (None, 443):
        return SellerAssessment(host, "blocked", host, "URL uses a non-standard port")
    return assess_host(host, parsed.path or "/")


def seller_host_for_url(url: str) -> str | None:
    """The seller host for a URL that may be shown and stored (trusted or unknown), else None."""
    assessment = assess_url(url)
    return assessment.host if assessment.tier != "blocked" else None


def seller_tier(host: str) -> Tier:
    """Tier of a stored seller host. Region paths were already checked when the URL was stored."""
    assessment = assess_host(host)
    if assessment.tier == "blocked" and host.lower().rstrip(".") in TRUSTED_HOSTS:
        return "trusted"
    return assessment.tier


def label_results(results: list[dict]) -> list[dict]:
    """Drop blocked sellers; label the rest with tier, display name, and reason."""
    labeled = []
    for item in results:
        assessment = assess_url(item.get("url", ""))
        if assessment.tier == "blocked":
            continue
        labeled.append({**item, "allowlisted_site": assessment.label, "seller_trust": assessment.tier,
                        "seller_trust_reason": assessment.reason})
    return labeled
