import re

from .categories import canonical_category
from .schemas import DecisionStatus, Product, PurchaseIntent
from .seller_trust import seller_tier


def normalize(value: str) -> str:
    return " ".join(re.sub(r"[^a-z0-9]+", " ", value.casefold()).split())


def _feature_in(feature: str, term: str) -> bool:
    """A specification with a number matches however it is spaced: "16gb ram" is in
    "16 GB RAM", "10000mah" is in "10000 mAh". Other features match as before."""
    wanted = normalize(feature)
    if wanted in term:
        return True
    return any(ch.isdigit() for ch in wanted) and wanted.replace(" ", "") in term.replace(" ", "")


def check_proposal(
    product: Product,
    intent: PurchaseIntent,
    max_per_transaction_paise: int,
    remaining_mandate_paise: int,
    remaining_reserve_paise: int,
    approved_sellers: list[str],
) -> tuple[DecisionStatus, list[str]]:
    reasons: list[str] = []
    if canonical_category(product.category) != canonical_category(intent.category):
        reasons.append("CATEGORY_MISMATCH")
    product_terms = [normalize(value) for value in [product.name, product.description, *product.tags]]
    missing_features = [
        feature for feature in intent.required_features
        if not any(_feature_in(feature, term) for term in product_terms)
    ]
    if missing_features:
        reasons.extend(f"MISSING_REQUIRED_FEATURE:{feature}" for feature in missing_features)
    if product.price_paise > intent.max_price_paise:
        reasons.append("OVER_USER_BUDGET")
    if product.price_paise > max_per_transaction_paise:
        reasons.append("OVER_PER_TRANSACTION_LIMIT")
    if product.price_paise > remaining_mandate_paise:
        reasons.append("OVER_REMAINING_MANDATE")
    if product.price_paise > remaining_reserve_paise:
        reasons.append("OVER_REMAINING_RESERVE")
    if product.seller not in approved_sellers:
        reasons.append("UNAPPROVED_SELLER")
    # Web sellers are re-labeled at every check, so a host that is later judged a
    # look-alike cannot be paid even if an older mandate lists it.
    if product.source_domain and seller_tier(product.source_domain) == "blocked":
        reasons.append("SELLER_BLOCKED_LOOKALIKE_OR_UNSAFE")
    if reasons:
        return DecisionStatus.BLOCKED, reasons
    return DecisionStatus.PENDING_REVIEW, ["POLICY_CHECKS_PASSED_REQUIRES_USER_REVIEW"]
