"""Explainable product ranking with title-first identity and category checks.

Search snippets are noisy, untrusted evidence. They can help confirm a result,
but must not turn a clearly different product title into a match or authorize payment.
"""
from __future__ import annotations

import math

from .categories import (OTHER, canonical_category, categories_in_text,
                         category_terms, normalize, tokens as _tokens)


STOPWORDS = {
    "a", "an", "the", "find", "me", "show", "buy", "under", "for", "from", "in",
    "india", "online", "product", "item", "looking", "want", "get", "please", "price",
    "budget", "with", "and", "of", "to", "at", "best", "some", "near", "around",
}

FEATURE_ALIASES = {
    "gum sole": ("gum sole", "gum outsole", "gum rubber", "gum"),
    "leather upper": ("leather upper", "leather"),
    "laptop compartment": ("laptop compartment", "laptop sleeve", "laptop pocket"),
    "noise cancellation": ("noise cancellation", "noise cancelling", "anc"),
    "noise cancelling": ("noise cancellation", "noise cancelling", "anc"),
}


def category_matches(listing_text: str, category: str) -> bool:
    key = canonical_category(category)
    found = categories_in_text(listing_text)
    if key == OTHER:
        return not found
    return key in found


def _query_identity_terms(request: str, category: str) -> list[str]:
    category_tokens = {token for term in category_terms(category) for token in _tokens(term)}
    return list(dict.fromkeys(
        token for token in _tokens(request)
        if token not in STOPWORDS and not token.isdigit() and token not in category_tokens
    ))


def _coverage(terms: list[str], text: str) -> float:
    if not terms:
        return 0.0
    available = set(_tokens(text))
    return sum(token in available for token in terms) / len(terms)


def feature_match(feature: str, title: str, snippet: str) -> bool:
    aliases = FEATURE_ALIASES.get(normalize(feature), (feature,))
    title_tokens, snippet_tokens = set(_tokens(title)), set(_tokens(snippet))
    for alias in aliases:
        phrase = _tokens(alias)
        if phrase and (set(phrase).issubset(title_tokens) or set(phrase).issubset(snippet_tokens)):
            return True
    # Specifications with a number match however they are spaced ("16gb ram" / "16 GB RAM").
    if any(ch.isdigit() for ch in feature):
        compact = "".join(_tokens(feature))
        return any(compact in "".join(_tokens(text)) for text in (title, snippet))
    return False


def rank_candidates(
    results: list[dict],
    category: str,
    required_features: list[str],
    request: str = "",
) -> list[dict]:
    ranked = []
    identity_terms = _query_identity_terms(request, category)
    for result in results:
        title = str(result.get("title", ""))
        snippet = str(result.get("snippet", ""))
        title_categories = categories_in_text(title)
        category_key = canonical_category(category)
        title_conflict = category_key != OTHER and bool(title_categories) and category_key not in title_categories
        title_category_match = category_matches(title, category) if category_key != OTHER else False
        snippet_category_match = category_matches(snippet, category) if category_key != OTHER else False
        if title_conflict:
            category_evidence = "conflict"
            is_category_match = False
        elif title_category_match:
            category_evidence = "title"
            is_category_match = True
        elif snippet_category_match:
            category_evidence = "snippet"
            is_category_match = True
        else:
            category_evidence = "none"
            is_category_match = category_key == OTHER and category_matches(f"{title} {snippet}", OTHER)

        matched = [feature for feature in required_features if feature_match(feature, title, snippet)]
        missing = [feature for feature in required_features if feature not in matched]
        title_identity = _coverage(identity_terms, title)
        snippet_identity = _coverage(identity_terms, snippet)
        identity_score = round(35 * (0.85 * title_identity + 0.15 * snippet_identity))
        feature_score = round(15 * len(matched) / len(required_features)) if required_features else 15
        category_score = 40 if category_evidence == "title" else 20 if category_evidence == "snippet" else 0
        try:
            raw_relevance = float(result.get("score", 0) or 0)
            relevance = max(0.0, min(1.0, raw_relevance)) if math.isfinite(raw_relevance) else 0.0
        except (TypeError, ValueError):
            relevance = 0.0
        provider_score = round(10 * relevance)
        rank_score = min(100, category_score + identity_score + feature_score + provider_score)
        if title_conflict:
            rank_score = min(rank_score, 24)

        reasons = {
            "title": ["Product type matches the requested category in the title"],
            "snippet": ["Category appears only in the description; verify the title carefully"],
            "conflict": ["Title indicates a different product type; excluded from matching results"],
            "none": ["Product type was not confirmed"],
        }[category_evidence]
        if identity_terms:
            reasons.append(f"Requested name/brand terms: {round(title_identity * len(identity_terms))}/{len(identity_terms)} in title")
        if required_features:
            reasons.append(f"{len(matched)} of {len(required_features)} requested features appear in title or description")
        reasons.append("Price must be checked on the official product page")
        ranked.append({
            **result,
            "score": relevance,
            "rank_score": rank_score,
            "category_match": is_category_match,
            "matched_features": matched,
            "missing_features": missing,
            "ranking_reasons": reasons,
            "price_status": "unverified",
            "hard_category_conflict": title_conflict,
        })
    ordered = sorted(ranked, key=lambda item: (item["rank_score"], item["score"]), reverse=True)
    # Search providers often return the same product page for multiple URLs/SKUs.
    # Collapse identical visible titles, but retain color/model variants with distinct titles.
    unique = []
    seen_titles = set()
    for item in ordered:
        title_key = normalize(str(item.get("title", "")))
        if title_key and title_key in seen_titles:
            continue
        if title_key:
            seen_titles.add(title_key)
        unique.append(item)
    return unique
