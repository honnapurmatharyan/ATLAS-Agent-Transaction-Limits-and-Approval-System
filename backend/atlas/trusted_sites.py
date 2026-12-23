"""Curated official brand-store domains. Exact hosts only; this is not a product authenticity guarantee."""
from __future__ import annotations

from urllib.parse import urlsplit


TRUSTED_BRAND_STORES = {
    "apple.com": "Apple Store",
    "samsung.com": "Samsung Store",
    "oneplus.in": "OnePlus Store",
    "mi.com": "Xiaomi Store",
    "dell.com": "Dell Store",
    "hp.com": "HP Store",
    "lenovo.com": "Lenovo Store",
    "nike.in": "Nike India Store",
    "adidas.co.in": "adidas India Store",
    "in.puma.com": "PUMA India Store",
    "decathlon.in": "Decathlon India Store",
}
# Do not fetch product pages until an official API or explicit site authorization
# is available. The inspection endpoint therefore falls back to user review.
PAGE_INSPECT_HOSTS: set[str] = set()
ALLOWED_HOSTS = {
    host: label
    for domain, label in TRUSTED_BRAND_STORES.items()
    for host in ((domain,) if domain.startswith("in.") else (domain, f"www.{domain}"))
}
INDIA_PATHS = {
    "apple.com": ("/in/",),
    "samsung.com": ("/in/",),
    "mi.com": ("/in/",),
    "dell.com": ("/en-in/",),
    "hp.com": ("/in-en/",),
    "lenovo.com": ("/in/en/",),
}


def allowlisted_host_for_url(url: str) -> str | None:
    try:
        parsed = urlsplit(url)
        host = (parsed.hostname or "").lower().rstrip(".")
        port = parsed.port
    except ValueError:
        return None
    if parsed.scheme != "https" or parsed.username or parsed.password:
        return None
    if port not in (None, 443):
        return None
    if host not in ALLOWED_HOSTS:
        return None
    domain = host[4:] if host.startswith("www.") else host
    required_prefixes = INDIA_PATHS.get(domain)
    if required_prefixes and not any(parsed.path.lower().startswith(prefix) for prefix in required_prefixes):
        return None
    return host


def is_allowlisted_host(host: str) -> bool:
    return host.lower().rstrip(".") in ALLOWED_HOSTS


def retailer_label_for_host(host: str) -> str | None:
    return ALLOWED_HOSTS.get(host.lower().rstrip("."))


def filter_allowlisted_results(results: list[dict]) -> list[dict]:
    accepted = []
    for item in results:
        host = allowlisted_host_for_url(item.get("url", ""))
        if host:
            accepted.append({**item, "allowlisted_site": ALLOWED_HOSTS[host]})
    return accepted
