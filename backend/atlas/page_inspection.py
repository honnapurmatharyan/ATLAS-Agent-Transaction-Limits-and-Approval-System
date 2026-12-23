"""One-shot, robots-aware product metadata inspection for explicitly supported sites."""
from __future__ import annotations

import http.client
import ipaddress
import json
import re
import socket
import ssl
import threading
import time
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit
from urllib.robotparser import RobotFileParser

from .schemas import ProductInspection
from .trusted_sites import PAGE_INSPECT_HOSTS, allowlisted_host_for_url
from .seller_trust import seller_host_for_url

USER_AGENT = "ATLASStudentPrototype/0.1"
MAX_PAGE_BYTES = 2_000_000
MAX_ROBOTS_BYTES = 128_000
_ROBOTS_CACHE: dict[str, tuple[float, RobotFileParser]] = {}
_ROBOTS_LOCK = threading.Lock()


class InspectionDenied(RuntimeError):
    pass


class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    """Connect to an already checked public IP while retaining TLS hostname validation."""

    def __init__(self, host: str, ip: str):
        super().__init__(host=host, port=443, timeout=10, context=ssl.create_default_context())
        self._resolved_ip = ip

    def connect(self):
        raw = socket.create_connection((self._resolved_ip, 443), timeout=self.timeout)
        self.sock = self._context.wrap_socket(raw, server_hostname=self.host)


def _public_addresses(host: str) -> list[str]:
    try:
        records = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise InspectionDenied("Retailer host could not be resolved.") from exc
    addresses = list(dict.fromkeys(record[4][0] for record in records))
    if not addresses or any(not ipaddress.ip_address(value.split("%", 1)[0]).is_global for value in addresses):
        raise InspectionDenied("Retailer host did not resolve only to public addresses.")
    return addresses


def _request_once(url: str, expected_host: str, byte_limit: int):
    host = allowlisted_host_for_url(url)
    if host != expected_host:
        raise InspectionDenied("Redirect left the selected retailer host.")
    parsed = urlsplit(url)
    target = parsed.path or "/"
    if parsed.query:
        target += "?" + parsed.query
    last_error = None
    for address in _public_addresses(host):
        connection = _PinnedHTTPSConnection(host, address)
        try:
            connection.request("GET", target, headers={
                "User-Agent": USER_AGENT,
                "Accept": "text/html,application/xhtml+xml",
                "Accept-Encoding": "identity",
                "Connection": "close",
            })
            response = connection.getresponse()
            content_length = response.getheader("Content-Length")
            if content_length and int(content_length) > byte_limit:
                raise InspectionDenied("Retailer page is larger than the ATLAS inspection limit.")
            body = response.read(byte_limit + 1)
            if len(body) > byte_limit:
                raise InspectionDenied("Retailer page is larger than the ATLAS inspection limit.")
            headers = {key.lower(): value for key, value in response.getheaders()}
            return response.status, headers, body
        except InspectionDenied:
            raise
        except (OSError, http.client.HTTPException, ssl.SSLError) as exc:
            last_error = exc
        finally:
            connection.close()
    raise InspectionDenied("Could not connect safely to the retailer page.") from last_error


def _fetch_same_host(url: str, expected_host: str, limit: int):
    current = url
    for _ in range(4):
        status, headers, body = _request_once(current, expected_host, limit)
        if status in (301, 302, 303, 307, 308):
            location = headers.get("location")
            if not location:
                raise InspectionDenied("Retailer returned an incomplete redirect.")
            current = urljoin(current, location)
            if allowlisted_host_for_url(current) != expected_host:
                raise InspectionDenied("Retailer redirect changed the approved host.")
            continue
        return status, headers, body, current
    raise InspectionDenied("Retailer redirected too many times.")


def _robots_parser(host: str) -> RobotFileParser:
    now = time.monotonic()
    with _ROBOTS_LOCK:
        cached = _ROBOTS_CACHE.get(host)
        if cached and cached[0] > now:
            return cached[1]
    url = f"https://{host}/robots.txt"
    status, headers, body, _ = _fetch_same_host(url, host, MAX_ROBOTS_BYTES)
    if status != 200 or "text/plain" not in headers.get("content-type", "").lower():
        raise InspectionDenied("Retailer access rules could not be read; inspection is disabled.")
    parser = RobotFileParser(url)
    parser.parse(body.decode("utf-8", errors="replace").splitlines())
    with _ROBOTS_LOCK:
        _ROBOTS_CACHE[host] = (now + 600, parser)
    return parser


class _JsonLdParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self._collecting = False
        self._buffer: list[str] = []
        self.scripts: list[str] = []

    def handle_starttag(self, tag, attrs):
        if tag.lower() == "script":
            values = {key.lower(): value for key, value in attrs}
            self._collecting = values.get("type", "").split(";", 1)[0].strip().lower() == "application/ld+json"
            self._buffer = []

    def handle_data(self, data):
        if self._collecting:
            self._buffer.append(data)

    def handle_endtag(self, tag):
        if tag.lower() == "script" and self._collecting:
            self.scripts.append("".join(self._buffer))
            self._collecting = False
            self._buffer = []


def _walk(value):
    if isinstance(value, dict):
        kind = value.get("@type", [])
        types = [kind] if isinstance(kind, str) else kind if isinstance(kind, list) else []
        if any(str(item).rstrip("/").split("/")[-1].casefold() == "product" for item in types):
            yield value
        for child in value.values():
            yield from _walk(child)
    elif isinstance(value, list):
        for child in value:
            yield from _walk(child)


def _single_offer(product: dict) -> dict | None:
    offers = product.get("offers")
    if isinstance(offers, dict):
        offers = [offers]
    if not isinstance(offers, list) or len(offers) != 1 or not isinstance(offers[0], dict):
        return None
    offer = offers[0]
    kind = offer.get("@type", "Offer")
    kinds = [kind] if isinstance(kind, str) else kind if isinstance(kind, list) else []
    if not any(str(item).rstrip("/").split("/")[-1].casefold() == "offer" for item in kinds):
        return None
    return offer


def _price_paise(value) -> int | None:
    try:
        amount = Decimal(str(value).replace(",", "")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    except (InvalidOperation, ValueError):
        return None
    if amount <= 0 or amount > Decimal("10000000"):
        return None
    return int(amount * 100)


def _inspect_json_ld(body: bytes, mime: str, candidate_id: str, source_url: str, host: str, expected_title: str):
    if "text/html" not in mime.lower() and "application/xhtml+xml" not in mime.lower():
        raise InspectionDenied("Retailer response was not an HTML product page.")
    parser = _JsonLdParser()
    parser.feed(body.decode("utf-8", errors="replace"))
    products = []
    for script in parser.scripts:
        try:
            products.extend(_walk(json.loads(script)))
        except (json.JSONDecodeError, RecursionError):
            continue
    if len(products) != 1:
        return ProductInspection(
            candidate_id=candidate_id, status="manual_review_required", source_url=source_url,
            source_domain=host, message="This page did not expose one unambiguous structured product listing. Check the page manually.",
        )
    product = products[0]
    name = str(product.get("name", "")).strip()[:240]
    description = str(product.get("description", "")).strip()
    offer = _single_offer(product)
    if not name or not offer:
        return ProductInspection(candidate_id=candidate_id, status="manual_review_required", source_url=source_url,
                                 source_domain=host, product_name=name or None,
                                 message="The product page did not expose one unambiguous offer. Check the price and seller manually.")
    currency = str(offer.get("priceCurrency", "")).upper()
    price = _price_paise(offer.get("price"))
    availability = str(offer.get("availability", "")).rstrip("/").split("/")[-1]
    seller = offer.get("seller")
    seller_name = seller.get("name") if isinstance(seller, dict) else seller if isinstance(seller, str) else None
    if currency != "INR" or price is None:
        return ProductInspection(candidate_id=candidate_id, status="manual_review_required", source_url=source_url,
                                 source_domain=host, product_name=name, description=description[:500] or None, currency=currency or None,
                                 availability=availability or None, seller_name=str(seller_name)[:160] if seller_name else None,
                                 message="The page did not expose a usable INR price. Check the retailer page manually.")
    if availability.casefold() != "instock":
        return ProductInspection(candidate_id=candidate_id, status="blocked", source_url=source_url,
                                 source_domain=host, product_name=name, description=description[:500] or None, price_paise=price, currency=currency,
                                 availability=availability or "Unknown", seller_name=str(seller_name)[:160] if seller_name else None,
                                 message="ATLAS only adds listings explicitly marked InStock to the simulated cart.")
    expected_tokens = set(re.findall(r"[a-z0-9]+", expected_title.casefold()))
    page_tokens = set(re.findall(r"[a-z0-9]+", name.casefold()))
    overlap = len(expected_tokens & page_tokens) / max(1, len(expected_tokens))
    if overlap < 0.25:
        return ProductInspection(candidate_id=candidate_id, status="blocked", source_url=source_url,
                                 source_domain=host, product_name=name, description=description[:500] or None, price_paise=price, currency=currency,
                                 availability=availability, seller_name=str(seller_name)[:160] if seller_name else None,
                                 message="The retailer page title does not match the selected search result closely enough.")
    return ProductInspection(candidate_id=candidate_id, status="inspected", source_url=source_url,
                             source_domain=host, inspected_url=source_url, product_name=name,
                             description=description[:500] or None, price_paise=price, currency=currency,
                             availability=availability, seller_name=str(seller_name)[:160] if seller_name else None,
                             checked_at=datetime.now(UTC),
                             message="Structured listing data found. Confirm these details against the live page before checkout.")


def inspect_product_page(candidate_id: str, url: str, host: str, expected_title: str) -> ProductInspection:
    if seller_host_for_url(url) != host:
        return ProductInspection(candidate_id=candidate_id, status="blocked", source_url=url, source_domain=host,
                                 message="The selected URL is outside the seller host or is blocked as unsafe.")
    if host not in PAGE_INSPECT_HOSTS:
        return ProductInspection(candidate_id=candidate_id, status="manual_review_required", source_url=url,
                                 source_domain=host,
                                 message="ATLAS does not auto-fetch this retailer. Use its official product API if authorized, or check the listing manually.")
    try:
        parsed = urlsplit(url)
        if parsed.query:
            raise InspectionDenied("This retailer blocks automated access to product URLs with query strings.")
        robots = _robots_parser(host)
        if not robots.can_fetch(USER_AGENT, url):
            raise InspectionDenied("This product path is disallowed by the retailer's robots.txt.")
        status, headers, body, final_url = _fetch_same_host(url, host, MAX_PAGE_BYTES)
        if status != 200:
            raise InspectionDenied(f"Retailer returned HTTP {status}; no page data was used.")
        result = _inspect_json_ld(body, headers.get("content-type", ""), candidate_id, final_url, host, expected_title)
        return result
    except InspectionDenied as exc:
        return ProductInspection(candidate_id=candidate_id, status="manual_review_required", source_url=url,
                                 source_domain=host, message=str(exc))
