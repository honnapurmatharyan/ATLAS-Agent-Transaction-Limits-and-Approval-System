"""Backend-only open-web product discovery via Tavily. Search results are untrusted previews.

Results from trusted stores are preferred, not required; every result is then labeled
(trusted / unknown / blocked) by seller_trust.py and blocked sellers are dropped.
"""
from __future__ import annotations

import json
import os
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import uuid4

from .seller_trust import TRUSTED_SELLERS

SEARCH_TIMEOUT_SECONDS = 10


def search_products(query: str, budget_rupees: int, store: str | None = None) -> list[dict]:
    """Search shops. store (category browsing) limits it to one trusted store, with page images and text."""
    api_key = os.getenv("TAVILY_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("Live product search is not configured. Add TAVILY_API_KEY to backend/.env.")
    options = {
        "api_key": api_key,
        # Wording measured on real searches: "model price India buy" returns more single-product pages than
        # "price under INR N", which mostly returns "best X under N" articles. The budget is applied by ATLAS.
        "query": f"{query} model price India buy",
        "topic": "general", "search_depth": "basic", "max_results": 12,
        "include_answer": False,
        "country": "india",
        # "prefer" ranks trusted stores higher but still returns the rest of the web.
        "include_domains": list(TRUSTED_SELLERS),
        "include_domains_mode": "prefer",
    }
    if store:
        if store not in TRUSTED_SELLERS:
            raise ValueError("Browsing only searches trusted stores")
        options["include_domains"] = [store]
        del options["include_domains_mode"]  # the default is to return only the listed domains
        options.update(include_images=True, include_raw_content=True, max_results=20)
    payload = json.dumps(options).encode()
    request = Request("https://api.tavily.com/search", data=payload, headers={
        "Content-Type": "application/json",
        "User-Agent": "ATLAS-Student-Prototype/0.1",
    }, method="POST")
    body = None
    for attempt in range(2):  # one quick retry for a dropped connection or a busy provider
        try:
            with urlopen(request, timeout=SEARCH_TIMEOUT_SECONDS) as response:
                body = json.loads(response.read(1_000_001))
            break
        except HTTPError as exc:
            if exc.code in (401, 403):
                raise RuntimeError("Live search was refused: check TAVILY_API_KEY in backend/.env.") from exc
            if exc.code == 432 or exc.code == 429:
                raise RuntimeError("The Tavily search limit for this key is used up. Try again later or use another key.") from exc
            if attempt == 1 or exc.code < 500:
                raise RuntimeError("Live search provider request failed. Try again in a moment.") from exc
        except (URLError, TimeoutError, json.JSONDecodeError) as exc:
            if attempt == 1:
                raise RuntimeError("Live search did not respond. Check the internet connection and try again.") from exc
    results = []
    for item in body.get("results", []):
        url = item.get("url", "")
        if not isinstance(url, str) or not url.startswith("https://"):
            continue
        results.append({
            "candidate_id": str(uuid4()),
            "title": str(item.get("title", "Product result"))[:240],
            "url": url[:2000],
            "snippet": str(item.get("content", ""))[:1200],
            "score": item.get("score"),
            **({"images": item.get("images"), "page_text": str(item.get("raw_content") or "")[:20_000]}
               if store else {}),
        })
    return results
